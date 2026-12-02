import {
  MOVING_BUDGET_STATUS_LABELS,
  MOVING_PROPERTY_TYPE_LABELS,
  addDaysISO,
  todayISO,
  type MovingBudget,
  type MovingBudgetExpense,
  type MovingBudgetExpenseCategory,
  type MovingBudgetStatus,
  type MovingPropertyType,
  type PaymentMethod,
} from '../types/domain';

const VALID_PAYMENT_METHODS = new Set<PaymentMethod>(['pix', 'dinheiro', 'cartao', 'transferencia']);
const VALID_PROPERTY_TYPES = new Set<MovingPropertyType>(['casa', 'apartamento', 'comercial']);
const VALID_STATUSES = new Set<MovingBudgetStatus>([
  'draft',
  'sent',
  'awaiting_approval',
  'approved',
  'rejected',
  'converted',
]);
const VALID_EXPENSE_CATEGORIES = new Set<MovingBudgetExpenseCategory>([
  'ajudantes',
  'combustivel',
  'embalagem',
  'pedagio',
  'alimentacao',
  'montagem',
  'manutencao',
  'outros',
]);

export interface MovingBudgetFormInput {
  code: string;
  clientId?: string;
  clientName: string;
  clientPhone: string;
  clientDocument?: string;
  movingDate: string;
  validUntil: string;
  paymentMethod: PaymentMethod;
  status: MovingBudgetStatus;
  originCep: string;
  originAddress: string;
  originCity: string;
  originState: string;
  originPropertyType: MovingPropertyType;
  originFloor: string;
  originHasElevator: boolean;
  destinationCep: string;
  destinationAddress: string;
  destinationCity: string;
  destinationState: string;
  destinationPropertyType: MovingPropertyType;
  destinationFloor: string;
  destinationHasElevator: boolean;
  roomsCount: number | string;
  boxesCount: number | string;
  helpersCount: number | string;
  needsDisassembly: boolean;
  needsAssembly: boolean;
  needsPacking: boolean;
  inventorySummary: string;
  notes: string;
  transportValue: number | string;
  helpersValue: number | string;
  packingValue: number | string;
  assemblyValue: number | string;
  stairsValue: number | string;
  tollsValue: number | string;
  otherCostsValue: number | string;
  discountValue: number | string;
}

export interface MovingBudgetPricingSummary {
  subtotal: number;
  discountValue: number;
  totalValue: number;
}

export interface MovingBudgetFilters {
  search?: string;
  status?: MovingBudgetStatus | 'all';
  dateFrom?: string;
  dateTo?: string;
}

export interface MovingBudgetDashboardMetrics {
  totalCount: number;
  sentCount: number;
  approvedCount: number;
  rejectedCount: number;
  convertedCount: number;
  totalProposedValue: number;
  totalConvertedValue: number;
  approvedRevenue: number;
  approvedExpenses: number;
  approvedNetProfit: number;
  averageMarginPercent: number;
  expensesCount: number;
}

export interface MovingBudgetExpenseFormInput {
  category: MovingBudgetExpenseCategory;
  description: string;
  amount: number | string;
  date: string;
  paymentMethod: PaymentMethod;
  notes?: string;
}

export interface MovingBudgetFinancialSummary {
  revenue: number;
  totalExpenses: number;
  netProfit: number;
  marginPercent: number;
  expensesCount: number;
}

export function parseCurrencyNumber(raw: number | string | undefined | null, max = 100_000_000): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return 0;
    return Math.min(max, Math.round(raw * 100) / 100);
  }
  const str = String(raw ?? '').trim();
  if (!str) return 0;
  let cleaned = str.replace(/[^\d.,-]/g, '');
  if (!cleaned) return 0;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    cleaned = cleaned.replace(',', '.');
  }
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.min(max, Math.round(parsed * 100) / 100);
}

export function parseNonNegativeInt(raw: number | string | undefined | null, max: number): number {
  const num = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[^\d]/g, ''));
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(max, Math.floor(num));
}

