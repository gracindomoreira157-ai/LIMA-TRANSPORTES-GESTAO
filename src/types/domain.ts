import type { Timestamp } from 'firebase/firestore';

export type PaymentMethod = 'pix' | 'dinheiro' | 'cartao' | 'transferencia';
export type InvoicePaymentMethod = PaymentMethod | 'infinitepay' | 'mercadopago';
export type PlanId = 'basico' | 'profissional';
export type TenantStatus = 'trial' | 'active' | 'past_due' | 'blocked' | 'cancelled';

export type UserRole =
  | 'SUPER_ADMIN'
  | 'PLATFORM_ADMIN'
  | 'COMPANY_OWNER'
  | 'COMPANY_ADMIN'
  | 'EMPLOYEE';

export type CompanyMemberRole = 'COMPANY_OWNER' | 'COMPANY_ADMIN' | 'EMPLOYEE';

export type CompanyModuleKey =
  | 'dashboard'
  | 'clients'
  | 'vehicles'
  | 'freights'
  | 'quotes'
  | 'financial'
  | 'reports'
  | 'team'
  | 'billing';

export type CompanyPermissions = Record<CompanyModuleKey, boolean>;

export type PlatformPermissionKey =
  | 'viewPlatformMetrics'
  | 'manageTenants'
  | 'managePlans'
  | 'manageBilling'
  | 'manageSupport';

export type PlatformPermissions = Record<PlatformPermissionKey, boolean>;

