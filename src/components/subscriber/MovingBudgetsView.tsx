import React, { useMemo, useState } from 'react';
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
  Calculator,
  CheckCircle2,
  Eye,
  FileDown,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatBrazilianPhoneMask,
  formatCpfOrCnpjMask,
  validateCpfOrCnpj,
} from '../../lib/brDocuments';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import {
  buildFreightPayloadFromMovingBudget,
  buildMovingBudgetWritePayload,
  calculateMovingBudgetTotals,
  computeMovingBudgetDashboardMetrics,
  createDefaultMovingBudgetForm,
  filterMovingBudgets,
  formatMovingAddressFull,
  formatMovingLocationShort,
  type MovingBudgetFormInput,
} from '../../lib/movingBudgets';
import {
  buildMovingBudgetWhatsAppUrl,
  generateMovingBudgetPdf,
} from '../../lib/pdfAndWhatsApp';
import {
  MOVING_BUDGET_STATUS_LABELS,
  MOVING_PROPERTY_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  formatBRL,
  formatDateBR,
  type Client,
  type MovingBudget,
  type MovingBudgetStatus,
  type MovingPropertyType,
  type PaymentMethod,
  type Tenant,
} from '../../types/domain';
import { QuickCepField } from '../common/DocumentCepTools';

interface MovingBudgetsViewProps {
  tenant: Tenant;
  ownerUid: string;
  movingBudgets: MovingBudget[];
  clients: Client[];
  nextFreightNumber: number;
  canConvertToFreight: boolean;
  onConvertedToFreight: () => void;
}

const STATUS_STYLE: Record<MovingBudgetStatus, string> = {
  draft: 'bg-neutral-100 text-neutral-700 border-neutral-200',
  sent: 'bg-sky-50 text-sky-700 border-sky-200',
  awaiting_approval: 'bg-amber-50 text-amber-800 border-amber-200',
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected: 'bg-red-50 text-red-700 border-red-200',
  converted: 'bg-emerald-100 text-emerald-900 border-emerald-300',
};

