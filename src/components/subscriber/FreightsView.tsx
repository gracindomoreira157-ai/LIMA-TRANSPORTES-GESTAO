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
  FileDown,
  MessageCircle,
  Pencil,
  Plus,
  Receipt,
  Search,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import { validateCpfOrCnpj, type CnpjLookupResult } from '../../lib/brDocuments';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import { buildFreightWhatsAppUrl, generateFreightPdf } from '../../lib/pdfAndWhatsApp';
import {
  CnpjInfoCard,
  DocumentLookupField,
  QuickCepField,
} from '../common/DocumentCepTools';
import {
  FREIGHT_EXPENSE_CATEGORY_LABELS,
  FREIGHT_PAYMENT_STATUS_LABELS,
  FREIGHT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  abbreviateAddress,
  addDaysISO,
  formatBRL,
  formatDateBR,
  todayISO,
  type Client,
  type Freight,
  type FreightExpense,
  type FreightExpenseCategory,
  type FreightPaymentStatus,
  type FreightStatus,
  type PaymentMethod,
  type Plan,
  type Tenant,
  type Vehicle,
} from '../../types/domain';

interface FreightsViewProps {
  tenant: Tenant;
  ownerUid: string;
  freights: Freight[];
  freightExpenses: FreightExpense[];
  clients: Client[];
  vehicles: Vehicle[];
  currentPlan?: Plan;
  canAccessFinancial?: boolean;
  onUpgradePlan: () => void;
}