export interface Plan {
  id: PlanId;
  name: string;
  tagline: string;
  priceMonthly: number;
  currency: 'BRL';
  maxVehicles: number;
  maxFreightsPerMonth: number;
  features: string[];
  infinitePayPlanCode?: string;
  mpPreapprovalPlanId?: string;
  active: boolean;
  updatedAt?: Timestamp;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  role: UserRole;
  tenantId: string;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PlatformAdminDoc {
  uid: string;
  email: string;
  displayName: string;
  permissions: PlatformPermissions;
  active: boolean;
  invitedByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PlatformInvite {
  id: string;
  email: string;
  displayName: string;
  permissions: PlatformPermissions;
  status: 'pending' | 'accepted' | 'revoked';
  invitedByUid: string;
  invitedByEmail: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TenantMember {
  uid: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: CompanyMemberRole;
  permissions: CompanyPermissions;
  active: boolean;
  inviteId?: string;
  invitedByUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CompanyInvite {
  id: string;
  tenantId: string;
  companyName: string;
  email: string;
  displayName: string;
  role: 'COMPANY_ADMIN' | 'EMPLOYEE';
  permissions: CompanyPermissions;
  status: 'pending' | 'accepted' | 'revoked';
  invitedByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Tenant {
  id: string;
  ownerUid: string;
  ownerEmail: string;
  companyName: string;
  cnpj?: string;
  phone?: string;
  city?: string;
  state?: string;
  logoDataUrl?: string;
  planId: PlanId;
  status: TenantStatus;
  trialStartAt?: Timestamp;
  trialEndAt?: Timestamp;
  trialEndsAt: string;
  currentPeriodEnd: string;
  accessExpiresAt?: Timestamp;
  blockedReason?: string;
  infinitePayOrderNsu?: string;
  infinitePaySlug?: string;
  infinitePayStatus?: string;
  mpPreapprovalId?: string;
  mpStatus?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Client {
  id: string;
  tenantId: string;
  ownerUid: string;
  name: string;
  document?: string;
  phone?: string;
  email?: string;
  city?: string;
  state?: string;
  address?: string;
  notes?: string;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type VehicleType = 'Truck' | 'Carreta' | 'Bitrem' | 'VUC' | 'Toco' | 'Utilitário' | 'Moto';
export type VehicleStatus = 'available' | 'in_transit' | 'maintenance';

export interface Vehicle {
  id: string;
  tenantId: string;
  ownerUid: string;
  plate: string;
  model: string;
  brand?: string;
  year?: number;
  type: VehicleType;
  driverName?: string;
  driverPhone?: string;
  capacityKg?: number;
  status: VehicleStatus;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type FreightStatus = 'scheduled' | 'in_transit' | 'delivered' | 'cancelled';
export type FreightPaymentStatus = 'pending' | 'partial' | 'paid';

export interface Freight {
  id: string;
  tenantId: string;
  ownerUid: string;
  code: string;
  clientId?: string;
  clientName: string;
  vehicleId?: string;
  vehiclePlate?: string;
  driverName?: string;
  origin: string;
  destination: string;
  distanceKm?: number;
  cargoDescription?: string;
  weightKg?: number;
  freightValue: number;
  totalExpenses: number;
  netProfit: number;
  paymentMethod: PaymentMethod;
  paymentStatus: FreightPaymentStatus;
  status: FreightStatus;
  departureDate: string;
  deliveryDate?: string;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type FreightExpenseCategory =
  | 'combustivel'
  | 'pedagio'
  | 'manutencao'
  | 'diaria_motorista'
  | 'alimentacao'
  | 'outros';

export interface FreightExpense {
  id: string;
  tenantId: string;
  ownerUid: string;
  freightId: string;
  freightCode: string;
  category: FreightExpenseCategory;
  description: string;
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type QuoteStatus = 'draft' | 'sent' | 'approved' | 'rejected' | 'converted';

export interface Quote {
  id: string;
  tenantId: string;
  ownerUid: string;
  code: string;
  clientId?: string;
  clientName: string;
  clientPhone?: string;
  origin: string;
  destination: string;
  distanceKm?: number;
  cargoDescription?: string;
  weightKg?: number;
  estimatedCost?: number;
  freightPrice: number;
  paymentMethod: PaymentMethod;
  validUntil: string;
  status: QuoteStatus;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type MovingPropertyType = 'casa' | 'apartamento' | 'comercial';

export type MovingBudgetStatus =
  | 'draft'
  | 'sent'
  | 'awaiting_approval'
  | 'approved'
  | 'rejected'
  | 'converted';

export interface MovingBudget {
  id: string;
  tenantId: string;
  ownerUid: string;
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
  roomsCount: number;
  boxesCount: number;
  helpersCount: number;
  needsDisassembly: boolean;
  needsAssembly: boolean;
  needsPacking: boolean;
  inventorySummary: string;
  notes: string;
  transportValue: number;
  helpersValue: number;
  packingValue: number;
  assemblyValue: number;
  stairsValue: number;
  tollsValue: number;
  otherCostsValue: number;
  discountValue: number;
  totalValue: number;
  convertedFreightId?: string;
  convertedFreightCode?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type MovingBudgetExpenseCategory =
  | 'ajudantes'
  | 'combustivel'
  | 'embalagem'
  | 'pedagio'
  | 'alimentacao'
  | 'montagem'
  | 'manutencao'
  | 'outros';

export interface MovingBudgetExpense {
  id: string;
  tenantId: string;
  ownerUid: string;
  budgetId: string;
  budgetCode: string;
  category: MovingBudgetExpenseCategory;
  description: string;
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type RevenueCategory = 'frete' | 'servico_extra' | 'outros';

export interface Revenue {
  id: string;
  tenantId: string;
  ownerUid: string;
  description: string;
  clientId?: string;
  clientName?: string;
  freightId?: string;
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  category: RevenueCategory;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type GeneralExpenseCategory =
  | 'aluguel'
  | 'salarios'
  | 'impostos'
  | 'seguro'
  | 'manutencao_frota'
  | 'administrativo'
  | 'outros';

export interface GeneralExpense {
  id: string;
  tenantId: string;
  ownerUid: string;
  description: string;
  category: GeneralExpenseCategory;
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  status: 'paid' | 'pending';
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ReceivableStatus = 'pending' | 'paid' | 'overdue';

export interface Receivable {
  id: string;
  tenantId: string;
  ownerUid: string;
  description: string;
  clientId?: string;
  clientName: string;
  freightId?: string;
  freightCode?: string;
  amount: number;
  dueDate: string;
  paidDate?: string;
  paymentMethod: PaymentMethod;
  status: ReceivableStatus;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SubscriptionInvoice {
  id: string;
  tenantId: string;
  ownerUid: string;
  companyName: string;
  planId: PlanId;
  amount: number;
  referenceMonth: string;
  dueDate: string;
  paidAt?: string;
  paymentMethod: InvoicePaymentMethod;
  status: 'pending' | 'paid' | 'overdue' | 'cancelled';
  infinitePayTransactionNsu?: string;
  infinitePaySlug?: string;
  mpPaymentId?: string;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SupportTicket {
  id: string;
  tenantId: string;
  ownerUid: string;
  companyName: string;
  userEmail: string;
  subject: string;
  message: string;
  priority: 'normal' | 'urgent';
  status: 'open' | 'in_progress' | 'resolved';
  adminReply?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Administrador',
  PLATFORM_ADMIN: 'Administrador da Plataforma',
  COMPANY_OWNER: 'Proprietário da Empresa',
  COMPANY_ADMIN: 'Administrador da Empresa',
  EMPLOYEE: 'Funcionário',
};

export const COMPANY_MODULE_LABELS: Record<CompanyModuleKey, string> = {
  dashboard: 'Dashboard',
  clients: 'Clientes',
  vehicles: 'Veículos',
  freights: 'Fretes e Despesas de Viagem',
  quotes: 'Orçamentos e PDF',
  financial: 'Financeiro (Receitas, Despesas, Contas a Receber)',
  reports: 'Relatórios de Lucro',
  team: 'Equipe e Permissões',
  billing: 'Planos, Pagamento e Suporte',
};

export const PLATFORM_PERMISSION_LABELS: Record<PlatformPermissionKey, string> = {
  viewPlatformMetrics: 'Visualizar métricas e faturamento SaaS',
  manageTenants: 'Gerenciar empresas, vencimentos e bloqueios',
  managePlans: 'Configurar planos e preços',
  manageBilling: 'Gerenciar mensalidades e confirmar pagamentos',
  manageSupport: 'Responder chamados de suporte',
};

export const PAYMENT_METHOD_LABELS: Record<InvoicePaymentMethod, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  transferencia: 'Transferência',
  infinitepay: 'InfinitePay',
  mercadopago: 'Mercado Pago (Legado)',
};

export const FREIGHT_STATUS_LABELS: Record<FreightStatus, string> = {
  scheduled: 'Agendado',
  in_transit: 'Em trânsito',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
};

export const FREIGHT_PAYMENT_STATUS_LABELS: Record<FreightPaymentStatus, string> = {
  pending: 'Pendente',
  partial: 'Parcial',
  paid: 'Pago',
};

export const FREIGHT_EXPENSE_CATEGORY_LABELS: Record<FreightExpenseCategory, string> = {
  combustivel: 'Combustível',
  pedagio: 'Pedágio',
  manutencao: 'Manutenção',
  diaria_motorista: 'Diária Motorista',
  alimentacao: 'Alimentação',
  outros: 'Outros',
};

export const GENERAL_EXPENSE_CATEGORY_LABELS: Record<GeneralExpenseCategory, string> = {
  aluguel: 'Aluguel / Pátio',
  salarios: 'Salários / Pró-labore',
  impostos: 'Impostos / Guias',
  seguro: 'Seguro da Frota',
  manutencao_frota: 'Manutenção Preventiva',
  administrativo: 'Administrativo',
  outros: 'Outros',
};

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: 'Rascunho',
  sent: 'Enviado',
  approved: 'Aprovado',
  rejected: 'Recusado',
  converted: 'Convertido em Frete',
};

export const MOVING_PROPERTY_TYPE_LABELS: Record<MovingPropertyType, string> = {
  casa: 'Casa',
  apartamento: 'Apartamento',
  comercial: 'Comercial',
};

export const MOVING_BUDGET_STATUS_LABELS: Record<MovingBudgetStatus, string> = {
  draft: 'Em elaboração',
  sent: 'Enviado ao cliente',
  awaiting_approval: 'Aguardando aprovação',
  approved: 'Aprovado',
  rejected: 'Recusado',
  converted: 'Convertido em frete',
};

export const MOVING_BUDGET_EXPENSE_CATEGORY_LABELS: Record<MovingBudgetExpenseCategory, string> = {
  ajudantes: 'Ajudantes / Chapa',
  combustivel: 'Combustível',
  embalagem: 'Material de Embalagem',
  pedagio: 'Pedágio',
  alimentacao: 'Alimentação',
  montagem: 'Montagem / Desmontagem',
  manutencao: 'Manutenção / Veículo',
  outros: 'Outros',
};

export const VEHICLE_STATUS_LABELS: Record<VehicleStatus, string> = {
  available: 'Disponível',
  in_transit: 'Em viagem',
  maintenance: 'Manutenção',
};

export const TENANT_STATUS_LABELS: Record<TenantStatus, string> = {
  trial: 'Teste Grátis (7 dias)',
  active: 'Ativa',
  past_due: 'Vencida / Inadimplente',
  blocked: 'Bloqueada',
  cancelled: 'Cancelada',
};

export function formatBRL(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(safe);
}

export function formatDateBR(isoDate?: string): string {
  if (!isoDate) return '-';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function abbreviateAddress(raw: string, maxLen = 24): string {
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
}

