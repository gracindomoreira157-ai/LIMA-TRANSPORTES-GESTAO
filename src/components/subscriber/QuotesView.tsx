import React, { useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowRightLeft,
  CheckCircle2,
  FileDown,
  FileText,
  MessageCircle,
  Pencil,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  formatBrazilianPhoneMask,
  validateCpfOrCnpj,
  type CnpjLookupResult,
} from '../../lib/brDocuments';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import { buildQuoteWhatsAppUrl, generateQuotePdf } from '../../lib/pdfAndWhatsApp';
import {
  CnpjInfoCard,
  DocumentLookupField,
  QuickCepField,
} from '../common/DocumentCepTools';
import { CompanyLogoToolbarButton } from '../common/CompanyLogoControl';
import {
  PAYMENT_METHOD_LABELS,
  QUOTE_STATUS_LABELS,
  addDaysISO,
  formatBRL,
  formatDateBR,
  todayISO,
  type Client,
  type PaymentMethod,
  type Quote,
  type QuoteStatus,
  type Tenant,
} from '../../types/domain';

interface QuotesViewProps {
  tenant: Tenant;
  ownerUid: string;
  quotes: Quote[];
  clients: Client[];
  nextFreightNumber: number;
  onConvertedToFreight: () => void;
}

const QUOTE_STATUS_STYLE: Record<QuoteStatus, string> = {
  draft: 'bg-neutral-100 text-neutral-700 border-neutral-200',
  sent: 'bg-sky-50 text-sky-800 border-sky-200',
  approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  rejected: 'bg-red-50 text-red-700 border-red-200',
  converted: 'bg-neutral-950 text-white border-neutral-950',
};

const abbreviateAddress = (raw: string, maxLen = 26): string => {
  const clean = (raw || '').trim();
  if (!clean) return '—';
  const parts = clean
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    const cityState =
      parts.find((part) => /\s-\s[A-Z]{2}$/.test(part)) || parts[parts.length - 1];
    if (cityState && cityState.length <= maxLen) return cityState;
    if (cityState) return `${cityState.slice(0, maxLen - 1).trimEnd()}…`;
  }
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
};