export const FreightsView: React.FC<FreightsViewProps> = ({
  tenant,
  ownerUid,
  freights,
  freightExpenses,
  clients,
  vehicles,
  currentPlan,
  canAccessFinancial = true,
  onUpgradePlan,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [expenseModalFreight, setExpenseModalFreight] = useState<Freight | null>(null);
  const [editing, setEditing] = useState<Freight | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  // Freight form state
  const [code, setCode] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [senderDoc, setSenderDoc] = useState('');
  const [senderCep, setSenderCep] = useState('');
  const [senderCnpjInfo, setSenderCnpjInfo] = useState<CnpjLookupResult | null>(null);
  const [recipientDoc, setRecipientDoc] = useState('');
  const [recipientCep, setRecipientCep] = useState('');
  const [recipientCnpjInfo, setRecipientCnpjInfo] = useState<CnpjLookupResult | null>(null);
  const [vehicleId, setVehicleId] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [driverName, setDriverName] = useState('');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [distanceKm, setDistanceKm] = useState('0');
  const [cargoDescription, setCargoDescription] = useState('');
  const [weightKg, setWeightKg] = useState('0');
  const [freightValue, setFreightValue] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [paymentStatus, setPaymentStatus] = useState<FreightPaymentStatus>('pending');
  const [status, setStatus] = useState<FreightStatus>('scheduled');
  const [departureDate, setDepartureDate] = useState(todayISO());
  const [deliveryDate, setDeliveryDate] = useState('');
  const [notes, setNotes] = useState('');

  // Individual Freight Expense form state
  const [expCategory, setExpCategory] = useState<FreightExpenseCategory>('combustivel');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(todayISO());
  const [expMethod, setExpMethod] = useState<PaymentMethod>('pix');
  const [expNotes, setExpNotes] = useState('');

  const currentMonthPrefix = todayISO().slice(0, 7);
  const freightsThisMonth = freights.filter((f) => f.departureDate.startsWith(currentMonthPrefix)).length;
  const maxFreights = currentPlan?.maxFreightsPerMonth ?? 9999;

  const openCreate = () => {
    if (freightsThisMonth >= maxFreights) {
      setFeedback(
        `Limite mensal de ${maxFreights} fretes atingido no plano ${currentPlan?.name || 'atual'}.`
      );
      return;
    }
    setFeedback(null);
    setModalError(null);
    setEditing(null);
    setCode(`FRT-${new Date().getFullYear()}-${String(freights.length + 1).padStart(3, '0')}`);
    setClientId('');
    setClientName('');
    setSenderDoc('');
    setSenderCep('');
    setSenderCnpjInfo(null);
    setRecipientDoc('');
    setRecipientCep('');
    setRecipientCnpjInfo(null);
    setVehicleId('');
    setVehiclePlate('');
    setDriverName('');
    setOrigin('');
    setDestination('');
    setDistanceKm('0');
    setCargoDescription('');
    setWeightKg('0');
    setFreightValue('');
    setPaymentMethod('pix');
    setPaymentStatus('pending');
    setStatus('scheduled');
    setDepartureDate(todayISO());
    setDeliveryDate('');
    setNotes('');
    setModalOpen(true);
  };

  const openEdit = (f: Freight) => {
    setFeedback(null);
    setModalError(null);
    setEditing(f);
    setCode(f.code);
    setClientId(f.clientId || '');
    setClientName(f.clientName);
    setSenderDoc('');
    setSenderCep('');
    setSenderCnpjInfo(null);
    setRecipientDoc('');
    setRecipientCep('');
    setRecipientCnpjInfo(null);
    setVehicleId(f.vehicleId || '');
    setVehiclePlate(f.vehiclePlate || '');
    setDriverName(f.driverName || '');
    setOrigin(f.origin);
    setDestination(f.destination);
    setDistanceKm(String(f.distanceKm || 0));
    setCargoDescription(f.cargoDescription || '');
    setWeightKg(String(f.weightKg || 0));
    setFreightValue(String(f.freightValue));
    setPaymentMethod(f.paymentMethod);
    setPaymentStatus(f.paymentStatus);
    setStatus(f.status);
    setDepartureDate(f.departureDate);
    setDeliveryDate(f.deliveryDate || '');
    setNotes(f.notes || '');
    setModalOpen(true);
  };

  const handleSelectClient = (id: string) => {
    setClientId(id);
    const c = clients.find((item) => item.id === id);
    if (c) setClientName(c.name);
  };

  const handleSelectVehicle = (id: string) => {
    setVehicleId(id);
    const v = vehicles.find((item) => item.id === id);
    if (v) {
      setVehiclePlate(v.plate);
      if (v.driverName) setDriverName(v.driverName);
    }
  };

  const clampNumber = (raw: string | number, max: number): number => {
    const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(max, Math.round(n * 100) / 100);
  };

  const validPaymentMethods: PaymentMethod[] = ['pix', 'dinheiro', 'cartao', 'transferencia'];
  const sanitizePaymentMethod = (m: unknown): PaymentMethod =>
    validPaymentMethods.includes(m as PaymentMethod) ? (m as PaymentMethod) : 'pix';

  const handleSaveFreight = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    const cleanCode = code.trim().slice(0, 32);
    const cleanClientName = clientName.trim().slice(0, 120);
    const cleanOrigin = origin.trim().slice(0, 120);
    const cleanDestination = destination.trim().slice(0, 120);

    if (cleanCode.length < 2) {
      setModalError('Informe um código válido com pelo menos 2 caracteres (ex.: FRT-2026-001).');
      return;
    }
    if (cleanClientName.length < 1) {
      setModalError('Informe o nome do cliente.');
      return;
    }
    if (cleanOrigin.length < 2) {
      setModalError('Informe a origem com pelo menos 2 caracteres.');
      return;
    }
    if (cleanDestination.length < 2) {
      setModalError('Informe o destino com pelo menos 2 caracteres.');
      return;
    }
    if (senderDoc.trim()) {
      const checkSender = validateCpfOrCnpj(senderDoc);
      if (!checkSender.valid) {
        setModalError(`Remetente: ${checkSender.error || 'CPF/CNPJ inválido.'}`);
        return;
      }
    }
    if (recipientDoc.trim()) {
      const checkRecipient = validateCpfOrCnpj(recipientDoc);
      if (!checkRecipient.valid) {
        setModalError(`Destinatário: ${checkRecipient.error || 'CPF/CNPJ inválido.'}`);
        return;
      }
    }
    const safeOwnerUid = (ownerUid || tenant.ownerUid || '').trim();
    if (!safeOwnerUid) {
      setModalError('Não foi possível identificar o proprietário da empresa. Recarregue a página.');
      return;
    }

    setSaving(true);
    const colPath = `tenants/${tenant.id}/freights`;
    const numericValue = clampNumber(freightValue, 100000000);
    const currentExpenses = editing
      ? freightExpenses
          .filter((ex) => ex.freightId === editing.id)
          .reduce((acc, ex) => acc + ex.amount, 0)
      : 0;
    const clampedExpenses = clampNumber(currentExpenses, 100000000);
    const netProfit = Math.max(-100000000, Math.min(100000000, Number((numericValue - clampedExpenses).toFixed(2))));

    try {
      const payload = {
        code: cleanCode,
        clientId: clientId.trim().slice(0, 128),
        clientName: cleanClientName,
        vehicleId: vehicleId.trim().slice(0, 128),
        vehiclePlate: vehiclePlate.trim().toUpperCase().slice(0, 16),
        driverName: driverName.trim().slice(0, 100),
        origin: cleanOrigin,
        destination: cleanDestination,
        distanceKm: clampNumber(distanceKm, 100000),
        cargoDescription: cargoDescription.trim().slice(0, 200),
        weightKg: clampNumber(weightKg, 1000000),
        freightValue: numericValue,
        totalExpenses: clampedExpenses,
        netProfit,
        paymentMethod: sanitizePaymentMethod(paymentMethod),
        paymentStatus,
        status,
        departureDate: (departureDate || todayISO()).trim().slice(0, 32),
        deliveryDate: (deliveryDate || '').trim().slice(0, 32),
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
      handleFirestoreError(
        error,
        editing ? OperationType.UPDATE : OperationType.CREATE,
        editing ? `${colPath}/${editing.id}` : colPath
      );
    } finally {
      setSaving(false);
    }
  };

  const handleAddFreightExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expenseModalFreight) return;
    const amount = clampNumber(expAmount, 10000000);
    const cleanDesc = expDesc.trim().slice(0, 160);
    const safeOwnerUid = (ownerUid || tenant.ownerUid || '').trim();
    if (amount <= 0 || cleanDesc.length < 2 || !safeOwnerUid) return;

    setSaving(true);
    const batch = writeBatch(db);
    const expRef = doc(collection(db, `tenants/${tenant.id}/freightExpenses`));
    const freightRef = doc(db, `tenants/${tenant.id}/freights`, expenseModalFreight.id);

    const existingSum = freightExpenses
      .filter((item) => item.freightId === expenseModalFreight.id)
      .reduce((acc, item) => acc + item.amount, 0);
    const newTotalExpenses = clampNumber(existingSum + amount, 100000000);
    const newNetProfit = Math.max(
      -100000000,
      Math.min(100000000, Number((expenseModalFreight.freightValue - newTotalExpenses).toFixed(2)))
    );

    batch.set(expRef, {
      tenantId: tenant.id,
      ownerUid: safeOwnerUid,
      freightId: expenseModalFreight.id,
      freightCode: (expenseModalFreight.code || 'FRT').trim().slice(0, 32),
      category: expCategory,
      description: cleanDesc,
      amount,
      date: (expDate || todayISO()).trim().slice(0, 32),
      paymentMethod: sanitizePaymentMethod(expMethod),
      notes: expNotes.trim().slice(0, 400),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(freightRef, {
      totalExpenses: newTotalExpenses,
      netProfit: newNetProfit,
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
      setExpenseModalFreight({
        ...expenseModalFreight,
        totalExpenses: newTotalExpenses,
        netProfit: newNetProfit,
      });
      setExpDesc('');
      setExpAmount('');
      setExpNotes('');
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `tenants/${tenant.id}/freightExpenses`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteFreightExpense = async (exp: FreightExpense, parentFreight: Freight) => {
    const batch = writeBatch(db);
    const expRef = doc(db, `tenants/${tenant.id}/freightExpenses`, exp.id);
    const freightRef = doc(db, `tenants/${tenant.id}/freights`, parentFreight.id);

    const remainingSum = freightExpenses
      .filter((item) => item.freightId === parentFreight.id && item.id !== exp.id)
      .reduce((acc, item) => acc + item.amount, 0);
    const newTotalExpenses = Number(remainingSum.toFixed(2));
    const newNetProfit = Number((parentFreight.freightValue - newTotalExpenses).toFixed(2));

    batch.delete(expRef);
    batch.update(freightRef, {
      totalExpenses: newTotalExpenses,
      netProfit: newNetProfit,
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
      setExpenseModalFreight({
        ...parentFreight,
        totalExpenses: newTotalExpenses,
        netProfit: newNetProfit,
      });
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.DELETE,
        `tenants/${tenant.id}/freightExpenses/${exp.id}`
      );
    }
  };

  const handleGenerateReceivable = async (f: Freight) => {
    setFeedback(null);
    setFeedbackError(null);

    if (!canAccessFinancial) {
      setFeedbackError('Seu usuário não tem permissão no módulo Financeiro para gerar contas a receber.');
      return;
    }

    const safeAmount = clampNumber(f.freightValue, 100000000);
    if (safeAmount <= 0) {
      setFeedbackError(
        `O frete ${f.code} está com valor zerado. Edite o frete e informe um valor maior que R$ 0,00 antes de gerar a conta a receber.`
      );
      return;
    }

    const safeOwnerUid = (ownerUid || tenant.ownerUid || '').trim();
    if (!safeOwnerUid) {
      setFeedbackError('Não foi possível identificar o proprietário da empresa. Recarregue a página.');
      return;
    }

    const cleanCode = (f.code || 'FRT').trim().slice(0, 32);
    const cleanOrigin = (f.origin || '').trim();
    const cleanDestination = (f.destination || '').trim();
    const routePart = cleanOrigin && cleanDestination ? ` (${cleanOrigin} -> ${cleanDestination})` : '';
    const rawDescription = `Frete ${cleanCode}${routePart}`.trim();
    const safeDescription = (rawDescription.length >= 2 ? rawDescription : `Frete ${cleanCode}`).slice(0, 160);
    const safeClientName = ((f.clientName || '').trim() || 'Cliente').slice(0, 120);
    const safeDueDate = ((f.deliveryDate || '').trim() || addDaysISO(15)).slice(0, 32);
    const isPaid = f.paymentStatus === 'paid';

    const colPath = `tenants/${tenant.id}/receivables`;
    try {
      await addDoc(collection(db, colPath), {
        tenantId: tenant.id,
        ownerUid: safeOwnerUid,
        description: safeDescription,
        clientId: (f.clientId || '').trim().slice(0, 128),
        clientName: safeClientName,
        freightId: f.id.slice(0, 128),
        freightCode: cleanCode,
        amount: safeAmount,
        dueDate: safeDueDate,
        paidDate: isPaid ? todayISO() : '',
        paymentMethod: sanitizePaymentMethod(f.paymentMethod),
        status: isPaid ? 'paid' : 'pending',
        notes: 'Lançado automaticamente a partir do módulo de fretes.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setFeedback(`Conta a receber gerada para o frete ${cleanCode}.`);
    } catch (error) {
      setFeedbackError('Não foi possível gerar a conta a receber. Verifique suas permissões financeiras.');
      handleFirestoreError(error, OperationType.CREATE, colPath);
    }
  };

  const handleDeleteFreight = async (f: Freight) => {
    const colPath = `tenants/${tenant.id}/freights`;
    try {
      await deleteDoc(doc(db, colPath, f.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${colPath}/${f.id}`);
    }
  };

  const filtered = freights.filter((f) => {
    const q = search.toLowerCase();
    const matchesSearch =
      f.code.toLowerCase().includes(q) ||
      f.clientName.toLowerCase().includes(q) ||
      f.origin.toLowerCase().includes(q) ||
      f.destination.toLowerCase().includes(q) ||
      (f.vehiclePlate || '').toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'all' || f.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const modalExpenses = expenseModalFreight
    ? freightExpenses.filter((e) => e.freightId === expenseModalFreight.id)
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar frete por código, cliente, rota ou placa..."
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
            {[
              { id: 'all', label: 'Todos' },
              { id: 'scheduled', label: 'Agendados' },
              { id: 'in_transit', label: 'Em trânsito' },
              { id: 'delivered', label: 'Entregues' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white text-neutral-950 shadow-sm'
                    : 'text-neutral-600 hover:text-neutral-950'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Novo Frete
        </button>
      </div>

      {feedbackError && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-center justify-between gap-3 text-xs text-red-800">
          <span>{feedbackError}</span>
          <button
            type="button"
            onClick={() => setFeedbackError(null)}
            className="text-red-600 hover:text-red-900 font-semibold shrink-0"
          >
            Fechar
          </button>
        </div>
      )}

      {feedback && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3 text-xs text-emerald-900">
          <span>{feedback}</span>
          {freightsThisMonth >= maxFreights && (
            <button
              type="button"
              onClick={onUpgradePlan}
              className="px-3 py-1.5 bg-neutral-950 text-white rounded-md font-semibold whitespace-nowrap"
            >
              Fazer Upgrade
            </button>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center">
          <Truck className="w-8 h-8 text-neutral-300 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-neutral-900">Nenhum frete registrado</h3>
          <p className="text-xs text-neutral-500 mt-1 mb-4">
            Registre seus fretes e lance despesas individuais de viagem para ver o lucro líquido automático.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 bg-neutral-950 text-white text-xs font-semibold rounded-lg"
          >
            Cadastrar Primeiro Frete
          </button>
        </div>
      ) : (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                  <th className="py-2.5 px-4">Frete / Data</th>
                  <th className="py-2.5 px-4">Cliente & Veículo</th>
                  <th className="py-2.5 px-4">Rota</th>
                  <th className="py-2.5 px-4">Status / Pgto</th>
                  <th className="py-2.5 px-4 text-right">Valor</th>
                  <th className="py-2.5 px-4 text-right">Despesas</th>
                  <th className="py-2.5 px-4 text-right">Lucro Auto</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {filtered.map((f) => {
                  const clientObj = clients.find((c) => c.id === f.clientId);
                  const fExps = freightExpenses.filter((e) => e.freightId === f.id);
                  return (
                    <tr key={f.id} className="hover:bg-neutral-50/70">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-bold text-neutral-950">{f.code}</div>
                        <div className="text-[11px] font-mono text-neutral-500">
                          {formatDateBR(f.departureDate)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-neutral-900 max-w-[180px] truncate">
                          {f.clientName}
                        </div>
                        <div className="text-[11px] text-neutral-500 font-mono">
                          {f.vehiclePlate || 'Sem placa'}{f.driverName ? ` · ${f.driverName}` : ''}
                        </div>
                      </td>
                      <td
                        className="py-3 px-4 text-neutral-700 whitespace-nowrap"
                        title={`${f.origin} → ${f.destination}`}
                      >
                        <div className="max-w-[220px] truncate text-[11px] font-medium">
                          {abbreviateAddress(f.origin, 22)} → {abbreviateAddress(f.destination, 22)}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-semibold text-neutral-800">
                          {FREIGHT_STATUS_LABELS[f.status]}
                        </div>
                        <div className="text-[11px] text-neutral-500">
                          {PAYMENT_METHOD_LABELS[f.paymentMethod]} · {FREIGHT_PAYMENT_STATUS_LABELS[f.paymentStatus]}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-neutral-950">
                        {formatBRL(f.freightValue)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-neutral-600">
                        <button
                          type="button"
                          onClick={() => setExpenseModalFreight(f)}
                          className="underline decoration-dotted hover:text-neutral-950"
                          title="Gerenciar despesas deste frete"
                        >
                          {formatBRL(f.totalExpenses)} ({fExps.length})
                        </button>
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-bold tabular-nums ${
                          f.netProfit >= 0 ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {formatBRL(f.netProfit)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setExpenseModalFreight(f)}
                            title="Despesas Individuais do Frete"
                            className="p-1.5 text-neutral-700 hover:text-emerald-700 hover:bg-emerald-50 rounded-md"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                          </button>
                          {canAccessFinancial && (
                            <button
                              type="button"
                              onClick={() => void handleGenerateReceivable(f)}
                              title="Gerar Conta a Receber"
                              className="p-1.5 text-neutral-700 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => generateFreightPdf(f, fExps, tenant)}
                            title="Baixar Demonstrativo PDF"
                            className="p-1.5 text-neutral-700 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={buildFreightWhatsAppUrl(f, tenant, clientObj?.phone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Compartilhar no WhatsApp"
                            className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-md"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => openEdit(f)}
                            title="Editar frete"
                            className="p-1.5 text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {f.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteFreight(f)}
                              title="Excluir frete"
                              className="p-1.5 text-neutral-500 hover:text-red-600 hover:bg-red-50 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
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

      {/* Create / Edit Freight Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
              <h3 className="text-base font-bold text-neutral-950">
                {editing ? `Editar Frete ${editing.code}` : 'Novo Frete'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-neutral-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFreight} className="p-6 space-y-4">
              {modalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Código *</label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Cliente Cadastrado</label>
                  <select
                    value={clientId}
                    onChange={(e) => handleSelectClient(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="">Selecionar ou digitar</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Nome do Cliente *</label>
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Remetente & Destinatário: Consulta rápida CNPJ / CEP */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-xl bg-neutral-50 border border-neutral-200">
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-neutral-950">
                    Remetente / Origem (consulta rápida)
                  </div>
                  <DocumentLookupField
                    mode="cpf_or_cnpj"
                    label="CPF ou CNPJ do Remetente"
                    value={senderDoc}
                    onChangeValue={(masked) => {
                      setSenderDoc(masked);
                      if (masked.replace(/\D/g, '').length < 14) setSenderCnpjInfo(null);
                    }}
                    onCnpjFound={(data) => {
                      setSenderCnpjInfo(data);
                      if (!clientName.trim()) setClientName(data.legalName);
                      if (data.cep) setSenderCep(data.cep);
                      if (data.city && data.state) {
                        setOrigin(`${data.city} - ${data.state}`);
                      }
                    }}
                  />
                  <CnpjInfoCard data={senderCnpjInfo} />
                  <QuickCepField
                    label="CEP de Origem"
                    value={senderCep}
                    onChangeValue={setSenderCep}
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
                </div>

                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-neutral-950">
                    Destinatário / Destino (consulta rápida)
                  </div>
                  <DocumentLookupField
                    mode="cpf_or_cnpj"
                    label="CPF ou CNPJ do Destinatário"
                    value={recipientDoc}
                    onChangeValue={(masked) => {
                      setRecipientDoc(masked);
                      if (masked.replace(/\D/g, '').length < 14) setRecipientCnpjInfo(null);
                    }}
                    onCnpjFound={(data) => {
                      setRecipientCnpjInfo(data);
                      if (data.cep) setRecipientCep(data.cep);
                      if (data.city && data.state) {
                        setDestination(`${data.city} - ${data.state}`);
                      }
                      if (!notes.trim()) {
                        setNotes(`Destinatário: ${data.legalName}`);
                      }
                    }}
                  />
                  <CnpjInfoCard data={recipientCnpjInfo} />
                  <QuickCepField
                    label="CEP de Destino"
                    value={recipientCep}
                    onChangeValue={setRecipientCep}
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
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Veículo da Frota</label>
                  <select
                    value={vehicleId}
                    onChange={(e) => handleSelectVehicle(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="">Selecionar veículo</option>
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.plate} - {v.model}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Placa</label>
                  <input
                    type="text"
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Motorista</label>
                  <input
                    type="text"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Origem *</label>
                  <input
                    type="text"
                    required
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Destino *</label>
                  <input
                    type="text"
                    required
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Valor do Frete (R$) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    required
                    value={freightValue}
                    onChange={(e) => setFreightValue(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Forma de Pagamento</label>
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
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Situação Pagamento</label>
                  <select
                    value={paymentStatus}
                    onChange={(e) => setPaymentStatus(e.target.value as FreightPaymentStatus)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="pending">Pendente</option>
                    <option value="partial">Parcial</option>
                    <option value="paid">Pago</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Status Operacional</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as FreightStatus)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="scheduled">Agendado</option>
                    <option value="in_transit">Em trânsito</option>
                    <option value="delivered">Entregue</option>
                    <option value="cancelled">Cancelado</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Data de Saída *</label>
                  <input
                    type="date"
                    required
                    value={departureDate}
                    onChange={(e) => setDepartureDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Previsão / Entrega</label>
                  <input
                    type="date"
                    value={deliveryDate}
                    onChange={(e) => setDeliveryDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Distância (km)</label>
                  <input
                    type="number"
                    min={0}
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
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Descrição da Carga</label>
                  <input
                    type="text"
                    value={cargoDescription}
                    onChange={(e) => setCargoDescription(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Observações</label>
                <textarea
                  rows={2}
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
                  {saving ? 'Salvando...' : 'Salvar Frete'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Individual Freight Expenses Modal (with Automatic Net Profit Recalculation) */}
      {expenseModalFreight && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
              <div>
                <h3 className="text-base font-bold text-neutral-950">
                  Despesas Individuais — {expenseModalFreight.code}
                </h3>
                <p
                  className="text-[11px] text-neutral-500 max-w-md truncate"
                  title={`${expenseModalFreight.origin} → ${expenseModalFreight.destination}`}
                >
                  {abbreviateAddress(expenseModalFreight.origin, 26)} →{' '}
                  {abbreviateAddress(expenseModalFreight.destination, 26)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpenseModalFreight(null)}
                className="p-1 text-neutral-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Live Automatic Profit Summary */}
              <div className="grid grid-cols-3 gap-3 p-4 rounded-xl bg-neutral-950 text-white">
                <div>
                  <div className="text-[11px] text-neutral-400">Valor do Frete</div>
                  <div className="text-base font-mono font-bold tabular-nums mt-0.5">
                    {formatBRL(expenseModalFreight.freightValue)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-neutral-400">Despesas do Frete</div>
                  <div className="text-base font-mono font-bold tabular-nums text-amber-400 mt-0.5">
                    {formatBRL(expenseModalFreight.totalExpenses)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-neutral-400">Lucro Líquido Automático</div>
                  <div
                    className={`text-base font-mono font-bold tabular-nums mt-0.5 ${
                      expenseModalFreight.netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {formatBRL(expenseModalFreight.netProfit)}
                  </div>
                </div>
              </div>

              {/* Add Expense Form */}
              <form
                onSubmit={handleAddFreightExpense}
                className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-3"
              >
                <div className="text-xs font-bold text-neutral-900">Lançar Nova Despesa neste Frete</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-neutral-600 mb-1">Categoria</label>
                    <select
                      value={expCategory}
                      onChange={(e) => setExpCategory(e.target.value as FreightExpenseCategory)}
                      className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
                    >
                      {Object.entries(FREIGHT_EXPENSE_CATEGORY_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-neutral-600 mb-1">Descrição *</label>
                    <input
                      type="text"
                      required
                      value={expDesc}
                      onChange={(e) => setExpDesc(e.target.value)}
                      placeholder="Ex.: Abastecimento Posto KM 180"
                      className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-neutral-600 mb-1">Valor (R$) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={expAmount}
                      onChange={(e) => setExpAmount(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-neutral-600 mb-1">Data *</label>
                    <input
                      type="date"
                      required
                      value={expDate}
                      onChange={(e) => setExpDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-neutral-600 mb-1">Pagamento</label>
                    <select
                      value={expMethod}
                      onChange={(e) => setExpMethod(e.target.value as PaymentMethod)}
                      className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
                    >
                      <option value="pix">Pix</option>
                      <option value="dinheiro">Dinheiro</option>
                      <option value="cartao">Cartão</option>
                      <option value="transferencia">Transferência</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg disabled:opacity-60"
                  >
                    {saving ? 'Calculando...' : 'Adicionar Despesa'}
                  </button>
                </div>
              </form>

              {/* Expense List */}
              <div>
                <h4 className="text-xs font-bold text-neutral-900 mb-2">
                  Despesas Vinculadas ({modalExpenses.length})
                </h4>
                {modalExpenses.length === 0 ? (
                  <p className="text-xs text-neutral-500 py-4 text-center border border-dashed border-neutral-200 rounded-lg">
                    Nenhuma despesa individual lançada neste frete ainda.
                  </p>
                ) : (
                  <div className="divide-y divide-neutral-100 border border-neutral-200 rounded-lg">
                    {modalExpenses.map((ex) => (
                      <div key={ex.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="font-semibold text-neutral-900">{ex.description}</div>
                          <div className="text-[11px] text-neutral-500">
                            {FREIGHT_EXPENSE_CATEGORY_LABELS[ex.category]} · {formatDateBR(ex.date)} ·{' '}
                            {PAYMENT_METHOD_LABELS[ex.paymentMethod]}
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono font-bold tabular-nums text-neutral-950">
                            {formatBRL(ex.amount)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleDeleteFreightExpense(ex, expenseModalFreight)}
                            className="p-1 text-neutral-400 hover:text-red-600"
                            title="Remover despesa"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
