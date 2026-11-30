import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calculator,
  CheckCircle2,
  Eye,
  FileDown,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { validateCpfOrCnpj, type CnpjLookupResult } from '../../lib/brDocuments';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import { formatCepMask, lookupAddressByCep, normalizeCepDigits } from '../../lib/cep';
import { CnpjInfoCard, CpfLookupConsentBox, DocumentLookupField } from '../common/DocumentCepTools';
import {
  evaluateTenantSubscription,
  hasCompanyModuleAccess,
  hasServerSubscriptionTimestamps,
} from '../../lib/rbac';
import {
  buildFreightPayloadFromMovingQuote,
  buildMovingQuoteWritePayload,
  calculateMovingQuoteSubtotal,
  calculateMovingQuoteTotal,
  createEmptyMovingAddress,
  createEmptyMovingDetails,
  createEmptyMovingPricing,
  diagnoseMovingQuoteAccess,
  filterMovingQuotes,
  formatMovingAddressFull,
  formatMovingAddressShort,
  formatMovingQuoteFirestoreError,
  parseBrazilianNumberInput,
  sanitizeMovingAddress,
  sanitizeMovingDetails,
  sanitizeMovingPricing,
  type MovingQuoteErrorContext,
} from '../../lib/movingQuotes';
import {
  buildMovingQuoteWhatsAppUrl,
  generateMovingQuotePdf,
} from '../../lib/pdfAndWhatsApp';
import {
  MOVING_PROPERTY_TYPE_LABELS,
  MOVING_QUOTE_STATUS_LABELS,
  formatBRL,
  formatDateBR,
  todayISO,
  type Client,
  type MovingAddress,
  type MovingDetails,
  type MovingPricing,
  type MovingPropertyType,
  type MovingQuote,
  type MovingQuoteStatus,
  type Tenant,
  type TenantMember,
} from '../../types/domain';

interface MovingQuotesViewProps {
  tenant: Tenant;
  ownerUid: string;
  movingQuotes: MovingQuote[];
  clients: Client[];
  nextFreightNumber: number;
  canConvertToFreight: boolean;
  canCreateClient: boolean;
  onConvertedToFreight: () => void;
}

const BRAZILIAN_STATES = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

function getStatusColorClass(status: MovingQuoteStatus): string {
  switch (status) {
    case 'approved':
    case 'converted':
      return 'text-emerald-700';
    case 'rejected':
      return 'text-red-600';
    case 'awaiting_approval':
    case 'sent':
      return 'text-amber-700';
    default:
      return 'text-neutral-600';
  }
}

interface AddressFormSectionProps {
  title: string;
  address: MovingAddress;
  onChange: React.Dispatch<React.SetStateAction<MovingAddress>>;
  idPrefix: string;
}