export const QuotesView: React.FC<QuotesViewProps> = ({
  tenant,
  ownerUid,
  quotes,
  clients,
  nextFreightNumber,
  onConvertedToFreight,
}) => {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Quote | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [code, setCode] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientDoc, setClientDoc] = useState('');
  const [clientCnpjInfo, setClientCnpjInfo] = useState<CnpjLookupResult | null>(null);
  const [clientPhone, setClientPhone] = useState('');
  const [originCep, setOriginCep] = useState('');
  const [destCep, setDestCep] = useState('');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [distanceKm, setDistanceKm] = useState('0');
  const [cargoDescription, setCargoDescription] = useState('');
  const [weightKg, setWeightKg] = useState('0');
  const [estimatedCost, setEstimatedCost] = useState('0');
  const [freightPrice, setFreightPrice] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [validUntil, setValidUntil] = useState(addDaysISO(7));
  const [status, setStatus] = useState<QuoteStatus>('sent');
  const [notes, setNotes] = useState('');

  const openCreate = () => {
    setFormError(null);
    setEditing(null);
    setCode(`ORC-${new Date().getFullYear()}-${String(quotes.length + 1).padStart(3, '0')}`);
    setClientId('');
    setClientName('');
    setClientDoc('');
    setClientCnpjInfo(null);
    setClientPhone('');
    setOriginCep('');
    setDestCep('');
    setOrigin('');
    setDestination('');
    setDistanceKm('0');
    setCargoDescription('');
    setWeightKg('0');
    setEstimatedCost('0');
    setFreightPrice('');
    setPaymentMethod('pix');
    setValidUntil(addDaysISO(7));
    setStatus('sent');
    setNotes('');
    setModalOpen(true);
  };

  const openEdit = (q: Quote) => {
    setFormError(null);
    setEditing(q);
    setCode(q.code);
    setClientId(q.clientId || '');
    setClientName(q.clientName);
    setClientDoc('');
    setClientCnpjInfo(null);
    setClientPhone(formatBrazilianPhoneMask(q.clientPhone || ''));
    setOriginCep('');
    setDestCep('');
    setOrigin(q.origin);
    setDestination(q.destination);
    setDistanceKm(String(q.distanceKm || 0));
    setCargoDescription(q.cargoDescription || '');
    setWeightKg(String(q.weightKg || 0));
    setEstimatedCost(String(q.estimatedCost || 0));
    setFreightPrice(String(q.freightPrice));
    setPaymentMethod(q.paymentMethod);
    setValidUntil(q.validUntil);
    setStatus(q.status);
    setNotes(q.notes || '');
    setModalOpen(true);
  };

  const handleSelectClient = (id: string) => {
    setClientId(id);
    const found = clients.find((c) => c.id === id);
    if (found) {
      setClientName(found.name);
      if (found.phone) setClientPhone(formatBrazilianPhoneMask(found.phone));
      if (found.document) setClientDoc(found.document);
    }
  };

  const clampNumber = (raw: string | number, max: number): number => {
    const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(max, Math.round(n * 100) / 100);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanCode = code.trim().slice(0, 32);
    const cleanClientName = clientName.trim().slice(0, 120);
    const cleanOrigin = origin.trim().slice(0, 120);
    const cleanDestination = destination.trim().slice(0, 120);

    if (cleanCode.length < 2) {
      setFormError('Informe um código válido com pelo menos 2 caracteres (ex.: ORC-2026-001).');
      return;
    }
    if (cleanClientName.length < 1) {
      setFormError('Informe o nome do cliente.');
      return;
    }
    if (cleanOrigin.length < 2) {
      setFormError('Informe a origem com pelo menos 2 caracteres (ex.: São Paulo - SP).');
      return;
    }
    if (cleanDestination.length < 2) {
      setFormError('Informe o destino com pelo menos 2 caracteres (ex.: Curitiba - PR).');
      return;
    }
    if (clientDoc.trim()) {
      const checkDoc = validateCpfOrCnpj(clientDoc);
      if (!checkDoc.valid) {
        setFormError(checkDoc.error || 'CPF/CNPJ inválido.');
        return;
      }
    }

    const safeOwnerUid = (ownerUid || tenant.ownerUid || '').trim();
    if (!safeOwnerUid) {
      setFormError('Não foi possível identificar o proprietário da empresa. Recarregue a página.');
      return;
    }

    const validPaymentMethods: PaymentMethod[] = ['pix', 'dinheiro', 'cartao', 'transferencia'];
    const validStatuses: QuoteStatus[] = ['draft', 'sent', 'approved', 'rejected', 'converted'];
    const safePaymentMethod: PaymentMethod = validPaymentMethods.includes(paymentMethod)
      ? paymentMethod
      : 'pix';
    const safeStatus: QuoteStatus = validStatuses.includes(status) ? status : 'sent';
    const safeValidUntil = (validUntil || addDaysISO(7)).trim().slice(0, 32);

    setSaving(true);
    const colPath = `tenants/${tenant.id}/quotes`;
    try {
      const payload = {
        code: cleanCode,
        clientId: clientId.trim().slice(0, 128),
        clientName: cleanClientName,
        clientPhone: clientPhone.trim().slice(0, 32),
        origin: cleanOrigin,
        destination: cleanDestination,
        distanceKm: clampNumber(distanceKm, 100000),
        cargoDescription: cargoDescription.trim().slice(0, 200),
        weightKg: clampNumber(weightKg, 1000000),
        estimatedCost: clampNumber(estimatedCost, 100000000),
        freightPrice: clampNumber(freightPrice, 100000000),
        paymentMethod: safePaymentMethod,
        validUntil: safeValidUntil,
        status: safeStatus,
        notes: notes.trim().slice(0, 600),
        updatedAt: serverTimestamp(),
      };
      if (editing) {
        await updateDoc(doc(db, colPath, editing.id), payload);
      } else {
        await addDoc(collection(db, colPath), {
          ...payload,
          tenantId: tenant.id,
          ownerUid: safeOwnerUid,
          createdAt: serverTimestamp(),
        });
      }
      setModalOpen(false);
    } catch (error) {
      setFormError('Não foi possível salvar o orçamento. Verifique os dados informados e sua conexão.');
      handleFirestoreError(
        error,
        editing ? OperationType.UPDATE : OperationType.CREATE,
        editing ? `${colPath}/${editing.id}` : colPath
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConvertToFreight = async (q: Quote) => {
    if (q.status === 'converted') return;
    const safeOwnerUid = (ownerUid || tenant.ownerUid || '').trim();
    const safeOrigin = (q.origin || '').trim().slice(0, 120);
    const safeDestination = (q.destination || '').trim().slice(0, 120);
    const safeFreightValue = clampNumber(q.freightPrice, 100000000);

    const batch = writeBatch(db);
    const freightRef = doc(collection(db, `tenants/${tenant.id}/freights`));
    const freightCode = `FRT-${new Date().getFullYear()}-${String(nextFreightNumber).padStart(3, '0')}`;

    batch.set(freightRef, {
      tenantId: tenant.id,
      ownerUid: safeOwnerUid,
      code: freightCode.slice(0, 32),
      clientId: (q.clientId || '').trim().slice(0, 128),
      clientName: (q.clientName || 'Cliente').trim().slice(0, 120),
      vehicleId: '',
      vehiclePlate: '',
      driverName: '',
      origin: safeOrigin.length >= 2 ? safeOrigin : 'Origem',
      destination: safeDestination.length >= 2 ? safeDestination : 'Destino',
      distanceKm: clampNumber(q.distanceKm || 0, 100000),
      cargoDescription: (q.cargoDescription || '').trim().slice(0, 200),
      weightKg: clampNumber(q.weightKg || 0, 1000000),
      freightValue: safeFreightValue,
      totalExpenses: 0,
      netProfit: safeFreightValue,
      paymentMethod: q.paymentMethod,
      paymentStatus: 'pending',
      status: 'scheduled',
      departureDate: todayISO(),
      deliveryDate: '',
      notes: `Convertido do orçamento ${q.code}. ${q.notes || ''}`.trim().slice(0, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, `tenants/${tenant.id}/quotes`, q.id), {
      status: 'converted',
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
      onConvertedToFreight();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `tenants/${tenant.id}/quotes/${q.id}`);
    }
  };

  const showSuccess = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => {
      setFeedback((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const handleQuickApprove = async (q: Quote) => {
    if (q.status === 'approved' || q.status === 'converted') return;
    setBusyActionId(q.id);
    const colPath = `tenants/${tenant.id}/quotes`;
    try {
      await updateDoc(doc(db, colPath, q.id), {
        status: 'approved',
        updatedAt: serverTimestamp(),
      });
      showSuccess(`Orçamento ${q.code} aprovado com sucesso.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `${colPath}/${q.id}`);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDelete = async (q: Quote) => {
    const colPath = `tenants/${tenant.id}/quotes`;
    try {
      await deleteDoc(doc(db, colPath, q.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${colPath}/${q.id}`);
    }
  };

  const filtered = quotes.filter((q) => {
    const s = search.toLowerCase();
    return (
      q.code.toLowerCase().includes(s) ||
      q.clientName.toLowerCase().includes(s) ||
      q.origin.toLowerCase().includes(s) ||
      q.destination.toLowerCase().includes(s)
    );
  });

  const previewProfit = (Number(freightPrice) || 0) - (Number(estimatedCost) || 0);

  const approvedAndConverted = quotes.filter(
    (q) => q.status === 'approved' || q.status === 'converted'
  );
  const sentQuotesCount = quotes.filter((q) => q.status === 'sent').length;
  const totalProposedValue = quotes.reduce((acc, q) => acc + (Number(q.freightPrice) || 0), 0);
  const approvedRevenue = approvedAndConverted.reduce(
    (acc, q) => acc + (Number(q.freightPrice) || 0),
    0
  );
  const approvedEstimatedCost = approvedAndConverted.reduce(
    (acc, q) => acc + (Number(q.estimatedCost) || 0),
    0
  );
  const approvedEstimatedProfit = approvedRevenue - approvedEstimatedCost;
  const averageMarginPercent =
    approvedRevenue > 0 ? (approvedEstimatedProfit / approvedRevenue) * 100 : 0;

  return (
    <div className="space-y-5">
      {/* KPI Strip — Indicadores de Orçamentos de Fretes */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-neutral-500">Orçamentos de Fretes</div>
          <div className="mt-1.5 text-2xl font-mono font-bold text-neutral-950 tabular-nums">
            {quotes.length}
          </div>
          <div className="mt-1 text-[11px] text-neutral-500 tabular-nums">
            {approvedAndConverted.length} aprovados · {sentQuotesCount} enviados
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-neutral-500">Faturamento Aprovado</div>
          <div className="mt-1.5 text-xl font-mono font-bold text-neutral-950 tabular-nums truncate">
            {formatBRL(approvedRevenue)}
          </div>
          <div className="mt-1 text-[11px] text-neutral-500 tabular-nums truncate">
            Total em propostas: {formatBRL(totalProposedValue)}
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-neutral-500">Custo Estimado</div>
          <div className="mt-1.5 text-xl font-mono font-bold text-amber-700 tabular-nums truncate">
            {formatBRL(approvedEstimatedCost)}
          </div>
          <div className="mt-1 text-[11px] text-neutral-500 tabular-nums">
            Base de {approvedAndConverted.length} orçamento(s) aprovado(s)
          </div>
        </div>

        <div className="bg-neutral-950 text-white border border-neutral-900 rounded-xl p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-neutral-400">
            <span>Lucro Previsto</span>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div
            className={`mt-1.5 text-xl font-mono font-bold tabular-nums truncate ${
              approvedEstimatedProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {formatBRL(approvedEstimatedProfit)}
          </div>
          <div className="mt-1 text-[11px] text-neutral-400 tabular-nums">
            Margem média: {averageMarginPercent.toFixed(1)}%
          </div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar orçamento por código, cliente ou rota..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CompanyLogoToolbarButton tenant={tenant} docLabel="ORÇAMENTO DE FRETE" />
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Novo Orçamento
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3 text-xs text-emerald-900">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {feedback}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-700 hover:text-emerald-950 font-semibold shrink-0"
          >
            Fechar
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center">
          <FileText className="w-8 h-8 text-neutral-300 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-neutral-900">Nenhum orçamento criado</h3>
          <p className="text-xs text-neutral-500 mt-1 mb-4">
            Crie propostas comerciais, gere PDFs profissionais e envie diretamente no WhatsApp do cliente.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 bg-neutral-950 text-white text-xs font-semibold rounded-lg"
          >
            Criar Primeiro Orçamento
          </button>
        </div>
      ) : (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                  <th className="py-2.5 px-4">Código</th>
                  <th className="py-2.5 px-4">Cliente</th>
                  <th className="py-2.5 px-4">Rota</th>
                  <th className="py-2.5 px-4">Pagamento</th>
                  <th className="py-2.5 px-4">Validade</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Valor</th>
                  <th className="py-2.5 px-4 text-right">PDF / WhatsApp / Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {filtered.map((q) => {
                  const isApproved = q.status === 'approved' || q.status === 'converted';
                  return (
                    <tr key={q.id} className="hover:bg-neutral-50/70">
                      <td className="py-3 px-4 font-mono font-bold text-neutral-950 whitespace-nowrap">
                        {q.code}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-neutral-900">{q.clientName}</div>
                        {q.clientPhone && (
                          <div className="text-[11px] font-mono text-neutral-500">{q.clientPhone}</div>
                        )}
                      </td>
                      <td
                        className="py-3 px-4 text-neutral-700 whitespace-nowrap"
                        title={`${q.origin} → ${q.destination}`}
                      >
                        {abbreviateAddress(q.origin)} → {abbreviateAddress(q.destination)}
                      </td>
                      <td className="py-3 px-4 text-neutral-700 whitespace-nowrap">
                        {PAYMENT_METHOD_LABELS[q.paymentMethod]}
                      </td>
                      <td className="py-3 px-4 font-mono text-neutral-600 whitespace-nowrap">
                        {formatDateBR(q.validUntil)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded border ${QUOTE_STATUS_STYLE[q.status]}`}
                        >
                          {QUOTE_STATUS_LABELS[q.status]}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-neutral-950 whitespace-nowrap">
                        {formatBRL(q.freightPrice)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {!isApproved && q.status !== 'rejected' && (
                            <button
                              type="button"
                              disabled={busyActionId === q.id}
                              onClick={() => void handleQuickApprove(q)}
                              title="Aprovar orçamento"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Aprovar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => generateQuotePdf(q, tenant)}
                            title="Baixar PDF"
                            className="p-1.5 text-neutral-700 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={buildQuoteWhatsAppUrl(q, tenant)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Compartilhar no WhatsApp"
                            className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-md"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          {q.status !== 'converted' && (
                            <button
                              type="button"
                              disabled={busyActionId === q.id}
                              onClick={() => void handleConvertToFreight(q)}
                              title="Converter em Frete"
                              className="p-1.5 text-neutral-700 hover:text-emerald-700 hover:bg-emerald-50 rounded-md disabled:opacity-50"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(q)}
                            title="Editar"
                            className="p-1.5 text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(q)}
                            title="Excluir"
                            className="p-1.5 text-neutral-500 hover:text-red-600 hover:bg-red-50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
              <h3 className="text-base font-bold text-neutral-950">
                {editing ? 'Editar Orçamento' : 'Novo Orçamento de Frete'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-neutral-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Código *</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={32}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Selecionar Cliente Cadastrado
                  </label>
                  <select
                    value={clientId}
                    onChange={(e) => handleSelectClient(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="">Informar manualmente abaixo</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-3">
                <DocumentLookupField
                  mode="cpf_or_cnpj"
                  label="CPF ou CNPJ do Cliente (consulta automática para CNPJ)"
                  value={clientDoc}
                  onChangeValue={(masked) => {
                    setClientDoc(masked);
                    if (masked.replace(/\D/g, '').length < 14) setClientCnpjInfo(null);
                  }}
                  onCnpjFound={(data) => {
                    setClientCnpjInfo(data);
                    setClientName(data.legalName);
                    if (data.phone) setClientPhone(formatBrazilianPhoneMask(data.phone));
                    if (data.cep) setOriginCep(data.cep);
                    if (data.city && data.state && !origin.trim()) {
                      setOrigin(`${data.city} - ${data.state}`);
                    }
                  }}
                />
                <CnpjInfoCard data={clientCnpjInfo} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Nome do Cliente *</label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">WhatsApp do Cliente</label>
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    maxLength={15}
                    value={clientPhone}
                    onChange={(e) => setClientPhone(formatBrazilianPhoneMask(e.target.value))}
                    placeholder="(11) 99999-9999"
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <QuickCepField
                    label="CEP de Origem (ViaCEP)"
                    value={originCep}
                    onChangeValue={setOriginCep}
                    onAddressFound={(cepData) => {
                      const label = [
                        cepData.street,
                        cepData.neighborhood,
                        cepData.city && cepData.state ? `${cepData.city} - ${cepData.state}` : cepData.city,
                      ]
                        .filter(Boolean)
                        .join(', ');
                      if (label) setOrigin(label.slice(0, 120));
                    }}
                  />
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Origem *</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={origin}
                      onChange={(e) => setOrigin(e.target.value)}
                      placeholder="São Paulo - SP"
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <QuickCepField
                    label="CEP de Destino (ViaCEP)"
                    value={destCep}
                    onChangeValue={setDestCep}
                    onAddressFound={(cepData) => {
                      const label = [
                        cepData.street,
                        cepData.neighborhood,
                        cepData.city && cepData.state ? `${cepData.city} - ${cepData.state}` : cepData.city,
                      ]
                        .filter(Boolean)
                        .join(', ');
                      if (label) setDestination(label.slice(0, 120));
                    }}
                  />
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Destino *</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                      placeholder="Curitiba - PR"
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Distância (km)</label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={distanceKm}
                    onChange={(e) => setDistanceKm(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Peso (kg)</label>
                  <input
                    type="number"
                    min={0}
                    max={1000000}
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Carga</label>
                  <input
                    type="text"
                    maxLength={200}
                    value={cargoDescription}
                    onChange={(e) => setCargoDescription(e.target.value)}
                    placeholder="Paletizada / Seca"
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-lg bg-neutral-50 border border-neutral-200">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Custo Estimado (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={100000000}
                    value={estimatedCost}
                    onChange={(e) => setEstimatedCost(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Valor Orçado (R$) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={100000000}
                    required
                    value={freightPrice}
                    onChange={(e) => setFreightPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Lucro Previsto</label>
                  <div
                    className={`px-3 py-2 text-sm font-mono font-bold rounded-lg border bg-white tabular-nums ${
                      previewProfit >= 0 ? 'text-emerald-700 border-emerald-200' : 'text-red-600 border-red-200'
                    }`}
                  >
                    {formatBRL(previewProfit)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Pagamento</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                    <option value="transferencia">Transferência</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Validade *</label>
                  <input
                    type="date"
                    required
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as QuoteStatus)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="draft">Rascunho</option>
                    <option value="sent">Enviado</option>
                    <option value="approved">Aprovado</option>
                    <option value="rejected">Recusado</option>
                    <option value="converted">Convertido em Frete</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Observações</label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-100 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60"
                >
                  {saving ? 'Salvando...' : 'Salvar Orçamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