export const MovingBudgetsView: React.FC<MovingBudgetsViewProps> = ({
  tenant,
  ownerUid,
  movingBudgets,
  clients,
  nextFreightNumber,
  canConvertToFreight,
  onConvertedToFreight,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<MovingBudgetStatus | 'all'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MovingBudget | null>(null);
  const [form, setForm] = useState<MovingBudgetFormInput>(() => createDefaultMovingBudgetForm(0));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [viewing, setViewing] = useState<MovingBudget | null>(null);
  const [deleting, setDeleting] = useState<MovingBudget | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const metrics = useMemo(
    () => computeMovingBudgetDashboardMetrics(movingBudgets),
    [movingBudgets]
  );

  const filtered = useMemo(
    () =>
      filterMovingBudgets(movingBudgets, {
        search,
        status: statusFilter,
        dateFrom,
        dateTo,
      }),
    [movingBudgets, search, statusFilter, dateFrom, dateTo]
  );

  const liveTotals = useMemo(
    () => calculateMovingBudgetTotals(form),
    [
      form.transportValue,
      form.helpersValue,
      form.packingValue,
      form.assemblyValue,
      form.stairsValue,
      form.tollsValue,
      form.otherCostsValue,
      form.discountValue,
    ]
  );

  const showSuccess = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => {
      setFeedback((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const updateField = <K extends keyof MovingBudgetFormInput>(
    key: K,
    value: MovingBudgetFormInput[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const openCreate = () => {
    setFormError(null);
    setEditing(null);
    setForm(createDefaultMovingBudgetForm(movingBudgets.length));
    setModalOpen(true);
  };

  const openEdit = (b: MovingBudget) => {
    setFormError(null);
    setEditing(b);
    setForm({
      code: b.code,
      clientId: b.clientId || '',
      clientName: b.clientName,
      clientPhone: formatBrazilianPhoneMask(b.clientPhone || ''),
      clientDocument: b.clientDocument ? formatCpfOrCnpjMask(b.clientDocument) : '',
      movingDate: b.movingDate || '',
      validUntil: b.validUntil || '',
      paymentMethod: b.paymentMethod || 'pix',
      status: b.status || 'draft',
      originCep: b.originCep || '',
      originAddress: b.originAddress || '',
      originCity: b.originCity || '',
      originState: b.originState || '',
      originPropertyType: b.originPropertyType || 'casa',
      originFloor: b.originFloor || '',
      originHasElevator: Boolean(b.originHasElevator),
      destinationCep: b.destinationCep || '',
      destinationAddress: b.destinationAddress || '',
      destinationCity: b.destinationCity || '',
      destinationState: b.destinationState || '',
      destinationPropertyType: b.destinationPropertyType || 'casa',
      destinationFloor: b.destinationFloor || '',
      destinationHasElevator: Boolean(b.destinationHasElevator),
      roomsCount: b.roomsCount ?? 0,
      boxesCount: b.boxesCount ?? 0,
      helpersCount: b.helpersCount ?? 0,
      needsDisassembly: Boolean(b.needsDisassembly),
      needsAssembly: Boolean(b.needsAssembly),
      needsPacking: Boolean(b.needsPacking),
      inventorySummary: b.inventorySummary || '',
      notes: b.notes || '',
      transportValue: b.transportValue ? String(b.transportValue) : '',
      helpersValue: b.helpersValue ? String(b.helpersValue) : '',
      packingValue: b.packingValue ? String(b.packingValue) : '',
      assemblyValue: b.assemblyValue ? String(b.assemblyValue) : '',
      stairsValue: b.stairsValue ? String(b.stairsValue) : '',
      tollsValue: b.tollsValue ? String(b.tollsValue) : '',
      otherCostsValue: b.otherCostsValue ? String(b.otherCostsValue) : '',
      discountValue: b.discountValue ? String(b.discountValue) : '',
    });
    setModalOpen(true);
  };

  const handleSelectClient = (clientId: string) => {
    const found = clients.find((c) => c.id === clientId);
    setForm((prev) => ({
      ...prev,
      clientId,
      clientName: found ? found.name : prev.clientName,
      clientPhone: found?.phone ? formatBrazilianPhoneMask(found.phone) : prev.clientPhone,
      clientDocument: found?.document
        ? formatCpfOrCnpjMask(found.document)
        : prev.clientDocument,
      originAddress: found?.address && !prev.originAddress ? found.address : prev.originAddress,
      originCity: found?.city && !prev.originCity ? found.city : prev.originCity,
      originState: found?.state && !prev.originState ? found.state : prev.originState,
    }));
  };

  const buildPreviewBudget = (): MovingBudget => {
    const payload = buildMovingBudgetWritePayload(form);
    return {
      id: editing?.id || 'preview',
      tenantId: tenant.id,
      ownerUid: ownerUid || tenant.ownerUid,
      ...payload,
    };
  };

  const handleDownloadFormPdf = () => {
    setFormError(null);
    try {
      const preview = buildPreviewBudget();
      generateMovingBudgetPdf(preview, tenant, { save: true });
      showSuccess(`PDF do orçamento ${preview.code} gerado com sucesso.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Preencha os campos obrigatórios para gerar o PDF.');
    }
  };

  const persistBudget = async (downloadPdfAfterSave: boolean) => {
    setFormError(null);

    if (form.clientDocument && form.clientDocument.trim()) {
      const docCheck = validateCpfOrCnpj(form.clientDocument);
      if (!docCheck.valid) {
        setFormError(docCheck.error || 'CPF/CNPJ inválido.');
        return;
      }
    }

    let payload: ReturnType<typeof buildMovingBudgetWritePayload>;
    try {
      payload = buildMovingBudgetWritePayload(form);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Verifique os campos obrigatórios.');
      return;
    }

    setSaving(true);
    const colPath = `tenants/${tenant.id}/movingBudgets`;

    try {
      let savedId = editing?.id || '';
      if (editing) {
        await updateDoc(doc(db, colPath, editing.id), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      } else {
        const createdRef = await addDoc(collection(db, colPath), {
          ...payload,
          tenantId: tenant.id,
          ownerUid: ownerUid || tenant.ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        savedId = createdRef.id;
      }

      if (downloadPdfAfterSave) {
        generateMovingBudgetPdf(
          {
            id: savedId,
            tenantId: tenant.id,
            ownerUid: ownerUid || tenant.ownerUid,
            ...payload,
          },
          tenant,
          { save: true }
        );
      }

      setModalOpen(false);
      showSuccess(
        downloadPdfAfterSave
          ? `Orçamento ${payload.code} salvo e PDF baixado com sucesso.`
          : editing
          ? `Orçamento ${payload.code} atualizado com sucesso.`
          : `Orçamento ${payload.code} salvo no sistema com sucesso.`
      );
    } catch (error) {
      setFormError('Não foi possível salvar o orçamento. Verifique sua conexão e permissões.');
      handleFirestoreError(
        error,
        editing ? OperationType.UPDATE : OperationType.CREATE,
        editing ? `${colPath}/${editing.id}` : colPath
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void persistBudget(false);
  };

  const handleConfirmDelete = async () => {
    if (!deleting) return;
    const target = deleting;
    setBusyActionId(target.id);
    const colPath = `tenants/${tenant.id}/movingBudgets`;
    try {
      await deleteDoc(doc(db, colPath, target.id));
      if (viewing?.id === target.id) setViewing(null);
      setDeleting(null);
      showSuccess(`Orçamento ${target.code} excluído.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${colPath}/${target.id}`);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleConvertToFreight = async (budget: MovingBudget) => {
    if (!canConvertToFreight || budget.status === 'converted') return;
    setBusyActionId(budget.id);
    try {
      const { freightCode, freightData } = buildFreightPayloadFromMovingBudget({
        budget,
        tenantId: tenant.id,
        ownerUid: ownerUid || tenant.ownerUid,
        nextFreightNumber,
      });

      const batch = writeBatch(db);
      const freightRef = doc(collection(db, `tenants/${tenant.id}/freights`));
      batch.set(freightRef, {
        ...freightData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, `tenants/${tenant.id}/movingBudgets`, budget.id), {
        status: 'converted',
        convertedFreightId: freightRef.id,
        convertedFreightCode: freightCode,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setViewing(null);
      showSuccess(`Orçamento ${budget.code} convertido no frete ${freightCode}.`);
      onConvertedToFreight();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `tenants/${tenant.id}/movingBudgets/${budget.id}`
      );
    } finally {
      setBusyActionId(null);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  const hasActiveFilters = Boolean(search || statusFilter !== 'all' || dateFrom || dateTo);

  return (
    <div className="space-y-5">
      {/* Feedback Banner */}
      {feedback && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {feedback}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-700 hover:text-emerald-950"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-neutral-500">Total de Orçamentos</div>
          <div className="mt-1.5 text-2xl font-mono font-bold text-neutral-950 tabular-nums">
            {metrics.totalCount}
          </div>
          <div className="mt-1 text-[11px] text-neutral-500 tabular-nums">
            {metrics.sentCount} enviados / aguardando
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-neutral-500">Aprovados</div>
          <div className="mt-1.5 text-2xl font-mono font-bold text-emerald-700 tabular-nums">
            {metrics.approvedCount}
          </div>
          <div className="mt-1 text-[11px] text-neutral-500 tabular-nums">
            {metrics.rejectedCount} recusados
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-[11px] font-medium text-neutral-500">Valor em Propostas</div>
          <div className="mt-1.5 text-xl font-mono font-bold text-neutral-950 tabular-nums truncate">
            {formatBRL(metrics.totalProposedValue)}
          </div>
          <div className="mt-1 text-[11px] text-neutral-500">Soma dos orçamentos</div>
        </div>

        <div className="bg-white border border-emerald-200 rounded-xl p-4 bg-emerald-50/40">
          <div className="text-[11px] font-medium text-emerald-800">Convertidos em Frete</div>
          <div className="mt-1.5 text-xl font-mono font-bold text-emerald-700 tabular-nums truncate">
            {formatBRL(metrics.totalConvertedValue)}
          </div>
          <div className="mt-1 text-[11px] text-emerald-700 tabular-nums">
            {metrics.convertedCount} mudança(s) convertida(s)
          </div>
        </div>
      </div>

      {/* Filters & Primary CTA */}
      <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por código, cliente, telefone ou cidade..."
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as MovingBudgetStatus | 'all')}
              className="px-3 py-2 text-xs font-medium bg-white border border-neutral-200 rounded-lg text-neutral-700"
            >
              <option value="all">Todos os status</option>
              {(Object.keys(MOVING_BUDGET_STATUS_LABELS) as MovingBudgetStatus[]).map((st) => (
                <option key={st} value={st}>
                  {MOVING_BUDGET_STATUS_LABELS[st]}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              title="Data inicial da mudança"
              className="px-2.5 py-2 text-xs font-mono bg-white border border-neutral-200 rounded-lg text-neutral-700"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="Data final da mudança"
              className="px-2.5 py-2 text-xs font-mono bg-white border border-neutral-200 rounded-lg text-neutral-700"
            />

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="px-3 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-100 rounded-lg"
              >
                Limpar
              </button>
            )}

            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Novo Orçamento de Mudança
            </button>
          </div>
        </div>
      </div>

      {/* Table / Empty State */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center">
          <Calculator className="w-8 h-8 text-neutral-300 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-neutral-900">
            {movingBudgets.length === 0
              ? 'Nenhum orçamento de mudança cadastrado'
              : 'Nenhum orçamento encontrado para os filtros aplicados'}
          </h3>
          <p className="text-xs text-neutral-500 mt-1 mb-4">
            Crie orçamentos completos de mudança com cálculo automático, salve no sistema e baixe em PDF profissional.
          </p>
          <button
            type="button"
            onClick={movingBudgets.length === 0 ? openCreate : clearFilters}
            className="px-4 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg"
          >
            {movingBudgets.length === 0 ? 'Criar Primeiro Orçamento de Mudança' : 'Limpar Filtros'}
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
                  <th className="py-2.5 px-4">Origem → Destino</th>
                  <th className="py-2.5 px-4">Data Prevista</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Valor Total</th>
                  <th className="py-2.5 px-4 text-right">PDF / Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {filtered.map((b) => (
                  <tr key={b.id} className="hover:bg-neutral-50/70">
                    <td className="py-3 px-4 font-mono font-bold text-neutral-950 whitespace-nowrap">
                      {b.code}
                      {b.convertedFreightCode && (
                        <div className="text-[10px] font-normal text-emerald-700">
                          Frete {b.convertedFreightCode}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-neutral-900">{b.clientName}</div>
                      {b.clientPhone && (
                        <div className="text-[11px] font-mono text-neutral-500">{b.clientPhone}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-neutral-700">
                      <div className="whitespace-nowrap">
                        {formatMovingLocationShort(b.originCity, b.originState, b.originAddress)} →{' '}
                        {formatMovingLocationShort(
                          b.destinationCity,
                          b.destinationState,
                          b.destinationAddress
                        )}
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        {b.roomsCount} qto(s) · {b.boxesCount} cx · {b.helpersCount} ajud.
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-neutral-600 whitespace-nowrap">
                      {formatDateBR(b.movingDate)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded border ${STATUS_STYLE[b.status]}`}
                      >
                        {MOVING_BUDGET_STATUS_LABELS[b.status]}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-neutral-950 whitespace-nowrap">
                      {formatBRL(b.totalValue)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setViewing(b)}
                          title="Visualizar detalhes"
                          className="p-1.5 text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => generateMovingBudgetPdf(b, tenant, { save: true })}
                          title="Baixar PDF"
                          className="p-1.5 text-neutral-700 hover:text-emerald-700 hover:bg-emerald-50 rounded-md"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                        </button>
                        <a
                          href={buildMovingBudgetWhatsAppUrl(b, tenant)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Enviar no WhatsApp"
                          className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-md"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </a>
                        {canConvertToFreight && b.status !== 'converted' && (
                          <button
                            type="button"
                            disabled={busyActionId === b.id}
                            onClick={() => void handleConvertToFreight(b)}
                            title="Converter em Frete"
                            className="p-1.5 text-neutral-700 hover:text-emerald-700 hover:bg-emerald-50 rounded-md disabled:opacity-50"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(b)}
                          title="Editar"
                          className="p-1.5 text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(b)}
                          title="Excluir"
                          className="p-1.5 text-neutral-500 hover:text-red-600 hover:bg-red-50 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-4xl max-h-[92vh] overflow-y-auto">
            <div className="sticky top-0 z-10 bg-white flex items-center justify-between px-6 py-4 border-b border-neutral-200">
              <div>
                <h3 className="text-base font-bold text-neutral-950">
                  {editing ? `Editar Orçamento ${editing.code}` : 'Novo Orçamento de Mudança'}
                </h3>
                <p className="text-xs text-neutral-500">
                  Preencha os dados da mudança para salvar no sistema e gerar o PDF profissional.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-neutral-400 hover:text-neutral-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-6">
              {formError && (
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {formError}
                </div>
              )}

              {/* Section 1: Client & General */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  1. Cliente e Condições
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Código *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.code}
                      onChange={(e) => updateField('code', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Cliente Cadastrado (opcional)
                    </label>
                    <select
                      value={form.clientId || ''}
                      onChange={(e) => handleSelectClient(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                    >
                      <option value="">Preencher dados do cliente manualmente</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Nome do Cliente *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.clientName}
                      onChange={(e) => updateField('clientName', e.target.value)}
                      placeholder="Ex.: Maria Oliveira"
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Telefone / WhatsApp
                    </label>
                    <input
                      type="tel"
                      inputMode="tel"
                      maxLength={15}
                      value={form.clientPhone}
                      onChange={(e) =>
                        updateField('clientPhone', formatBrazilianPhoneMask(e.target.value))
                      }
                      placeholder="(11) 99999-9999"
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      CPF / CNPJ (opcional)
                    </label>
                    <input
                      type="text"
                      maxLength={18}
                      value={form.clientDocument || ''}
                      onChange={(e) =>
                        updateField('clientDocument', formatCpfOrCnpjMask(e.target.value))
                      }
                      placeholder="000.000.000-00"
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Data da Mudança *
                    </label>
                    <input
                      type="date"
                      required
                      value={form.movingDate}
                      onChange={(e) => updateField('movingDate', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Validade da Proposta *
                    </label>
                    <input
                      type="date"
                      required
                      value={form.validUntil}
                      onChange={(e) => updateField('validUntil', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Pagamento
                    </label>
                    <select
                      value={form.paymentMethod}
                      onChange={(e) => updateField('paymentMethod', e.target.value as PaymentMethod)}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                    >
                      <option value="pix">Pix</option>
                      <option value="dinheiro">Dinheiro</option>
                      <option value="cartao">Cartão</option>
                      <option value="transferencia">Transferência</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Status</label>
                    <select
                      value={form.status}
                      onChange={(e) => updateField('status', e.target.value as MovingBudgetStatus)}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                    >
                      {(Object.keys(MOVING_BUDGET_STATUS_LABELS) as MovingBudgetStatus[]).map(
                        (st) => (
                          <option key={st} value={st}>
                            {MOVING_BUDGET_STATUS_LABELS[st]}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                </div>
              </div>

              {/* Section 2: Origin & Destination */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Origin */}
                <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-700">
                    2A. Endereço de Origem
                  </h4>
                  <QuickCepField
                    label="CEP de Origem"
                    value={form.originCep}
                    onChangeValue={(val) => updateField('originCep', val)}
                    onAddressFound={(cep) => {
                      const addr = [cep.street, cep.neighborhood].filter(Boolean).join(', ');
                      setForm((prev) => ({
                        ...prev,
                        originCep: cep.cep,
                        originAddress: addr || prev.originAddress,
                        originCity: cep.city || prev.originCity,
                        originState: cep.state || prev.originState,
                      }));
                    }}
                  />
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Rua, Número e Bairro
                    </label>
                    <input
                      type="text"
                      value={form.originAddress}
                      onChange={(e) => updateField('originAddress', e.target.value)}
                      placeholder="Av. Paulista, 1000 - Bela Vista"
                      className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Cidade *
                      </label>
                      <input
                        type="text"
                        required
                        value={form.originCity}
                        onChange={(e) => updateField('originCity', e.target.value)}
                        placeholder="São Paulo"
                        className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">UF</label>
                      <input
                        type="text"
                        maxLength={2}
                        value={form.originState}
                        onChange={(e) => updateField('originState', e.target.value.toUpperCase())}
                        placeholder="SP"
                        className="w-full px-3 py-2 text-sm font-mono uppercase bg-white border border-neutral-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Tipo de Imóvel
                      </label>
                      <select
                        value={form.originPropertyType}
                        onChange={(e) =>
                          updateField('originPropertyType', e.target.value as MovingPropertyType)
                        }
                        className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                      >
                        <option value="casa">Casa</option>
                        <option value="apartamento">Apartamento</option>
                        <option value="comercial">Comercial</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Andar
                      </label>
                      <input
                        type="text"
                        value={form.originFloor}
                        onChange={(e) => updateField('originFloor', e.target.value)}
                        placeholder="Térreo / 4º"
                        className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.originHasElevator}
                      onChange={(e) => updateField('originHasElevator', e.target.checked)}
                      className="rounded border-neutral-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    Possui elevador na origem
                  </label>
                </div>

                {/* Destination */}
                <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-700">
                    2B. Endereço de Destino
                  </h4>
                  <QuickCepField
                    label="CEP de Destino"
                    value={form.destinationCep}
                    onChangeValue={(val) => updateField('destinationCep', val)}
                    onAddressFound={(cep) => {
                      const addr = [cep.street, cep.neighborhood].filter(Boolean).join(', ');
                      setForm((prev) => ({
                        ...prev,
                        destinationCep: cep.cep,
                        destinationAddress: addr || prev.destinationAddress,
                        destinationCity: cep.city || prev.destinationCity,
                        destinationState: cep.state || prev.destinationState,
                      }));
                    }}
                  />
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Rua, Número e Bairro
                    </label>
                    <input
                      type="text"
                      value={form.destinationAddress}
                      onChange={(e) => updateField('destinationAddress', e.target.value)}
                      placeholder="Rua das Flores, 250 - Centro"
                      className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Cidade *
                      </label>
                      <input
                        type="text"
                        required
                        value={form.destinationCity}
                        onChange={(e) => updateField('destinationCity', e.target.value)}
                        placeholder="Campinas"
                        className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">UF</label>
                      <input
                        type="text"
                        maxLength={2}
                        value={form.destinationState}
                        onChange={(e) =>
                          updateField('destinationState', e.target.value.toUpperCase())
                        }
                        placeholder="SP"
                        className="w-full px-3 py-2 text-sm font-mono uppercase bg-white border border-neutral-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Tipo de Imóvel
                      </label>
                      <select
                        value={form.destinationPropertyType}
                        onChange={(e) =>
                          updateField(
                            'destinationPropertyType',
                            e.target.value as MovingPropertyType
                          )
                        }
                        className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                      >
                        <option value="casa">Casa</option>
                        <option value="apartamento">Apartamento</option>
                        <option value="comercial">Comercial</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Andar
                      </label>
                      <input
                        type="text"
                        value={form.destinationFloor}
                        onChange={(e) => updateField('destinationFloor', e.target.value)}
                        placeholder="Térreo / 8º"
                        className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.destinationHasElevator}
                      onChange={(e) => updateField('destinationHasElevator', e.target.checked)}
                      className="rounded border-neutral-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    Possui elevador no destino
                  </label>
                </div>
              </div>

              {/* Section 3: Services & Inventory */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  3. Serviços e Inventário
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Quartos / Ambientes
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={form.roomsCount}
                      onChange={(e) => updateField('roomsCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Caixas Estimadas
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={form.boxesCount}
                      onChange={(e) => updateField('boxesCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Qtd. de Ajudantes
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={form.helpersCount}
                      onChange={(e) => updateField('helpersCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-5 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.needsDisassembly}
                      onChange={(e) => updateField('needsDisassembly', e.target.checked)}
                      className="rounded border-neutral-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    Incluir Desmontagem de Móveis
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.needsAssembly}
                      onChange={(e) => updateField('needsAssembly', e.target.checked)}
                      className="rounded border-neutral-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    Incluir Montagem de Móveis
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.needsPacking}
                      onChange={(e) => updateField('needsPacking', e.target.checked)}
                      className="rounded border-neutral-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    Incluir Embalagem Completa
                  </label>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Lista de Móveis e Eletrodomésticos
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1500}
                    value={form.inventorySummary}
                    onChange={(e) => updateField('inventorySummary', e.target.value)}
                    placeholder="Ex.: 1 sofá 3 lugares, 2 camas casal, 2 guarda-roupas, 1 geladeira, 1 máquina de lavar, 1 mesa com 6 cadeiras..."
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Section 4: Pricing */}
              <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-700">
                  4. Composição de Valores (R$)
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Transporte
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.transportValue}
                      onChange={(e) => updateField('transportValue', e.target.value)}
                      placeholder="0,00"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Ajudantes
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.helpersValue}
                      onChange={(e) => updateField('helpersValue', e.target.value)}
                      placeholder="0,00"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Embalagem
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.packingValue}
                      onChange={(e) => updateField('packingValue', e.target.value)}
                      placeholder="0,00"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Montagem / Desm.
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.assemblyValue}
                      onChange={(e) => updateField('assemblyValue', e.target.value)}
                      placeholder="0,00"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Taxa de Escadas
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.stairsValue}
                      onChange={(e) => updateField('stairsValue', e.target.value)}
                      placeholder="0,00"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Pedágios
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.tollsValue}
                      onChange={(e) => updateField('tollsValue', e.target.value)}
                      placeholder="0,00"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Outros Custos
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.otherCostsValue}
                      onChange={(e) => updateField('otherCostsValue', e.target.value)}
                      placeholder="0,00"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-red-700 mb-1">
                      Desconto (-)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.discountValue}
                      onChange={(e) => updateField('discountValue', e.target.value)}
                      placeholder="0,00"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-red-200 rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-lg bg-neutral-950 text-white">
                  <div className="text-xs text-neutral-300 tabular-nums">
                    Subtotal: <strong className="text-white">{formatBRL(liveTotals.subtotal)}</strong> ·
                    Desconto:{' '}
                    <strong className="text-red-300">- {formatBRL(liveTotals.discountValue)}</strong>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-xs uppercase tracking-wider text-neutral-400">
                      Valor Total:
                    </span>
                    <span className="text-xl font-mono font-bold text-emerald-400 tabular-nums">
                      {formatBRL(liveTotals.totalValue)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Section 5: Notes */}
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Observações e Condições Comerciais
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={form.notes}
                  onChange={(e) => updateField('notes', e.target.value)}
                  placeholder="Condições de agendamento, horários de condomínio, sinal de reserva..."
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>

              {/* Form Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={handleDownloadFormPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-neutral-700 bg-neutral-100 hover:bg-neutral-200 rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Gerar PDF (Prévia)
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-100 rounded-lg"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void persistBudget(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-neutral-950 hover:bg-neutral-800 text-white rounded-lg disabled:opacity-60"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    {saving ? 'Salvando...' : 'Salvar e Baixar PDF'}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60"
                  >
                    {saving ? 'Salvando...' : 'Salvar Orçamento'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Details / Preview Modal */}
      {viewing && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-3xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-neutral-950">
                    Orçamento {viewing.code}
                  </h3>
                  <span
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${STATUS_STYLE[viewing.status]}`}
                  >
                    {MOVING_BUDGET_STATUS_LABELS[viewing.status]}
                  </span>
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {viewing.clientName} · Data prevista: {formatDateBR(viewing.movingDate)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewing(null)}
                className="p-1.5 text-neutral-400 hover:text-neutral-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1">
                  <div className="font-bold text-neutral-900">Origem</div>
                  <div className="text-neutral-700 whitespace-pre-line">
                    {formatMovingAddressFull({
                      address: viewing.originAddress,
                      city: viewing.originCity,
                      state: viewing.originState,
                      cep: viewing.originCep,
                      propertyType: viewing.originPropertyType,
                      floor: viewing.originFloor,
                      hasElevator: viewing.originHasElevator,
                    })}
                  </div>
                </div>
                <div className="p-3.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1">
                  <div className="font-bold text-neutral-900">Destino</div>
                  <div className="text-neutral-700 whitespace-pre-line">
                    {formatMovingAddressFull({
                      address: viewing.destinationAddress,
                      city: viewing.destinationCity,
                      state: viewing.destinationState,
                      cep: viewing.destinationCep,
                      propertyType: viewing.destinationPropertyType,
                      floor: viewing.destinationFloor,
                      hasElevator: viewing.destinationHasElevator,
                    })}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-lg border border-neutral-200">
                <div>
                  <span className="text-neutral-500 block">Telefone</span>
                  <span className="font-mono font-semibold text-neutral-900">
                    {viewing.clientPhone || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-neutral-500 block">CPF / CNPJ</span>
                  <span className="font-mono font-semibold text-neutral-900">
                    {viewing.clientDocument || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-neutral-500 block">Pagamento</span>
                  <span className="font-semibold text-neutral-900">
                    {PAYMENT_METHOD_LABELS[viewing.paymentMethod]}
                  </span>
                </div>
                <div>
                  <span className="text-neutral-500 block">Validade</span>
                  <span className="font-mono font-semibold text-neutral-900">
                    {formatDateBR(viewing.validUntil)}
                  </span>
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-neutral-200 space-y-2">
                <div className="font-bold text-neutral-900">Serviços e Inventário</div>
                <div className="flex flex-wrap gap-3 text-neutral-700">
                  <span>Quartos: <strong>{viewing.roomsCount}</strong></span>
                  <span>Caixas: <strong>{viewing.boxesCount}</strong></span>
                  <span>Ajudantes: <strong>{viewing.helpersCount}</strong></span>
                  <span>Desmontagem: <strong>{viewing.needsDisassembly ? 'Sim' : 'Não'}</strong></span>
                  <span>Montagem: <strong>{viewing.needsAssembly ? 'Sim' : 'Não'}</strong></span>
                  <span>Embalagem: <strong>{viewing.needsPacking ? 'Sim' : 'Não'}</strong></span>
                </div>
                {viewing.inventorySummary && (
                  <p className="text-neutral-600 pt-1">{viewing.inventorySummary}</p>
                )}
              </div>

              <div className="p-4 rounded-lg bg-neutral-50 border border-neutral-200 space-y-2">
                <div className="font-bold text-neutral-900">Composição de Valores</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                  <div>Transporte: {formatBRL(viewing.transportValue)}</div>
                  <div>Ajudantes: {formatBRL(viewing.helpersValue)}</div>
                  <div>Embalagem: {formatBRL(viewing.packingValue)}</div>
                  <div>Mont./Desm.: {formatBRL(viewing.assemblyValue)}</div>
                  <div>Escadas: {formatBRL(viewing.stairsValue)}</div>
                  <div>Pedágios: {formatBRL(viewing.tollsValue)}</div>
                  <div>Outros: {formatBRL(viewing.otherCostsValue)}</div>
                  <div className="text-red-600">Desconto: -{formatBRL(viewing.discountValue)}</div>
                </div>
                <div className="pt-2 border-t border-neutral-200 flex items-center justify-between">
                  <span className="font-bold text-neutral-700">VALOR TOTAL</span>
                  <span className="text-lg font-mono font-bold text-emerald-700 tabular-nums">
                    {formatBRL(viewing.totalValue)}
                  </span>
                </div>
              </div>

              {viewing.notes && (
                <div className="p-3.5 rounded-lg border border-neutral-200">
                  <div className="font-bold text-neutral-900 mb-1">Observações</div>
                  <p className="text-neutral-600 whitespace-pre-line">{viewing.notes}</p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-neutral-200">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => generateMovingBudgetPdf(viewing, tenant, { save: true })}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    Baixar PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 font-semibold rounded-lg"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Imprimir
                  </button>
                  <a
                    href={buildMovingBudgetWhatsAppUrl(viewing, tenant)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold rounded-lg border border-emerald-200"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    WhatsApp
                  </a>
                </div>

                <div className="flex items-center gap-2">
                  {canConvertToFreight && viewing.status !== 'converted' && (
                    <button
                      type="button"
                      disabled={busyActionId === viewing.id}
                      onClick={() => void handleConvertToFreight(viewing)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-neutral-950 hover:bg-neutral-800 text-white font-semibold rounded-lg disabled:opacity-60"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      Converter em Frete
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewing;
                      setViewing(null);
                      openEdit(target);
                    }}
                    className="px-3.5 py-2 border border-neutral-300 hover:bg-neutral-100 text-neutral-800 font-semibold rounded-lg"
                  >
                    Editar
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleting && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-950">Excluir Orçamento de Mudança</h3>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Tem certeza que deseja excluir permanentemente o orçamento{' '}
              <strong>{deleting.code}</strong> de <strong>{deleting.clientName}</strong>? Esta ação
              não pode ser desfeita.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleting(null)}
                className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-100 rounded-lg"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busyActionId === deleting.id}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60"
              >
                {busyActionId === deleting.id ? 'Excluindo...' : 'Excluir Orçamento'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