const AddressFormSection: React.FC<AddressFormSectionProps> = ({
  title,
  address,
  onChange,
  idPrefix,
}) => {
  const [cepLoading, setCepLoading] = useState(false);
  const [cepFeedback, setCepFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const lastFetchedCepRef = useRef<string>('');
  const abortControllerRef = useRef<AbortController | null>(null);

  const updateField = <K extends keyof MovingAddress>(key: K, value: MovingAddress[K]) => {
    onChange((prev) => ({ ...prev, [key]: value }));
  };

  const runCepLookup = async (rawCep: string) => {
    const digits = normalizeCepDigits(rawCep);
    if (digits.length !== 8) {
      setCepFeedback({ type: 'error', text: 'Informe 8 dígitos para buscar o CEP.' });
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setCepLoading(true);
    setCepFeedback(null);
    lastFetchedCepRef.current = digits;

    try {
      const data = await lookupAddressByCep(digits, controller.signal);
      onChange((prev) => ({
        ...prev,
        cep: data.cep || formatCepMask(digits),
        street: data.street || prev.street,
        complement: prev.complement || data.complement || '',
        neighborhood: data.neighborhood || prev.neighborhood,
        city: data.city || prev.city,
        state: data.state || prev.state,
      }));
      setCepFeedback({
        type: 'success',
        text: `CEP encontrado: ${data.city}/${data.state}.`,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setCepFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'CEP não encontrado.',
      });
    } finally {
      setCepLoading(false);
    }
  };

  const handleCepChange = (rawValue: string) => {
    const masked = formatCepMask(rawValue);
    const digits = normalizeCepDigits(rawValue);
    updateField('cep', masked);
    if (digits.length < 8) {
      setCepFeedback(null);
      lastFetchedCepRef.current = '';
      return;
    }
    if (digits.length === 8 && digits !== lastFetchedCepRef.current) {
      void runCepLookup(digits);
    }
  };

  return (
    <fieldset className="border border-neutral-200 rounded-xl p-4 sm:p-5 space-y-3.5 bg-neutral-50/50">
      <legend className="px-2 text-xs font-bold text-neutral-950">{title}</legend>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-4">
          <label htmlFor={`${idPrefix}-cep`} className="block text-xs font-medium text-neutral-700 mb-1">
            CEP (busca automática)
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id={`${idPrefix}-cep`}
              type="text"
              inputMode="numeric"
              maxLength={9}
              value={address.cep}
              onChange={(e) => handleCepChange(e.target.value)}
              placeholder="00000-000"
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <button
              type="button"
              disabled={cepLoading}
              onClick={() => void runCepLookup(address.cep)}
              title="Buscar endereço pelo CEP"
              className="inline-flex items-center justify-center gap-1 px-2.5 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 shrink-0"
            >
              {cepLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
              ) : (
                <Search className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>{cepLoading ? '...' : 'Buscar'}</span>
            </button>
          </div>
          {cepFeedback && (
            <p
              className={`mt-1 text-[11px] font-medium ${
                cepFeedback.type === 'success' ? 'text-emerald-700' : 'text-red-600'
              }`}
            >
              {cepFeedback.text}
            </p>
          )}
        </div>
        <div className="sm:col-span-6">
          <label htmlFor={`${idPrefix}-street`} className="block text-xs font-medium text-neutral-700 mb-1">
            Rua / Avenida
          </label>
          <input
            id={`${idPrefix}-street`}
            type="text"
            value={address.street}
            onChange={(e) => updateField('street', e.target.value)}
            placeholder="Av. Paulista"
            className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${idPrefix}-number`} className="block text-xs font-medium text-neutral-700 mb-1">
            Número
          </label>
          <input
            id={`${idPrefix}-number`}
            type="text"
            value={address.number}
            onChange={(e) => updateField('number', e.target.value)}
            placeholder="1000"
            className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-4">
          <label htmlFor={`${idPrefix}-complement`} className="block text-xs font-medium text-neutral-700 mb-1">
            Complemento
          </label>
          <input
            id={`${idPrefix}-complement`}
            type="text"
            value={address.complement}
            onChange={(e) => updateField('complement', e.target.value)}
            placeholder="Apto 42 / Bloco B"
            className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <div className="sm:col-span-3">
          <label htmlFor={`${idPrefix}-neighborhood`} className="block text-xs font-medium text-neutral-700 mb-1">
            Bairro
          </label>
          <input
            id={`${idPrefix}-neighborhood`}
            type="text"
            value={address.neighborhood}
            onChange={(e) => updateField('neighborhood', e.target.value)}
            placeholder="Bela Vista"
            className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <div className="sm:col-span-3">
          <label htmlFor={`${idPrefix}-city`} className="block text-xs font-medium text-neutral-700 mb-1">
            Cidade *
          </label>
          <input
            id={`${idPrefix}-city`}
            type="text"
            value={address.city}
            onChange={(e) => updateField('city', e.target.value)}
            placeholder="São Paulo"
            className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${idPrefix}-state`} className="block text-xs font-medium text-neutral-700 mb-1">
            Estado
          </label>
          <select
            id={`${idPrefix}-state`}
            value={address.state}
            onChange={(e) => updateField('state', e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            <option value="">UF</option>
            {BRAZILIAN_STATES.map((uf) => (
              <option key={uf} value={uf}>
                {uf}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-propertyType`} className="block text-xs font-medium text-neutral-700 mb-1">
            Tipo de Imóvel
          </label>
          <select
            id={`${idPrefix}-propertyType`}
            value={address.propertyType}
            onChange={(e) => updateField('propertyType', e.target.value as MovingPropertyType)}
            className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            <option value="casa">Casa</option>
            <option value="apartamento">Apartamento</option>
            <option value="comercial">Comercial</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${idPrefix}-floor`} className="block text-xs font-medium text-neutral-700 mb-1">
            Andar
          </label>
          <input
            id={`${idPrefix}-floor`}
            type="text"
            value={address.floor}
            onChange={(e) => updateField('floor', e.target.value)}
            placeholder="Térreo, 3º..."
            className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <div>
          <span className="block text-xs font-medium text-neutral-700 mb-1">Possui elevador?</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => updateField('hasElevator', true)}
              className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                address.hasElevator
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Sim
            </button>
            <button
              type="button"
              onClick={() => updateField('hasElevator', false)}
              className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                !address.hasElevator
                  ? 'bg-neutral-950 text-white border-neutral-950'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Não
            </button>
          </div>
        </div>
      </div>
    </fieldset>
  );
};

type PricingInputKey = keyof Omit<MovingPricing, 'totalValue'>;

function createEmptyPricingInputs(): Record<PricingInputKey, string> {
  return {
    transport: '',
    helpers: '',
    packing: '',
    assemblyDisassembly: '',
    stairsFee: '',
    tolls: '',
    otherCosts: '',
    discount: '',
  };
}

function pricingToInputs(p: MovingPricing): Record<PricingInputKey, string> {
  const fmt = (n: number) => (n > 0 ? String(n).replace('.', ',') : '');
  return {
    transport: fmt(p.transport),
    helpers: fmt(p.helpers),
    packing: fmt(p.packing),
    assemblyDisassembly: fmt(p.assemblyDisassembly),
    stairsFee: fmt(p.stairsFee),
    tolls: fmt(p.tolls),
    otherCosts: fmt(p.otherCosts),
    discount: fmt(p.discount),
  };
}

export const MovingQuotesView: React.FC<MovingQuotesViewProps> = ({
  tenant,
  ownerUid,
  movingQuotes,
  clients,
  nextFreightNumber,
  canConvertToFreight,
  canCreateClient,
  onConvertedToFreight,
}) => {
  const { firebaseUser, userProfile, effectiveRole, tenantMember, getIdToken } = useAuth();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MovingQuote | null>(null);
  const [detailQuote, setDetailQuote] = useState<MovingQuote | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MovingQuote | null>(null);
  const [printingQuote, setPrintingQuote] = useState<MovingQuote | null>(null);

  const [saving, setSaving] = useState(false);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const formErrorRef = useRef<HTMLDivElement | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Form states
  const [code, setCode] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientCpf, setClientCpf] = useState('');
  const [clientCnpjInfo, setClientCnpjInfo] = useState<CnpjLookupResult | null>(null);
  const [movingDate, setMovingDate] = useState(todayISO());
  const [status, setStatus] = useState<MovingQuoteStatus>('draft');
  const [originAddress, setOriginAddress] = useState<MovingAddress>(createEmptyMovingAddress());
  const [destinationAddress, setDestinationAddress] = useState<MovingAddress>(createEmptyMovingAddress());
  const [details, setDetails] = useState<MovingDetails>(createEmptyMovingDetails());
  const [pricing, setPricing] = useState<MovingPricing>(createEmptyMovingPricing());
  const [pricingInputs, setPricingInputs] = useState<Record<PricingInputKey, string>>(
    createEmptyPricingInputs()
  );

  const filteredQuotes = useMemo(
    () =>
      filterMovingQuotes(movingQuotes, {
        search,
        status: statusFilter,
        dateFrom,
        dateTo,
      }),
    [movingQuotes, search, statusFilter, dateFrom, dateTo]
  );

  const subtotalPreview = useMemo(() => calculateMovingQuoteSubtotal(pricing), [pricing]);
  const totalPreview = useMemo(() => calculateMovingQuoteTotal(pricing), [pricing]);

  const showFormError = (message: string) => {
    setFormError(message);
    window.requestAnimationFrame(() => {
      formErrorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const openCreate = () => {
    setFormError(null);
    setEditing(null);
    setCode(`MUD-${new Date().getFullYear()}-${String(movingQuotes.length + 1).padStart(3, '0')}`);
    setClientName('');
    setClientPhone('');
    setClientCpf('');
    setClientCnpjInfo(null);
    setMovingDate(todayISO());
    setStatus('draft');
    setOriginAddress(createEmptyMovingAddress());
    setDestinationAddress(createEmptyMovingAddress());
    setDetails(createEmptyMovingDetails());
    setPricing(createEmptyMovingPricing());
    setPricingInputs(createEmptyPricingInputs());
    setModalOpen(true);
  };

  const openEdit = (q: MovingQuote) => {
    setFormError(null);
    setEditing(q);
    setCode(q.code || '');
    setClientName(q.clientName || '');
    setClientPhone(q.clientPhone || '');
    setClientCpf(q.clientCpf || '');
    setClientCnpjInfo(null);
    setMovingDate(q.movingDate || todayISO());
    setStatus(q.status || 'draft');
    setOriginAddress({ ...createEmptyMovingAddress(), ...q.originAddress });
    setDestinationAddress({ ...createEmptyMovingAddress(), ...q.destinationAddress });
    setDetails({ ...createEmptyMovingDetails(), ...q.details });
    const sanitizedPricing = sanitizeMovingPricing({ ...createEmptyMovingPricing(), ...q.pricing });
    setPricing(sanitizedPricing);
    setPricingInputs(pricingToInputs(sanitizedPricing));
    setModalOpen(true);
  };

  const updatePricingField = (key: PricingInputKey, rawValue: string) => {
    const cleanedDisplay = rawValue.replace(/[^0-9.,]/g, '');
    setPricingInputs((prev) => ({ ...prev, [key]: cleanedDisplay }));
    const parsed = parseBrazilianNumberInput(cleanedDisplay);
    setPricing((prev) => {
      const nextBase = { ...prev, [key]: parsed };
      return sanitizeMovingPricing(nextBase);
    });
  };

  const updateDetailNumber = (
    key:
      | 'roomsCount'
      | 'boxesCount'
      | 'sofasCount'
      | 'bedsCount'
      | 'wardrobesCount'
      | 'fridgesCount'
      | 'washingMachinesCount'
      | 'tablesChairsCount'
      | 'helpersCount',
    rawValue: string
  ) => {
    const parsed = Math.max(0, Math.floor(Number(rawValue) || 0));
    setDetails((prev) => ({ ...prev, [key]: parsed }));
  };

  const resolvedOwnerUid = (ownerUid || tenant.ownerUid || firebaseUser?.uid || '').trim();

  const buildErrorContextFromState = (
    targetTenant: Tenant,
    targetMember: TenantMember | null | undefined,
    liveEmailVerified: boolean,
    nowMs: number = Date.now()
  ): MovingQuoteErrorContext => {
    const subEval = evaluateTenantSubscription(targetTenant, nowMs);
    const effectiveUserTenantId =
      userProfile?.tenantId ||
      (targetTenant.ownerUid && firebaseUser?.uid && targetTenant.ownerUid === firebaseUser.uid
        ? targetTenant.id
        : targetMember?.tenantId || '');
    const hasQuotesAccess = hasCompanyModuleAccess({
      role: effectiveRole,
      member: targetMember,
      userTenantId: effectiveUserTenantId,
      targetTenantId: targetTenant.id,
      module: 'quotes',
      currentUid: firebaseUser?.uid,
      tenantOwnerUid: targetTenant.ownerUid,
    });
    return {
      isAuthenticated: Boolean(firebaseUser),
      emailVerified: liveEmailVerified,
      subscriptionBlocked: effectiveRole === 'SUPER_ADMIN' ? false : subEval.isBlocked,
      subscriptionReason: subEval.reason,
      hasModuleAccess: hasQuotesAccess,
      isTenantOwner: Boolean(firebaseUser?.uid && targetTenant.ownerUid === firebaseUser.uid),
      hasServerTimestamps:
        effectiveRole === 'SUPER_ADMIN' ? true : hasServerSubscriptionTimestamps(targetTenant),
    };
  };

  const resolveLiveErrorContext = async (): Promise<MovingQuoteErrorContext> => {
    const fallbackCtx = buildErrorContextFromState(
      tenant,
      tenantMember,
      Boolean(firebaseUser?.emailVerified)
    );
    if (!firebaseUser || !tenant.id) return fallbackCtx;

    let liveEmailVerified = Boolean(firebaseUser.emailVerified);
    try {
      const tokenRes = await firebaseUser.getIdTokenResult(true);
      liveEmailVerified = tokenRes.claims.email_verified === true;
    } catch {
      // Keep current emailVerified state if token refresh fails offline
    }

    let serverNowMs = Date.now();
    try {
      const token = await firebaseUser.getIdToken();
      const ctxRes = await fetch('/api/auth/session-context', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (ctxRes.ok) {
        const ctxJson = (await ctxRes.json()) as { serverTimeMs?: number };
        if (typeof ctxJson.serverTimeMs === 'number' && Number.isFinite(ctxJson.serverTimeMs)) {
          serverNowMs = ctxJson.serverTimeMs;
        }
      }
    } catch {
      // Fallback to local clock if backend route is unreachable
    }

    let liveTenant: Tenant = tenant;
    try {
      const tenantSnap = await getDocFromServer(doc(db, 'tenants', tenant.id));
      if (tenantSnap.exists()) {
        liveTenant = tenantSnap.data() as Tenant;
      }
    } catch {
      // Keep cached tenant if server read fails
    }

    let liveMember: TenantMember | null | undefined = tenantMember;
    try {
      const memberSnap = await getDocFromServer(
        doc(db, 'tenants', tenant.id, 'members', firebaseUser.uid)
      );
      liveMember = memberSnap.exists() ? (memberSnap.data() as TenantMember) : null;
    } catch {
      // Keep cached member if server read fails
    }

    return buildErrorContextFromState(liveTenant, liveMember, liveEmailVerified, serverNowMs);
  };

  const ensureVerifiedAuthToken = async (): Promise<boolean> => {
    if (!firebaseUser) return false;
    const tokenRes = await firebaseUser.getIdTokenResult();
    if (tokenRes.claims.email_verified !== true) {
      await firebaseUser.getIdToken(true);
      const refreshed = await firebaseUser.getIdTokenResult();
      return refreshed.claims.email_verified === true;
    }
    return true;
  };

  const buildDraftQuoteFromForm = (): MovingQuote => ({
    id: editing?.id || 'draft-preview',
    tenantId: tenant.id,
    ownerUid: resolvedOwnerUid,
    code: (code.trim() || `MUD-${new Date().getFullYear()}-001`).slice(0, 32),
    clientName: clientName.trim() || 'Cliente',
    clientPhone: clientPhone.trim(),
    clientCpf: clientCpf.trim(),
    movingDate: (movingDate || todayISO()).trim(),
    originAddress: sanitizeMovingAddress(originAddress),
    destinationAddress: sanitizeMovingAddress(destinationAddress),
    details: sanitizeMovingDetails(details),
    pricing: sanitizeMovingPricing(pricing),
    status,
  });

  const handleDownloadPdf = (q: MovingQuote) => {
    try {
      generateMovingQuotePdf(q, tenant, { save: true });
      setFeedback({ type: 'success', text: `PDF do orçamento ${q.code} gerado com sucesso.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível gerar o PDF do orçamento.',
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const accessDiag = diagnoseMovingQuoteAccess({
      isAuthenticated: Boolean(firebaseUser),
      emailVerified: Boolean(firebaseUser?.emailVerified),
      uid: firebaseUser?.uid,
      role: effectiveRole,
      userTenantId: userProfile?.tenantId,
      tenant,
      member: tenantMember,
    });

    if (!accessDiag.allowed) {
      showFormError(
        accessDiag.message || 'Sem autorização para salvar este orçamento de mudança.'
      );
      return;
    }

    if (clientCpf.trim()) {
      const docCheck = validateCpfOrCnpj(clientCpf);
      if (!docCheck.valid) {
        showFormError(docCheck.error || 'CPF/CNPJ do cliente inválido.');
        return;
      }
    }

    let basePayload: ReturnType<typeof buildMovingQuoteWritePayload>;
    try {
      basePayload = buildMovingQuoteWritePayload({
        code,
        clientName,
        clientPhone,
        clientCpf,
        movingDate,
        originAddress,
        destinationAddress,
        details,
        pricing,
        status,
      });
    } catch (validationErr) {
      showFormError(
        validationErr instanceof Error
          ? validationErr.message
          : 'Verifique os campos obrigatórios do orçamento.'
      );
      return;
    }

    if (!tenant.id || !resolvedOwnerUid) {
      showFormError('Sessão da empresa incompleta. Recarregue a página e tente novamente.');
      return;
    }

    setSaving(true);
    const colPath = `tenants/${tenant.id}/movingQuotes`;

    try {
      const hasVerifiedClaim = await ensureVerifiedAuthToken();
      if (!hasVerifiedClaim) {
        showFormError(
          'Seu token de autenticação ainda não reflete a verificação do e-mail. Saia e entre novamente para atualizar sua sessão.'
        );
        return;
      }

      if (editing) {
        await updateDoc(doc(db, colPath, editing.id), {
          ...basePayload,
          updatedAt: serverTimestamp(),
        });
        setFeedback({ type: 'success', text: `Orçamento ${basePayload.code} atualizado com sucesso.` });
      } else {
        await addDoc(collection(db, colPath), {
          ...basePayload,
          tenantId: tenant.id,
          ownerUid: resolvedOwnerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setFeedback({ type: 'success', text: `Orçamento ${basePayload.code} salvo com sucesso.` });
      }
      setModalOpen(false);
    } catch (error) {
      const liveCtx = await resolveLiveErrorContext();
      showFormError(formatMovingQuoteFirestoreError(error, liveCtx));
      handleFirestoreError(error, editing ? OperationType.UPDATE : OperationType.CREATE, colPath);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteError(null);

    const accessDiag = diagnoseMovingQuoteAccess({
      isAuthenticated: Boolean(firebaseUser),
      emailVerified: Boolean(firebaseUser?.emailVerified),
      uid: firebaseUser?.uid,
      role: effectiveRole,
      userTenantId: userProfile?.tenantId,
      tenant,
      member: tenantMember,
    });

    if (!accessDiag.allowed) {
      const msg = accessDiag.message || 'Sem autorização para excluir este orçamento.';
      setDeleteError(msg);
      setFeedback({ type: 'error', text: msg });
      return;
    }

    setDeleting(true);
    const colPath = `tenants/${tenant.id}/movingQuotes`;
    try {
      const hasVerifiedClaim = await ensureVerifiedAuthToken();
      if (!hasVerifiedClaim) {
        const msg =
          'Seu token de autenticação ainda não reflete a verificação do e-mail. Saia e entre novamente.';
        setDeleteError(msg);
        setFeedback({ type: 'error', text: msg });
        return;
      }

      await deleteDoc(doc(db, colPath, deleteTarget.id));
      setFeedback({ type: 'success', text: `Orçamento ${deleteTarget.code} excluído.` });
      if (detailQuote?.id === deleteTarget.id) setDetailQuote(null);
      setDeleteTarget(null);
      setDeleteError(null);
    } catch (error) {
      const liveCtx = await resolveLiveErrorContext();
      const friendly = formatMovingQuoteFirestoreError(error, liveCtx);
      setDeleteError(friendly);
      setFeedback({ type: 'error', text: friendly });
      handleFirestoreError(error, OperationType.DELETE, `${colPath}/${deleteTarget.id}`);
    } finally {
      setDeleting(false);
    }
  };

  const handleConvertToFreight = async (q: MovingQuote) => {
    setFeedback(null);

    const accessDiag = diagnoseMovingQuoteAccess({
      isAuthenticated: Boolean(firebaseUser),
      emailVerified: Boolean(firebaseUser?.emailVerified),
      uid: firebaseUser?.uid,
      role: effectiveRole,
      userTenantId: userProfile?.tenantId,
      tenant,
      member: tenantMember,
    });

    if (!accessDiag.allowed) {
      setFeedback({
        type: 'error',
        text: accessDiag.message || 'Sem autorização para converter este orçamento.',
      });
      return;
    }

    if (!canConvertToFreight) {
      setFeedback({
        type: 'error',
        text: 'Seu usuário não possui permissão no módulo de Fretes para converter este orçamento.',
      });
      return;
    }

    if (q.status === 'converted' || q.convertedFreightId) {
      setFeedback({
        type: 'error',
        text: `O orçamento ${q.code} já foi convertido em frete (${q.convertedFreightCode || ''}).`,
      });
      return;
    }

    setConvertingId(q.id);
    try {
      const hasVerifiedClaim = await ensureVerifiedAuthToken();
      if (!hasVerifiedClaim) {
        setFeedback({
          type: 'error',
          text: 'Seu token de autenticação ainda não reflete a verificação do e-mail. Saia e entre novamente.',
        });
        return;
      }

      const freightRef = doc(collection(db, `tenants/${tenant.id}/freights`));
      const newClientRef = doc(collection(db, `tenants/${tenant.id}/clients`));
      const freightCode = `FRT-${new Date().getFullYear()}-${String(nextFreightNumber).padStart(3, '0')}`;

      const { freightData, newClientData, matchedClient } = buildFreightPayloadFromMovingQuote({
        quote: q,
        tenantId: tenant.id,
        ownerUid: resolvedOwnerUid,
        freightCode,
        existingClients: clients,
        resolvedClientIdIfNew: newClientRef.id,
        canCreateClient,
      });

      const batch = writeBatch(db);

      if (newClientData) {
        batch.set(newClientRef, {
          ...newClientData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(freightRef, {
        ...freightData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.update(doc(db, `tenants/${tenant.id}/movingQuotes`, q.id), {
        status: 'converted',
        convertedFreightId: freightRef.id,
        convertedFreightCode: freightCode,
        convertedClientId: freightData.clientId,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setFeedback({
        type: 'success',
        text: `Orçamento ${q.code} convertido no frete ${freightCode}${
          matchedClient ? ' (cliente já cadastrado reaproveitado)' : ''
        }.`,
      });
      onConvertedToFreight();
    } catch (error) {
      const liveCtx = await resolveLiveErrorContext();
      setFeedback({
        type: 'error',
        text: formatMovingQuoteFirestoreError(error, liveCtx),
      });
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `tenants/${tenant.id}/movingQuotes/${q.id}`
      );
    } finally {
      setConvertingId(null);
    }
  };

  const handlePrint = (q: MovingQuote) => {
    setPrintingQuote(q);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        window.print();
      });
    });
  };

  const hasActiveFilters = Boolean(search || statusFilter !== 'all' || dateFrom || dateTo);

  return (
    <div className="space-y-5">
      {/* Toolbar: Search, Date & Status Filters, Primary Action */}
      <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar por nome, telefone ou código..."
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filtrar por status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              <option value="all">Todos os status</option>
              {(Object.keys(MOVING_QUOTE_STATUS_LABELS) as MovingQuoteStatus[]).map((st) => (
                <option key={st} value={st}>
                  {MOVING_QUOTE_STATUS_LABELS[st]}
                </option>
              ))}
            </select>

            <input
              type="date"
              aria-label="Data inicial"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-2.5 py-2 text-xs font-mono bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <span className="text-xs text-neutral-400">até</span>
            <input
              type="date"
              aria-label="Data final"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-2.5 py-2 text-xs font-mono bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />

            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('all');
                  setDateFrom('');
                  setDateTo('');
                }}
                className="px-3 py-2 text-xs font-medium text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 rounded-lg transition-colors whitespace-nowrap"
              >
                Limpar filtros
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

      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 hover:bg-black/5 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* History Table / Empty State */}
      {filteredQuotes.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center">
          <Calculator className="w-8 h-8 text-neutral-300 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-neutral-900">
            {movingQuotes.length === 0
              ? 'Nenhum orçamento de mudança cadastrado'
              : 'Nenhum orçamento encontrado para os filtros aplicados'}
          </h3>
          <p className="text-xs text-neutral-500 mt-1 mb-4">
            Monte orçamentos completos com endereços de origem e destino, inventário, cálculo automático de custos, PDF profissional e envio via WhatsApp.
          </p>
          {movingQuotes.length === 0 && (
            <button
              type="button"
              onClick={openCreate}
              className="px-4 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg transition-colors"
            >
              Criar Primeiro Orçamento de Mudança
            </button>
          )}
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
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {filteredQuotes.map((q) => (
                  <tr key={q.id} className="hover:bg-neutral-50/70">
                    <td className="py-3 px-4 font-mono font-bold text-neutral-950 whitespace-nowrap">
                      <div>{q.code}</div>
                      {q.convertedFreightCode && (
                        <div className="text-[11px] font-normal text-emerald-700">
                          Frete {q.convertedFreightCode}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-neutral-900">{q.clientName}</div>
                      <div className="text-[11px] font-mono text-neutral-500">
                        {q.clientPhone || '-'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-neutral-700 whitespace-nowrap">
                      {formatMovingAddressShort(q.originAddress)} →{' '}
                      {formatMovingAddressShort(q.destinationAddress)}
                    </td>
                    <td className="py-3 px-4 font-mono text-neutral-600 whitespace-nowrap tabular-nums">
                      {formatDateBR(q.movingDate)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className={`font-semibold ${getStatusColorClass(q.status)}`}>
                        {MOVING_QUOTE_STATUS_LABELS[q.status]}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-neutral-950 whitespace-nowrap">
                      {formatBRL(q.pricing.totalValue)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {q.status === 'approved' && !q.convertedFreightId && (
                          <button
                            type="button"
                            disabled={convertingId === q.id}
                            onClick={() => void handleConvertToFreight(q)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 mr-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold rounded-md transition-colors disabled:opacity-60 whitespace-nowrap"
                          >
                            <ArrowRightLeft className="w-3 h-3" />
                            {convertingId === q.id ? 'Convertendo...' : 'Converter em Frete'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDetailQuote(q)}
                          title="Visualizar detalhes"
                          className="p-1.5 text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadPdf(q)}
                          title="Gerar PDF"
                          className="p-1.5 text-neutral-700 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrint(q)}
                          title="Imprimir orçamento"
                          className="p-1.5 text-neutral-700 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        <a
                          href={buildMovingQuoteWhatsAppUrl(q, tenant)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Enviar pelo WhatsApp"
                          className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-md"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => openEdit(q)}
                          title="Editar orçamento"
                          className="p-1.5 text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(q);
                          }}
                          title="Excluir orçamento"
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

      {/* Create / Edit Moving Quote Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-4xl max-h-[92vh] overflow-y-auto">
            <div className="sticky top-0 z-10 bg-white flex items-center justify-between px-5 sm:px-6 py-4 border-b border-neutral-200">
              <div>
                <h3 className="text-base font-bold text-neutral-950">
                  {editing ? `Editar Orçamento de Mudança (${editing.code})` : 'Novo Orçamento de Mudança'}
                </h3>
                <p className="text-xs text-neutral-500">
                  Preencha os dados do cliente, endereços, inventário e precificação automática.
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

            <form onSubmit={handleSave} noValidate className="p-5 sm:p-6 space-y-6">
              {formError && (
                <div
                  ref={formErrorRef}
                  className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* 1. Dados do Cliente */}
              <fieldset className="border border-neutral-200 rounded-xl p-4 sm:p-5 space-y-3.5">
                <legend className="px-2 text-xs font-bold text-neutral-950">1. Dados do Cliente</legend>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Código *</label>
                    <input
                      type="text"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div className="sm:col-span-6">
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Nome completo *</label>
                    <input
                      type="text"
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder="Ex: Maria Oliveira Santos"
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Status</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as MovingQuoteStatus)}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      {(Object.keys(MOVING_QUOTE_STATUS_LABELS) as MovingQuoteStatus[]).map((st) => (
                        <option key={st} value={st}>
                          {MOVING_QUOTE_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Telefone / WhatsApp
                    </label>
                    <input
                      type="text"
                      value={clientPhone}
                      onChange={(e) => setClientPhone(e.target.value)}
                      placeholder="(11) 99999-9999"
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div>
                    <DocumentLookupField
                      mode="cpf_or_cnpj"
                      label="CPF / CNPJ (opcional)"
                      value={clientCpf}
                      onChangeValue={(masked) => {
                        setClientCpf(masked);
                        if (masked.replace(/\D/g, '').length < 14) setClientCnpjInfo(null);
                      }}
                      onCnpjFound={(data) => {
                        setClientCnpjInfo(data);
                        setClientName(data.legalName);
                        if (data.phone && !clientPhone.trim()) setClientPhone(data.phone);
                        setOriginAddress((prev) => ({
                          ...prev,
                          cep: prev.cep || data.cep || '',
                          street: prev.street || data.street || '',
                          number: prev.number || data.number || '',
                          complement: prev.complement || data.complement || '',
                          neighborhood: prev.neighborhood || data.neighborhood || '',
                          city: prev.city || data.city || '',
                          state: prev.state || data.state || '',
                        }));
                      }}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Data prevista da mudança *
                    </label>
                    <input
                      type="date"
                      required
                      value={movingDate}
                      onChange={(e) => setMovingDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                </div>

                <CpfLookupConsentBox
                  cpf={clientCpf.replace(/\D/g, '').length <= 11 ? clientCpf : ''}
                  getIdToken={getIdToken}
                  onResult={(res) => {
                    if (res.name) setClientName(res.name);
                  }}
                />

                <CnpjInfoCard data={clientCnpjInfo} />
              </fieldset>

              {/* 2. Endereço de Origem */}
              <AddressFormSection
                title="2. Endereço de Origem"
                address={originAddress}
                onChange={setOriginAddress}
                idPrefix="origin"
              />

              {/* 3. Endereço de Destino */}
              <AddressFormSection
                title="3. Endereço de Destino"
                address={destinationAddress}
                onChange={setDestinationAddress}
                idPrefix="dest"
              />

              {/* 4. Detalhes da Mudança */}
              <fieldset className="border border-neutral-200 rounded-xl p-4 sm:p-5 space-y-4">
                <legend className="px-2 text-xs font-bold text-neutral-950">4. Detalhes da Mudança</legend>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Qtd. quartos</label>
                    <input
                      type="number"
                      min={0}
                      value={details.roomsCount}
                      onChange={(e) => updateDetailNumber('roomsCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Qtd. caixas</label>
                    <input
                      type="number"
                      min={0}
                      value={details.boxesCount}
                      onChange={(e) => updateDetailNumber('boxesCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Sofás</label>
                    <input
                      type="number"
                      min={0}
                      value={details.sofasCount}
                      onChange={(e) => updateDetailNumber('sofasCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Camas</label>
                    <input
                      type="number"
                      min={0}
                      value={details.bedsCount}
                      onChange={(e) => updateDetailNumber('bedsCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Guarda-roupas</label>
                    <input
                      type="number"
                      min={0}
                      value={details.wardrobesCount}
                      onChange={(e) => updateDetailNumber('wardrobesCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Geladeiras</label>
                    <input
                      type="number"
                      min={0}
                      value={details.fridgesCount}
                      onChange={(e) => updateDetailNumber('fridgesCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Máq. de lavar</label>
                    <input
                      type="number"
                      min={0}
                      value={details.washingMachinesCount}
                      onChange={(e) => updateDetailNumber('washingMachinesCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Mesas e cadeiras</label>
                    <input
                      type="number"
                      min={0}
                      value={details.tablesChairsCount}
                      onChange={(e) => updateDetailNumber('tablesChairsCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-9">
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Outros móveis</label>
                    <input
                      type="text"
                      value={details.otherFurniture}
                      onChange={(e) => setDetails((prev) => ({ ...prev, otherFurniture: e.target.value }))}
                      placeholder="Rack, escrivaninha, piano, eletrodomésticos..."
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Qtd. ajudantes</label>
                    <input
                      type="number"
                      min={0}
                      value={details.helpersCount}
                      onChange={(e) => updateDetailNumber('helpersCount', e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(
                    [
                      { key: 'needsDisassembly', label: 'Necessita desmontagem?' },
                      { key: 'needsAssembly', label: 'Necessita montagem?' },
                      { key: 'needsPacking', label: 'Necessita embalagem?' },
                    ] as const
                  ).map((item) => (
                    <div key={item.key} className="p-3 rounded-lg border border-neutral-200 bg-neutral-50/70">
                      <span className="block text-xs font-medium text-neutral-700 mb-2">{item.label}</span>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setDetails((prev) => ({ ...prev, [item.key]: true }))}
                          className={`py-1.5 px-3 text-xs font-semibold rounded-md border transition-colors ${
                            details[item.key]
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                          }`}
                        >
                          Sim
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetails((prev) => ({ ...prev, [item.key]: false }))}
                          className={`py-1.5 px-3 text-xs font-semibold rounded-md border transition-colors ${
                            !details[item.key]
                              ? 'bg-neutral-950 text-white border-neutral-950'
                              : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                          }`}
                        >
                          Não
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Observações adicionais</label>
                  <textarea
                    rows={2}
                    value={details.additionalNotes}
                    onChange={(e) => setDetails((prev) => ({ ...prev, additionalNotes: e.target.value }))}
                    placeholder="Restrições de horário, condomínio, itens frágeis, seguro..."
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
              </fieldset>

              {/* 5. Precificação Automática */}
              <fieldset className="border border-neutral-200 rounded-xl p-4 sm:p-5 space-y-4 bg-neutral-50/60">
                <legend className="px-2 text-xs font-bold text-neutral-950">5. Precificação Automática</legend>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {(
                    [
                      { key: 'transport', label: 'Transporte (R$)' },
                      { key: 'helpers', label: 'Ajudantes (R$)' },
                      { key: 'packing', label: 'Embalagem (R$)' },
                      { key: 'assemblyDisassembly', label: 'Montagem / Desm. (R$)' },
                      { key: 'stairsFee', label: 'Taxa de escadas (R$)' },
                      { key: 'tolls', label: 'Pedágios (R$)' },
                      { key: 'otherCosts', label: 'Outros custos (R$)' },
                      { key: 'discount', label: 'Desconto (R$)' },
                    ] as const
                  ).map((field) => (
                    <div key={field.key}>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        {field.label}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={pricingInputs[field.key]}
                        onChange={(e) => updatePricingField(field.key, e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 tabular-nums"
                      />
                    </div>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-neutral-950 text-white">
                  <div className="text-xs text-neutral-300 space-y-0.5 tabular-nums">
                    <div>Subtotal dos serviços: <strong className="font-mono text-white">{formatBRL(subtotalPreview)}</strong></div>
                    <div>Desconto aplicado: <strong className="font-mono text-emerald-400">- {formatBRL(pricing.discount)}</strong></div>
                  </div>
                  <div className="text-left sm:text-right">
                    <div className="text-[11px] text-neutral-400">Valor Total Calculado</div>
                    <div className="text-2xl font-mono font-bold text-emerald-400 tabular-nums">
                      {formatBRL(totalPreview)}
                    </div>
                  </div>
                </div>
              </fieldset>

              {formError && (
                <div className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(buildDraftQuoteFromForm())}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-neutral-300 text-neutral-800 hover:bg-neutral-100 rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Gerar PDF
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
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60"
                  >
                    {saving ? 'Salvando...' : editing ? 'Atualizar Orçamento' : 'Salvar Orçamento'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quote Details Modal */}
      {detailQuote && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
              <div>
                <h3 className="text-base font-bold text-neutral-950">
                  Orçamento {detailQuote.code} — {detailQuote.clientName}
                </h3>
                <p className="text-xs text-neutral-500">
                  {MOVING_QUOTE_STATUS_LABELS[detailQuote.status]} · Previsão {formatDateBR(detailQuote.movingDate)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailQuote(null)}
                className="p-1 text-neutral-400 hover:text-neutral-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-lg border border-neutral-200 bg-neutral-50 space-y-1">
                  <div className="font-bold text-neutral-950">Origem</div>
                  <div className="text-neutral-700">{formatMovingAddressFull(detailQuote.originAddress)}</div>
                </div>
                <div className="p-4 rounded-lg border border-neutral-200 bg-neutral-50 space-y-1">
                  <div className="font-bold text-neutral-950">Destino</div>
                  <div className="text-neutral-700">{formatMovingAddressFull(detailQuote.destinationAddress)}</div>
                </div>
              </div>

              <div className="p-4 rounded-lg border border-neutral-200 space-y-2">
                <div className="font-bold text-neutral-950">Inventário e Serviços</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-neutral-700 tabular-nums">
                  <span>Quartos: <strong>{detailQuote.details.roomsCount}</strong></span>
                  <span>Caixas: <strong>{detailQuote.details.boxesCount}</strong></span>
                  <span>Sofás: <strong>{detailQuote.details.sofasCount}</strong></span>
                  <span>Camas: <strong>{detailQuote.details.bedsCount}</strong></span>
                  <span>Guarda-roupas: <strong>{detailQuote.details.wardrobesCount}</strong></span>
                  <span>Geladeiras: <strong>{detailQuote.details.fridgesCount}</strong></span>
                  <span>Máq. lavar: <strong>{detailQuote.details.washingMachinesCount}</strong></span>
                  <span>Mesas/cad.: <strong>{detailQuote.details.tablesChairsCount}</strong></span>
                </div>
                <div className="pt-2 border-t border-neutral-100 text-neutral-700 flex flex-wrap gap-4">
                  <span>Desmontagem: <strong>{detailQuote.details.needsDisassembly ? 'Sim' : 'Não'}</strong></span>
                  <span>Montagem: <strong>{detailQuote.details.needsAssembly ? 'Sim' : 'Não'}</strong></span>
                  <span>Embalagem: <strong>{detailQuote.details.needsPacking ? 'Sim' : 'Não'}</strong></span>
                  <span>Ajudantes: <strong>{detailQuote.details.helpersCount}</strong></span>
                </div>
                {detailQuote.details.otherFurniture && (
                  <div className="text-neutral-600">Outros móveis: {detailQuote.details.otherFurniture}</div>
                )}
                {detailQuote.details.additionalNotes && (
                  <div className="text-neutral-600">Obs: {detailQuote.details.additionalNotes}</div>
                )}
              </div>

              <div className="p-4 rounded-lg border border-neutral-200 space-y-2 tabular-nums">
                <div className="font-bold text-neutral-950">Resumo Financeiro</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-neutral-700">
                  <span>Transporte: <strong className="font-mono">{formatBRL(detailQuote.pricing.transport)}</strong></span>
                  <span>Ajudantes: <strong className="font-mono">{formatBRL(detailQuote.pricing.helpers)}</strong></span>
                  <span>Embalagem: <strong className="font-mono">{formatBRL(detailQuote.pricing.packing)}</strong></span>
                  <span>Montagem/Desm.: <strong className="font-mono">{formatBRL(detailQuote.pricing.assemblyDisassembly)}</strong></span>
                  <span>Escadas: <strong className="font-mono">{formatBRL(detailQuote.pricing.stairsFee)}</strong></span>
                  <span>Pedágios: <strong className="font-mono">{formatBRL(detailQuote.pricing.tolls)}</strong></span>
                  <span>Outros: <strong className="font-mono">{formatBRL(detailQuote.pricing.otherCosts)}</strong></span>
                  <span>Desconto: <strong className="font-mono text-emerald-700">- {formatBRL(detailQuote.pricing.discount)}</strong></span>
                </div>
                <div className="pt-2 border-t border-neutral-200 flex items-center justify-between">
                  <span className="font-bold text-neutral-950">Total do Orçamento</span>
                  <span className="text-lg font-mono font-bold text-emerald-700">
                    {formatBRL(detailQuote.pricing.totalValue)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(detailQuote)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-neutral-950 text-white font-semibold rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Gerar PDF
                </button>
                <button
                  type="button"
                  onClick={() => handlePrint(detailQuote)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-neutral-300 text-neutral-800 font-semibold rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Imprimir
                </button>
                <a
                  href={buildMovingQuoteWhatsAppUrl(detailQuote, tenant)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 text-white font-semibold rounded-lg"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  WhatsApp
                </a>
                {detailQuote.status === 'approved' && !detailQuote.convertedFreightId && (
                  <button
                    type="button"
                    disabled={convertingId === detailQuote.id}
                    onClick={() => void handleConvertToFreight(detailQuote)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 text-white font-semibold rounded-lg disabled:opacity-60"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    Converter em Frete
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal (In-App — no window.confirm) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-neutral-950">Excluir Orçamento de Mudança</h3>
                <p className="text-xs text-neutral-600 mt-1 leading-relaxed">
                  Deseja realmente excluir o orçamento <strong>{deleteTarget.code}</strong> do cliente{' '}
                  <strong>{deleteTarget.clientName}</strong>? Esta ação não poderá ser desfeita.
                </p>
              </div>
            </div>

            {deleteError && (
              <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-neutral-100">
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setDeleteError(null);
                  setDeleteTarget(null);
                }}
                className="px-4 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-100 rounded-lg"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60"
              >
                {deleting ? 'Excluindo...' : 'Confirmar Exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Sheet via Portal (Visible only during @media print) */}
      {printingQuote &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="hidden print:block p-8 bg-white text-black space-y-5">
            <div className="bg-neutral-950 text-white p-5 flex items-center justify-between border-b-4 border-emerald-600">
              <div>
                <div className="text-lg font-bold tracking-tight">
                  {(tenant.companyName || 'LIMA TRANSPORTES').toUpperCase()}
                </div>
                <div className="text-xs text-neutral-300">
                  LIMA TRANSPORTES GESTÃO {tenant.cnpj ? `· CNPJ ${tenant.cnpj}` : ''}{' '}
                  {tenant.phone ? `· ${tenant.phone}` : ''}
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-bold text-emerald-400">ORÇAMENTO DE MUDANÇA</div>
                <div className="text-xs font-mono">{printingQuote.code}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs border border-neutral-300 p-4">
              <div>
                <strong>Cliente:</strong> {printingQuote.clientName}
              </div>
              <div>
                <strong>Telefone / WhatsApp:</strong> {printingQuote.clientPhone || '-'}
              </div>
              <div>
                <strong>CPF:</strong> {printingQuote.clientCpf || 'Não informado'}
              </div>
              <div>
                <strong>Data Prevista:</strong> {formatDateBR(printingQuote.movingDate)}
              </div>
              <div>
                <strong>Status:</strong> {MOVING_QUOTE_STATUS_LABELS[printingQuote.status]}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="border border-neutral-300 p-3">
                <div className="font-bold mb-1">Endereço de Origem</div>
                <div>{formatMovingAddressFull(printingQuote.originAddress)}</div>
              </div>
              <div className="border border-neutral-300 p-3">
                <div className="font-bold mb-1">Endereço de Destino</div>
                <div>{formatMovingAddressFull(printingQuote.destinationAddress)}</div>
              </div>
            </div>

            <div className="border border-neutral-300 p-4 text-xs space-y-2">
              <div className="font-bold">Detalhes e Serviços da Mudança</div>
              <div className="grid grid-cols-4 gap-2">
                <span>Quartos: {printingQuote.details.roomsCount}</span>
                <span>Caixas: {printingQuote.details.boxesCount}</span>
                <span>Sofás: {printingQuote.details.sofasCount}</span>
                <span>Camas: {printingQuote.details.bedsCount}</span>
                <span>Guarda-roupas: {printingQuote.details.wardrobesCount}</span>
                <span>Geladeiras: {printingQuote.details.fridgesCount}</span>
                <span>Máq. lavar: {printingQuote.details.washingMachinesCount}</span>
                <span>Mesas/cad.: {printingQuote.details.tablesChairsCount}</span>
              </div>
              <div className="pt-2 border-t border-neutral-200 flex gap-6">
                <span>Desmontagem: {printingQuote.details.needsDisassembly ? 'Sim' : 'Não'}</span>
                <span>Montagem: {printingQuote.details.needsAssembly ? 'Sim' : 'Não'}</span>
                <span>Embalagem: {printingQuote.details.needsPacking ? 'Sim' : 'Não'}</span>
                <span>Ajudantes: {printingQuote.details.helpersCount}</span>
              </div>
              {printingQuote.details.otherFurniture && (
                <div>Outros móveis: {printingQuote.details.otherFurniture}</div>
              )}
              {printingQuote.details.additionalNotes && (
                <div>Observações: {printingQuote.details.additionalNotes}</div>
              )}
            </div>

            <div className="border border-neutral-300 p-4 text-xs space-y-2">
              <div className="font-bold">Precificação</div>
              <div className="grid grid-cols-4 gap-2">
                <span>Transporte: {formatBRL(printingQuote.pricing.transport)}</span>
                <span>Ajudantes: {formatBRL(printingQuote.pricing.helpers)}</span>
                <span>Embalagem: {formatBRL(printingQuote.pricing.packing)}</span>
                <span>Montagem/Desm.: {formatBRL(printingQuote.pricing.assemblyDisassembly)}</span>
                <span>Escadas: {formatBRL(printingQuote.pricing.stairsFee)}</span>
                <span>Pedágios: {formatBRL(printingQuote.pricing.tolls)}</span>
                <span>Outros: {formatBRL(printingQuote.pricing.otherCosts)}</span>
                <span>Desconto: - {formatBRL(printingQuote.pricing.discount)}</span>
              </div>
              <div className="pt-3 border-t border-neutral-300 flex items-center justify-between text-base font-bold">
                <span>VALOR TOTAL DO ORÇAMENTO</span>
                <span className="text-emerald-700 font-mono">
                  {formatBRL(printingQuote.pricing.totalValue)}
                </span>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