export function calculateMovingBudgetTotals(input: {
  transportValue: number | string;
  helpersValue: number | string;
  packingValue: number | string;
  assemblyValue: number | string;
  stairsValue: number | string;
  tollsValue: number | string;
  otherCostsValue: number | string;
  discountValue: number | string;
}): MovingBudgetPricingSummary {
  const transport = parseCurrencyNumber(input.transportValue);
  const helpers = parseCurrencyNumber(input.helpersValue);
  const packing = parseCurrencyNumber(input.packingValue);
  const assembly = parseCurrencyNumber(input.assemblyValue);
  const stairs = parseCurrencyNumber(input.stairsValue);
  const tolls = parseCurrencyNumber(input.tollsValue);
  const otherCosts = parseCurrencyNumber(input.otherCostsValue);
  const discountValue = parseCurrencyNumber(input.discountValue);

  const subtotal = Math.min(
    100_000_000,
    Math.round((transport + helpers + packing + assembly + stairs + tolls + otherCosts) * 100) / 100
  );
  const totalValue = Math.max(0, Math.round((subtotal - discountValue) * 100) / 100);
  return { subtotal, discountValue, totalValue };
}

export function generateNextMovingBudgetCode(existingCount: number, year = new Date().getFullYear()): string {
  return `MUD-${year}-${String(existingCount + 1).padStart(3, '0')}`;
}

export function createDefaultMovingBudgetForm(existingCount = 0): MovingBudgetFormInput {
  return {
    code: generateNextMovingBudgetCode(existingCount),
    clientId: '',
    clientName: '',
    clientPhone: '',
    clientDocument: '',
    movingDate: todayISO(),
    validUntil: addDaysISO(7),
    paymentMethod: 'pix',
    status: 'draft',
    originCep: '',
    originAddress: '',
    originCity: '',
    originState: '',
    originPropertyType: 'casa',
    originFloor: '',
    originHasElevator: false,
    destinationCep: '',
    destinationAddress: '',
    destinationCity: '',
    destinationState: '',
    destinationPropertyType: 'casa',
    destinationFloor: '',
    destinationHasElevator: false,
    roomsCount: 2,
    boxesCount: 15,
    helpersCount: 2,
    needsDisassembly: false,
    needsAssembly: false,
    needsPacking: false,
    inventorySummary: '',
    notes: '',
    transportValue: '',
    helpersValue: '',
    packingValue: '',
    assemblyValue: '',
    stairsValue: '',
    tollsValue: '',
    otherCostsValue: '',
    discountValue: '',
  };
}

export type MovingBudgetBasePayload = Omit<MovingBudget, 'id' | 'tenantId' | 'ownerUid' | 'createdAt' | 'updatedAt'>;

/**
 * Builds a clean, flat payload guaranteed to satisfy Firestore `isValidMovingBudget`.
 * Throws a clear Portuguese error message if required user-facing fields are missing.
 */
