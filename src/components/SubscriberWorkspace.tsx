import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  BarChart3,
  Calculator,
  CreditCard,
  FileText,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Truck,
  UserCircle,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { OperationType, db, handleFirestoreError } from '../lib/firebase';
import { hasCompanyLogo } from '../lib/companyLogo';
import { hasCompanyModuleAccess } from '../lib/rbac';
import {
  ROLE_LABELS,
  TENANT_STATUS_LABELS,
  type Client,
  type CompanyModuleKey,
  type Freight,
  type FreightExpense,
  type GeneralExpense,
  type MovingBudget,
  type MovingBudgetExpense,
  type Quote,
  type Receivable,
  type Revenue,
  type Vehicle,
} from '../types/domain';
import { BillingSupportView } from './subscriber/BillingSupportView';
import { ClientsView } from './subscriber/ClientsView';
import { DashboardView } from './subscriber/DashboardView';
import { FinancialView } from './subscriber/FinancialView';
import { FreightsView } from './subscriber/FreightsView';
import { MovingBudgetsView } from './subscriber/MovingBudgetsView';
import { QuotesView } from './subscriber/QuotesView';
import { ReportsView } from './subscriber/ReportsView';
import { AccountProfileView } from './common/AccountProfileView';
import { TeamView } from './subscriber/TeamView';
import { VehiclesView } from './subscriber/VehiclesView';

type SubscriberTab =
  | 'dashboard'
  | 'clientes'
  | 'veiculos'
  | 'fretes'
  | 'orcamentos'
  | 'orcamentos-mudancas'
  | 'financeiro'
  | 'relatorios'
  | 'equipe'
  | 'assinatura'
  | 'perfil';

const NAV_ITEMS: {
  id: SubscriberTab;
  moduleKey: CompanyModuleKey;
  label: string;
  icon: React.FC<{ className?: string }>;
  operational: boolean;
}[] = [
  { id: 'dashboard', moduleKey: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, operational: true },
  { id: 'clientes', moduleKey: 'clients', label: 'Clientes', icon: Users, operational: true },
  { id: 'veiculos', moduleKey: 'vehicles', label: 'Veículos', icon: Truck, operational: true },
  { id: 'fretes', moduleKey: 'freights', label: 'Fretes', icon: Truck, operational: true },
  { id: 'orcamentos', moduleKey: 'quotes', label: 'Orçamentos', icon: FileText, operational: true },
  { id: 'orcamentos-mudancas', moduleKey: 'quotes', label: 'Orçamentos de Mudanças', icon: Calculator, operational: true },
  { id: 'financeiro', moduleKey: 'financial', label: 'Financeiro', icon: Wallet, operational: true },
  { id: 'relatorios', moduleKey: 'reports', label: 'Relatórios de Lucro', icon: BarChart3, operational: true },
  { id: 'equipe', moduleKey: 'team', label: 'Equipe e Permissões', icon: UserCog, operational: true },
  { id: 'assinatura', moduleKey: 'billing', label: 'Planos, Pagamento e Suporte', icon: CreditCard, operational: false },
  { id: 'perfil', moduleKey: 'billing', label: 'Meu Perfil', icon: UserCircle, operational: false },
];