export function buildMovingBudgetWritePayload(input: MovingBudgetFormInput): MovingBudgetBasePayload {
  const code = (input.code || '').trim().slice(0, 32);
  if (code.length < 2) {
    throw new Error('Informe um código válido para o orçamento (ex.: MUD-2026-001).');
  }

  const clientName = (input.clientName || '').trim().slice(0, 120);
  if (clientName.length < 1) {
    throw new Error('Informe o nome do cliente.');
  }

  const originCity = (input.originCity || '').trim().slice(0, 80);
  const destinationCity = (input.destinationCity || '').trim().slice(0, 80);
  const originAddress = (input.originAddress || '').trim().slice(0, 240);
  const destinationAddress = (input.destinationAddress || '').trim().slice(0, 240);

  if (!originCity && !originAddress) {
    throw new Error('Informe ao menos a cidade ou o endereço de origem.');
  }
  if (!destinationCity && !destinationAddress) {
    throw new Error('Informe ao menos a cidade ou o endereço de destino.');
  }

  const transportValue = parseCurrencyNumber(input.transportValue);
  const helpersValue = parseCurrencyNumber(input.helpersValue);
  const packingValue = parseCurrencyNumber(input.packingValue);
  const assemblyValue = parseCurrencyNumber(input.assemblyValue);
  const stairsValue = parseCurrencyNumber(input.stairsValue);
  const tollsValue = parseCurrencyNumber(input.tollsValue);
  const otherCostsValue = parseCurrencyNumber(input.otherCostsValue);
  const discountValue = parseCurrencyNumber(input.discountValue);

  const { totalValue } = calculateMovingBudgetTotals({
    transportValue,
    helpersValue,
    packingValue,
    assemblyValue,
    stairsValue,
    tollsValue,
    otherCostsValue,
    discountValue,
  });

  const paymentMethod: PaymentMethod = VALID_PAYMENT_METHODS.has(input.paymentMethod)
    ? input.paymentMethod
    : 'pix';

  const status: MovingBudgetStatus = VALID_STATUSES.has(input.status) ? input.status : 'draft';

  const originPropertyType: MovingPropertyType = VALID_PROPERTY_TYPES.has(input.originPropertyType)
    ? input.originPropertyType
    : 'casa';

  const destinationPropertyType: MovingPropertyType = VALID_PROPERTY_TYPES.has(input.destinationPropertyType)
    ? input.destinationPropertyType
    : 'casa';

  return {
    code,
    clientId: (input.clientId || '').trim().slice(0, 128),
    clientName,
    clientPhone: (input.clientPhone || '').trim().slice(0, 32),
    clientDocument: (input.clientDocument || '').trim().slice(0, 24),
    movingDate: (input.movingDate || todayISO()).trim().slice(0, 32),
    validUntil: (input.validUntil || addDaysISO(7)).trim().slice(0, 32),
    paymentMethod,
    status,
    originCep: (input.originCep || '').trim().slice(0, 16),
    originAddress,
    originCity,
    originState: (input.originState || '').trim().toUpperCase().slice(0, 4),
    originPropertyType,
    originFloor: (input.originFloor || '').trim().slice(0, 24),
    originHasElevator: Boolean(input.originHasElevator),
    destinationCep: (input.destinationCep || '').trim().slice(0, 16),
    destinationAddress,
    destinationCity,
    destinationState: (input.destinationState || '').trim().toUpperCase().slice(0, 4),
    destinationPropertyType,
    destinationFloor: (input.destinationFloor || '').trim().slice(0, 24),
    destinationHasElevator: Boolean(input.destinationHasElevator),
    roomsCount: parseNonNegativeInt(input.roomsCount, 1000),
    boxesCount: parseNonNegativeInt(input.boxesCount, 100_000),
    helpersCount: parseNonNegativeInt(input.helpersCount, 100),
    needsDisassembly: Boolean(input.needsDisassembly),
    needsAssembly: Boolean(input.needsAssembly),
    needsPacking: Boolean(input.needsPacking),
    inventorySummary: (input.inventorySummary || '').trim().slice(0, 1500),
    notes: (input.notes || '').trim().slice(0, 1000),
    transportValue,
    helpersValue,
    packingValue,
    assemblyValue,
    stairsValue,
    tollsValue,
    otherCostsValue,
    discountValue,
    totalValue,
  };
}

export function formatMovingLocationShort(city: string, state: string, address?: string): string {
  const cleanCity = (city || '').trim();
  const cleanState = (state || '').trim().toUpperCase();
  if (cleanCity && cleanState) return `${cleanCity}/${cleanState}`;
  if (cleanCity) return cleanCity;
  return (address || 'Não informado').trim().slice(0, 60);
}

export function formatMovingAddressFull(params: {
  address: string;
  city: string;
  state: string;
  cep: string;
  propertyType: MovingPropertyType;
  floor: string;
  hasElevator: boolean;
}): string {
  const line1 = params.address.trim() || 'Endereço não detalhado';
  const cityUf = [params.city.trim(), params.state.trim().toUpperCase()].filter(Boolean).join('/');
  const cepPart = params.cep.trim() ? `CEP ${params.cep.trim()}` : '';
  const line2 = [cityUf, cepPart].filter(Boolean).join(' · ') || '-';
  const propLabel = MOVING_PROPERTY_TYPE_LABELS[params.propertyType] || 'Casa';
  const floorLabel = params.floor.trim() || 'Térreo';
  const line3 = `Imóvel: ${propLabel} · Andar: ${floorLabel} · Elevador: ${params.hasElevator ? 'Sim' : 'Não'}`;
  return `${line1}\n${line2}\n${line3}`;
}

export function filterMovingBudgets(
  budgets: MovingBudget[],
  filters: MovingBudgetFilters
): MovingBudget[] {
  const term = (filters.search || '').trim().toLowerCase();
  const digitsTerm = term.replace(/\D/g, '');
  const status = filters.status && filters.status !== 'all' ? filters.status : null;
  const dateFrom = (filters.dateFrom || '').trim();
  const dateTo = (filters.dateTo || '').trim();

  return budgets.filter((b) => {
    if (status && b.status !== status) return false;
    if (dateFrom && b.movingDate && b.movingDate < dateFrom) return false;
    if (dateTo && b.movingDate && b.movingDate > dateTo) return false;

    if (term) {
      const haystack = [
        b.code,
        b.clientName,
        b.clientPhone,
        b.clientDocument || '',
        b.originCity,
        b.originAddress,
        b.destinationCity,
        b.destinationAddress,
      ]
        .join(' ')
        .toLowerCase();
      const phoneDigits = (b.clientPhone || '').replace(/\D/g, '');
      const matchesText = haystack.includes(term);
      const matchesPhone = digitsTerm.length >= 4 && phoneDigits.includes(digitsTerm);
      if (!matchesText && !matchesPhone) return false;
    }

    return true;
  });
}

export function canManageMovingBudgetExpenses(status: MovingBudgetStatus): boolean {
  return status === 'approved' || status === 'converted';
}

export function createDefaultMovingBudgetExpenseForm(defaultDate?: string): MovingBudgetExpenseFormInput {
  return {
    category: 'ajudantes',
    description: '',
    amount: '',
    date: (defaultDate || todayISO()).slice(0, 10),
    paymentMethod: 'pix',
    notes: '',
  };
}

export type MovingBudgetExpenseBasePayload = Omit<
  MovingBudgetExpense,
  'id' | 'tenantId' | 'ownerUid' | 'createdAt' | 'updatedAt'
>;

export function buildMovingBudgetExpenseWritePayload(params: {
  budget: Pick<MovingBudget, 'id' | 'code' | 'status'>;
  input: MovingBudgetExpenseFormInput;
}): MovingBudgetExpenseBasePayload {
  const { budget, input } = params;
  if (!canManageMovingBudgetExpenses(budget.status)) {
    throw new Error('Aprove o orçamento de mudança antes de lançar despesas.');
  }

  const description = (input.description || '').trim().slice(0, 160);
  if (description.length < 2) {
    throw new Error('Informe uma descrição com pelo menos 2 caracteres.');
  }

  const amount = parseCurrencyNumber(input.amount, 10_000_000);
  if (amount <= 0) {
    throw new Error('Informe um valor maior que R$ 0,00 para a despesa.');
  }

  const category: MovingBudgetExpenseCategory = VALID_EXPENSE_CATEGORIES.has(input.category)
    ? input.category
    : 'outros';

  const paymentMethod: PaymentMethod = VALID_PAYMENT_METHODS.has(input.paymentMethod)
    ? input.paymentMethod
    : 'pix';

  const date = (input.date || todayISO()).trim().slice(0, 32);
  const notes = (input.notes || '').trim().slice(0, 400);

  return {
    budgetId: budget.id.trim().slice(0, 128),
    budgetCode: (budget.code || 'MUD').trim().slice(0, 32),
    category,
    description,
    amount,
    date,
    paymentMethod,
    notes,
  };
}

export function groupMovingBudgetExpensesByBudget(
  expenses: MovingBudgetExpense[]
): Map<string, MovingBudgetExpense[]> {
  const map = new Map<string, MovingBudgetExpense[]>();
  for (const exp of expenses) {
    const list = map.get(exp.budgetId);
    if (list) {
      list.push(exp);
    } else {
      map.set(exp.budgetId, [exp]);
    }
  }
  return map;
}

export function summarizeMovingBudgetFinancials(
  budget: Pick<MovingBudget, 'totalValue'>,
  expenses: Pick<MovingBudgetExpense, 'amount'>[]
): MovingBudgetFinancialSummary {
  const revenue = Number.isFinite(budget.totalValue) ? Math.max(0, budget.totalValue) : 0;
  const totalExpenses =
    Math.round(
      expenses.reduce((acc, item) => acc + (Number.isFinite(item.amount) && item.amount > 0 ? item.amount : 0), 0) *
        100
    ) / 100;
  const netProfit = Math.round((revenue - totalExpenses) * 100) / 100;
  const marginPercent = revenue > 0 ? Math.round((netProfit / revenue) * 1000) / 10 : 0;
  return {
    revenue,
    totalExpenses,
    netProfit,
    marginPercent,
    expensesCount: expenses.length,
  };
}