export const SubscriberWorkspace: React.FC = () => {
  const {
    firebaseUser,
    userProfile,
    effectiveRole,
    tenant,
    tenantMember,
    plans,
    isSubscriptionBlocked,
    subscriptionBlockReason,
    trialDaysRemaining,
    logout,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<SubscriberTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [clients, setClients] = useState<Client[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [freights, setFreights] = useState<Freight[]>([]);
  const [freightExpenses, setFreightExpenses] = useState<FreightExpense[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [movingBudgets, setMovingBudgets] = useState<MovingBudget[]>([]);
  const [movingBudgetExpenses, setMovingBudgetExpenses] = useState<MovingBudgetExpense[]>([]);
  const [revenues, setRevenues] = useState<Revenue[]>([]);
  const [generalExpenses, setGeneralExpenses] = useState<GeneralExpense[]>([]);
  const [receivables, setReceivables] = useState<Receivable[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  const canAccessModule = useMemo(() => {
    const resolvedUserTenantId =
      userProfile?.tenantId ||
      (tenant?.ownerUid && firebaseUser?.uid && tenant.ownerUid === firebaseUser.uid
        ? tenant.id
        : tenantMember?.tenantId || '');
    return (moduleKey: CompanyModuleKey) =>
      hasCompanyModuleAccess({
        role: effectiveRole,
        member: tenantMember,
        userTenantId: resolvedUserTenantId,
        targetTenantId: tenant?.id || '',
        module: moduleKey,
        currentUid: firebaseUser?.uid,
        tenantOwnerUid: tenant?.ownerUid,
      });
  }, [effectiveRole, tenantMember, userProfile?.tenantId, tenant?.id, tenant?.ownerUid, firebaseUser?.uid]);

  const visibleNavItems = useMemo(
    () =>
      NAV_ITEMS.filter((item) => {
        if (item.id === 'assinatura' || item.id === 'perfil') return true;
        return canAccessModule(item.moduleKey);
      }),
    [canAccessModule]
  );

  // Enforce route protection when subscription is expired/blocked OR user lacks module permission
  useEffect(() => {
    if (isSubscriptionBlocked) {
      if (activeTab !== 'assinatura' && activeTab !== 'perfil') setActiveTab('assinatura');
      return;
    }
    const currentNav = NAV_ITEMS.find((n) => n.id === activeTab);
    if (
      currentNav &&
      currentNav.id !== 'assinatura' &&
      currentNav.id !== 'perfil' &&
      !canAccessModule(currentNav.moduleKey)
    ) {
      const firstAllowed = visibleNavItems[0]?.id || 'assinatura';
      setActiveTab(firstAllowed);
    }
  }, [isSubscriptionBlocked, activeTab, canAccessModule, visibleNavItems]);

  const allowClients = canAccessModule('clients');
  const allowVehicles = canAccessModule('vehicles');
  const allowFreights = canAccessModule('freights');
  const allowQuotes = canAccessModule('quotes');
  const allowFinancial = canAccessModule('financial');

  // Attach tenant-isolated Firestore listeners ONLY for permitted modules when subscription is operational
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified || !tenant || isSubscriptionBlocked) {
      setDataLoading(false);
      return;
    }

    const tid = tenant.id;
    const makeTenantQuery = (sub: string) =>
      query(collection(db, `tenants/${tid}/${sub}`), where('tenantId', '==', tid));

    const unsubs: (() => void)[] = [];

    if (allowClients) {
      unsubs.push(
        onSnapshot(
          makeTenantQuery('clients'),
          (snap) => {
            const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Client, 'id'>) }));
            rows.sort((a, b) => a.name.localeCompare(b.name));
            setClients(rows);
            setDataLoading(false);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/clients`)
        )
      );
    } else {
      setClients([]);
    }

    if (allowVehicles) {
      unsubs.push(
        onSnapshot(
          makeTenantQuery('vehicles'),
          (snap) => {
            const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }));
            rows.sort((a, b) => a.plate.localeCompare(b.plate));
            setVehicles(rows);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/vehicles`)
        )
      );
    } else {
      setVehicles([]);
    }

    if (allowFreights) {
      unsubs.push(
        onSnapshot(
          makeTenantQuery('freights'),
          (snap) => {
            const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Freight, 'id'>) }));
            rows.sort((a, b) => (b.departureDate || '').localeCompare(a.departureDate || ''));
            setFreights(rows);
            setDataLoading(false);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/freights`)
        )
      );
      unsubs.push(
        onSnapshot(
          makeTenantQuery('freightExpenses'),
          (snap) => {
            const rows = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<FreightExpense, 'id'>),
            }));
            rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            setFreightExpenses(rows);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/freightExpenses`)
        )
      );
    } else {
      setFreights([]);
      setFreightExpenses([]);
    }

    if (allowQuotes) {
      unsubs.push(
        onSnapshot(
          makeTenantQuery('quotes'),
          (snap) => {
            const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Quote, 'id'>) }));
            rows.sort((a, b) => (b.validUntil || '').localeCompare(a.validUntil || ''));
            setQuotes(rows);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/quotes`)
        )
      );
      unsubs.push(
        onSnapshot(
          makeTenantQuery('movingBudgets'),
          (snap) => {
            const rows = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<MovingBudget, 'id'>),
            }));
            rows.sort((a, b) => (b.movingDate || '').localeCompare(a.movingDate || ''));
            setMovingBudgets(rows);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/movingBudgets`)
        )
      );
      unsubs.push(
        onSnapshot(
          makeTenantQuery('movingBudgetExpenses'),
          (snap) => {
            const rows = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<MovingBudgetExpense, 'id'>),
            }));
            rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            setMovingBudgetExpenses(rows);
          },
          (err) =>
            handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/movingBudgetExpenses`)
        )
      );
    } else {
      setQuotes([]);
      setMovingBudgets([]);
      setMovingBudgetExpenses([]);
    }

    if (allowFinancial) {
      unsubs.push(
        onSnapshot(
          makeTenantQuery('revenues'),
          (snap) => {
            const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Revenue, 'id'>) }));
            rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            setRevenues(rows);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/revenues`)
        )
      );
      unsubs.push(
        onSnapshot(
          makeTenantQuery('generalExpenses'),
          (snap) => {
            const rows = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<GeneralExpense, 'id'>),
            }));
            rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            setGeneralExpenses(rows);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/generalExpenses`)
        )
      );
      unsubs.push(
        onSnapshot(
          makeTenantQuery('receivables'),
          (snap) => {
            const rows = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Receivable, 'id'>),
            }));
            rows.sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
            setReceivables(rows);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tid}/receivables`)
        )
      );
    } else {
      setRevenues([]);
      setGeneralExpenses([]);
      setReceivables([]);
    }

    if (!allowClients && !allowFreights) {
      setDataLoading(false);
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [
    firebaseUser,
    tenant,
    isSubscriptionBlocked,
    allowClients,
    allowVehicles,
    allowFreights,
    allowQuotes,
    allowFinancial,
  ]);

  if (!tenant || !firebaseUser) {
    return (
      <div className="min-h-screen bg-neutral-50 flex items-center justify-center p-6">
        <div className="text-sm text-neutral-600">Carregando ambiente da transportadora...</div>
      </div>
    );
  }

  // Suspended team member safeguard
  if (effectiveRole !== 'COMPANY_OWNER' && tenantMember && !tenantMember.active) {
    return (
      <div className="min-h-screen bg-neutral-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-xl p-8 text-center space-y-4">
          <div className="w-11 h-11 rounded-lg bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-bold text-neutral-950">Acesso Suspenso na Empresa</h1>
          <p className="text-xs text-neutral-600 leading-relaxed">
            Seu acesso como colaborador em <strong>{tenant.companyName}</strong> foi desativado pelo administrador da empresa.
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="px-4 py-2 bg-neutral-950 text-white text-xs font-semibold rounded-lg"
          >
            Sair
          </button>
        </div>
      </div>
    );
  }

  const currentPlan = plans.find((p) => p.id === tenant.planId);
  const effectiveTab: SubscriberTab =
    isSubscriptionBlocked && activeTab !== 'perfil' ? 'assinatura' : activeTab;
  const activeNav = NAV_ITEMS.find((n) => n.id === effectiveTab);

  const handleSelectTab = (tab: SubscriberTab, operational: boolean) => {
    if (isSubscriptionBlocked && operational) {
      setActiveTab('assinatura');
      setMobileMenuOpen(false);
      return;
    }
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-neutral-50 flex print:hidden">
      {/* Desktop Sidebar (Jet Black) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-neutral-950 text-white border-r border-neutral-800">
        <div className="px-5 py-5 border-b border-neutral-800 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <Truck className="w-4 h-4" />
          </div>
          <span className="font-display text-sm font-bold tracking-tight truncate">
            LIMA TRANSPORTES
          </span>
        </div>

        <div className="px-5 py-4 border-b border-neutral-900 space-y-1.5">
          <div className="flex items-center gap-2.5 min-w-0">
            {hasCompanyLogo(tenant.logoDataUrl) && (
              <div className="w-8 h-8 rounded-md bg-white p-1 flex items-center justify-center shrink-0">
                <img
                  src={tenant.logoDataUrl}
                  alt={tenant.companyName}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            )}
            <div className="text-xs font-semibold text-white truncate">{tenant.companyName}</div>
          </div>
          <div className="text-[11px] text-neutral-400 truncate">
            Plano {currentPlan?.name || tenant.planId} ·{' '}
            <span className={isSubscriptionBlocked ? 'text-red-400' : 'text-emerald-400'}>
              {TENANT_STATUS_LABELS[tenant.status]}
            </span>
          </div>
          {tenant.status === 'trial' && !isSubscriptionBlocked && (
            <div className="text-[11px] font-mono text-emerald-400 tabular-nums">
              Teste: {trialDaysRemaining} dia(s) restante(s)
            </div>
          )}
          <div className="text-[11px] text-neutral-500 truncate">{ROLE_LABELS[effectiveRole]}</div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const locked = isSubscriptionBlocked && item.operational;
            const active = effectiveTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={locked}
                onClick={() => handleSelectTab(item.id, item.operational)}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : locked
                    ? 'text-neutral-600 cursor-not-allowed'
                    : 'text-neutral-300 hover:bg-neutral-900 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {locked && <Lock className="w-3.5 h-3.5 text-neutral-600 shrink-0" />}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-neutral-800 space-y-1.5">
          <button
            type="button"
            onClick={() => handleSelectTab('perfil', false)}
            className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors ${
              effectiveTab === 'perfil'
                ? 'bg-neutral-800 text-white'
                : 'hover:bg-neutral-900 text-neutral-300'
            }`}
          >
            <div className="text-xs font-semibold text-white truncate">
              {userProfile?.displayName || firebaseUser.displayName || 'Minha Conta'}
            </div>
            <div className="text-[11px] text-neutral-400 truncate">{firebaseUser.email}</div>
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-900 rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sair
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-neutral-950 text-white flex flex-col h-full">
            <div className="px-5 py-4 border-b border-neutral-800 flex items-center justify-between">
              <span className="font-display text-sm font-bold">LIMA TRANSPORTES</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-neutral-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-5 py-3 border-b border-neutral-900">
              <div className="text-xs font-semibold truncate">{tenant.companyName}</div>
              <div className="text-[11px] text-neutral-400">
                {TENANT_STATUS_LABELS[tenant.status]} · {ROLE_LABELS[effectiveRole]}
              </div>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const locked = isSubscriptionBlocked && item.operational;
                const active = effectiveTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={locked}
                    onClick={() => handleSelectTab(item.id, item.operational)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-3 rounded-lg text-sm font-medium ${
                      active
                        ? 'bg-emerald-600 text-white'
                        : locked
                        ? 'text-neutral-600'
                        : 'text-neutral-300 hover:bg-neutral-900'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4" />
                      {item.label}
                    </span>
                    {locked && <Lock className="w-3.5 h-3.5" />}
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-neutral-800">
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-neutral-300 hover:text-white"
              >
                <LogOut className="w-4 h-4" />
                Sair
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white border-b border-neutral-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-neutral-700 hover:bg-neutral-100 rounded-lg"
              aria-label="Abrir menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold text-neutral-950 truncate">
                {activeNav?.label || 'Painel'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden md:inline text-xs text-neutral-500">
              {tenant.companyName} · {currentPlan?.name || tenant.planId}
            </span>
            <button
              type="button"
              onClick={() => handleSelectTab('perfil', false)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                effectiveTab === 'perfil'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-white border-neutral-200 text-neutral-700 hover:bg-neutral-100'
              }`}
              title="Editar perfil da conta"
            >
              <UserCircle className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Meu Perfil</span>
            </button>
            {!isSubscriptionBlocked && allowFreights && effectiveTab !== 'fretes' && (
              <button
                type="button"
                onClick={() => setActiveTab('fretes')}
                className="px-3.5 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
              >
                Novo Frete
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto">
          {dataLoading && !isSubscriptionBlocked ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-24 bg-white border border-neutral-200 rounded-xl animate-pulse" />
                ))}
              </div>
              <div className="h-72 bg-white border border-neutral-200 rounded-xl animate-pulse" />
            </div>
          ) : (
            <>
              {effectiveTab === 'dashboard' && canAccessModule('dashboard') && (
                <DashboardView
                  freights={freights}
                  freightExpenses={freightExpenses}
                  revenues={revenues}
                  generalExpenses={generalExpenses}
                  receivables={receivables}
                  clients={clients}
                  vehicles={vehicles}
                  quotes={quotes}
                  movingBudgets={movingBudgets}
                  movingBudgetExpenses={movingBudgetExpenses}
                  canAccessMovingBudgets={allowQuotes}
                  onNavigate={(t) => setActiveTab(t as SubscriberTab)}
                />
              )}
              {effectiveTab === 'clientes' && allowClients && (
                <ClientsView
                  tenantId={tenant.id}
                  ownerUid={tenant.ownerUid || firebaseUser.uid}
                  clients={clients}
                />
              )}
              {effectiveTab === 'veiculos' && allowVehicles && (
                <VehiclesView
                  tenantId={tenant.id}
                  ownerUid={tenant.ownerUid || firebaseUser.uid}
                  vehicles={vehicles}
                  currentPlan={currentPlan}
                  onUpgradePlan={() => setActiveTab('assinatura')}
                />
              )}
              {effectiveTab === 'fretes' && allowFreights && (
                <FreightsView
                  tenant={tenant}
                  ownerUid={tenant.ownerUid || firebaseUser.uid}
                  freights={freights}
                  freightExpenses={freightExpenses}
                  clients={clients}
                  vehicles={vehicles}
                  currentPlan={currentPlan}
                  canAccessFinancial={allowFinancial}
                  onUpgradePlan={() => setActiveTab('assinatura')}
                />
              )}
              {effectiveTab === 'orcamentos' && allowQuotes && (
                <QuotesView
                  tenant={tenant}
                  ownerUid={tenant.ownerUid || firebaseUser.uid}
                  quotes={quotes}
                  clients={clients}
                  nextFreightNumber={freights.length + 1}
                  onConvertedToFreight={() => setActiveTab('fretes')}
                />
              )}
              {effectiveTab === 'orcamentos-mudancas' && allowQuotes && (
                <MovingBudgetsView
                  tenant={tenant}
                  ownerUid={tenant.ownerUid || firebaseUser.uid}
                  movingBudgets={movingBudgets}
                  movingBudgetExpenses={movingBudgetExpenses}
                  clients={clients}
                  nextFreightNumber={freights.length + 1}
                  canConvertToFreight={allowFreights}
                  onConvertedToFreight={() => setActiveTab('fretes')}
                />
              )}
              {effectiveTab === 'financeiro' && allowFinancial && (
                <FinancialView
                  tenantId={tenant.id}
                  ownerUid={tenant.ownerUid || firebaseUser.uid}
                  revenues={revenues}
                  generalExpenses={generalExpenses}
                  receivables={receivables}
                  clients={clients}
                />
              )}
              {effectiveTab === 'relatorios' && canAccessModule('reports') && (
                <ReportsView
                  freights={freights}
                  revenues={revenues}
                  generalExpenses={generalExpenses}
                />
              )}
              {effectiveTab === 'equipe' && canAccessModule('team') && (
                <TeamView tenant={tenant} currentUid={firebaseUser.uid} />
              )}
              {effectiveTab === 'assinatura' && (
                <BillingSupportView
                  tenant={tenant}
                  plans={plans}
                  isSubscriptionBlocked={isSubscriptionBlocked}
                  blockReason={subscriptionBlockReason}
                  trialDaysRemaining={trialDaysRemaining}
                  canManageBilling={canAccessModule('billing')}
                />
              )}
              {effectiveTab === 'perfil' && <AccountProfileView />}
            </>
          )}
        </main>
      </div>
    </div>
  );
};