export function computeMovingBudgetDashboardMetrics(
  budgets: MovingBudget[],
  expenses: MovingBudgetExpense[] = []
): MovingBudgetDashboardMetrics {
  let sentCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let convertedCount = 0;
  let totalProposedValue = 0;
  let totalConvertedValue = 0;
  let approvedRevenue = 0;
  const approvedBudgetIds = new Set<string>();

  for (const b of budgets) {
    const val = Number.isFinite(b.totalValue) ? b.totalValue : 0;
    totalProposedValue += val;
    if (b.status === 'sent' || b.status === 'awaiting_approval') sentCount += 1;
    if (b.status === 'approved') {
      approvedCount += 1;
      approvedRevenue += val;
      approvedBudgetIds.add(b.id);
    }
    if (b.status === 'rejected') rejectedCount += 1;
    if (b.status === 'converted') {
      convertedCount += 1;
      totalConvertedValue += val;
      approvedRevenue += val;
      approvedBudgetIds.add(b.id);
    }
  }

  let approvedExpenses = 0;
  let expensesCount = 0;
  for (const exp of expenses) {
    if (!approvedBudgetIds.has(exp.budgetId)) continue;
    const amt = Number.isFinite(exp.amount) && exp.amount > 0 ? exp.amount : 0;
    approvedExpenses += amt;
    expensesCount += 1;
  }

  approvedRevenue = Math.round(approvedRevenue * 100) / 100;
  approvedExpenses = Math.round(approvedExpenses * 100) / 100;
  const approvedNetProfit = Math.round((approvedRevenue - approvedExpenses) * 100) / 100;
  const averageMarginPercent =
    approvedRevenue > 0 ? Math.round((approvedNetProfit / approvedRevenue) * 1000) / 10 : 0;

  return {
    totalCount: budgets.length,
    sentCount,
    approvedCount,
    rejectedCount,
    convertedCount,
    totalProposedValue: Math.round(totalProposedValue * 100) / 100,
    totalConvertedValue: Math.round(totalConvertedValue * 100) / 100,
    approvedRevenue,
    approvedExpenses,
    approvedNetProfit,
    averageMarginPercent,
    expensesCount,
  };
}

export function buildFreightPayloadFromMovingBudget(params: {
  budget: MovingBudget;
  tenantId: string;
  ownerUid: string;
  nextFreightNumber: number;
  year?: number;
}) {
  const { budget, tenantId, ownerUid, nextFreightNumber } = params;
  if (budget.status === 'converted' || budget.convertedFreightId) {
    throw new Error('Este orçamento de mudança já foi convertido em frete.');
  }

  const year = params.year || new Date().getFullYear();
  const freightCode = `FRT-${year}-${String(nextFreightNumber).padStart(3, '0')}`;
  const originLabel = formatMovingLocationShort(
    budget.originCity,
    budget.originState,
    budget.originAddress
  ).slice(0, 120);
  const destinationLabel = formatMovingLocationShort(
    budget.destinationCity,
    budget.destinationState,
    budget.destinationAddress
  ).slice(0, 120);

  const services: string[] = [];
  if (budget.needsDisassembly) services.push('Desmontagem');
  if (budget.needsAssembly) services.push('Montagem');
  if (budget.needsPacking) services.push('Embalagem');
  if (budget.helpersCount > 0) services.push(`${budget.helpersCount} ajudante(s)`);

  const cargoDescription = [
    `Mudança (${budget.roomsCount} quarto(s), ${budget.boxesCount} caixa(s))`,
    services.length > 0 ? services.join(', ') : '',
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 200);

  const notes = [
    `Convertido do orçamento de mudança ${budget.code} (${MOVING_BUDGET_STATUS_LABELS[budget.status]}).`,
    budget.inventorySummary ? `Itens: ${budget.inventorySummary}` : '',
    budget.notes ? `Obs: ${budget.notes}` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 600);

  const safeValue = Math.max(0, Number(budget.totalValue) || 0);

  return {
    freightCode,
    freightData: {
      tenantId,
      ownerUid,
      code: freightCode,
      clientId: (budget.clientId || '').slice(0, 128),
      clientName: budget.clientName.slice(0, 120),
      vehicleId: '',
      vehiclePlate: '',
      driverName: '',
      origin: originLabel.length >= 2 ? originLabel : 'Origem da Mudança',
      destination: destinationLabel.length >= 2 ? destinationLabel : 'Destino da Mudança',
      distanceKm: 0,
      cargoDescription,
      weightKg: 0,
      freightValue: safeValue,
      totalExpenses: 0,
      netProfit: safeValue,
      paymentMethod: budget.paymentMethod || 'pix',
      paymentStatus: 'pending' as const,
      status: 'scheduled' as const,
      departureDate: budget.movingDate || todayISO(),
      deliveryDate: '',
      notes,
    },
  };
}
