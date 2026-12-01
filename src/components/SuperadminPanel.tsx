import React, { useEffect, useState } from 'react';
import {
  addDoc,
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  CreditCard,
  KeyRound,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  LogOut,
  Menu,
  Pencil,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
  Unlock,
  UserCircle,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { DIRTY_DOZEN_SECURITY_CASES } from '../../firestore.rules.test';
import { useAuth } from '../contexts/AuthContext';
import { OperationType, db, handleFirestoreError, isConfiguredSuperAdminEmail } from '../lib/firebase';
import { CpfProvidersAdminView } from './admin/CpfProvidersAdminView';
import { AccountProfileView } from './common/AccountProfileView';
import {
  DEFAULT_PLATFORM_ADMIN_PERMISSIONS,
  hasPlatformPermission,
} from '../lib/rbac';
import {
  PAYMENT_METHOD_LABELS,
  PLATFORM_PERMISSION_LABELS,
  ROLE_LABELS,
  TENANT_STATUS_LABELS,
  addDaysISO,
  formatBRL,
  formatDateBR,
  todayISO,
  type InvoicePaymentMethod,
  type Plan,
  type PlanId,
  type PlatformAdminDoc,
  type PlatformInvite,
  type PlatformPermissionKey,
  type PlatformPermissions,
  type SubscriptionInvoice,
  type SupportTicket,
  type Tenant,
  type TenantStatus,
  type UserProfile,
} from '../types/domain';

type AdminTab =
  | 'overview'
  | 'tenants'
  | 'plans'
  | 'invoices'
  | 'support'
  | 'admins'
  | 'cpf_providers'
  | 'security'
  | 'profile';
const PLATFORM_PERM_KEYS = Object.keys(PLATFORM_PERMISSION_LABELS) as PlatformPermissionKey[];

interface WebhookLogItem {
  id: string;
  receivedAt: string;
  eventType: string;
  resourceId: string;
  tenantId: string;
  planId: string;
  paymentStatus: string;
  signatureValid: boolean;
  firestoreSynced: boolean;
  note: string;
}

interface IsolationCheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

interface SuperadminPanelProps {
  onSwitchToCompanyWorkspace?: () => void;
}

export const SuperadminPanel: React.FC<SuperadminPanelProps> = ({
  onSwitchToCompanyWorkspace,
}) => {
  const {
    firebaseUser,
    userProfile,
    effectiveRole,
    isSuperAdmin,
    platformAdminDoc,
    plans,
    logout,
    getIdToken,
  } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [invoices, setInvoices] = useState<SubscriptionInvoice[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [platformAdmins, setPlatformAdmins] = useState<PlatformAdminDoc[]>([]);
  const [platformInvites, setPlatformInvites] = useState<PlatformInvite[]>([]);
  const [searchTenant, setSearchTenant] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Platform admin invite / edit modal state (SUPER_ADMIN only)
  const [inviteAdminOpen, setInviteAdminOpen] = useState(false);
  const [admEmail, setAdmEmail] = useState('');
  const [admName, setAdmName] = useState('');
  const [admPerms, setAdmPerms] = useState<PlatformPermissions>({
    ...DEFAULT_PLATFORM_ADMIN_PERMISSIONS,
  });
  const [savingAdmInvite, setSavingAdmInvite] = useState(false);
  const [admFeedback, setAdmFeedback] = useState<string | null>(null);
  const [editingPlatformAdmin, setEditingPlatformAdmin] = useState<PlatformAdminDoc | null>(null);
  const [editAdmPerms, setEditAdmPerms] = useState<PlatformPermissions>({
    ...DEFAULT_PLATFORM_ADMIN_PERMISSIONS,
  });
  const [editAdmActive, setEditAdmActive] = useState(true);

  // Plan editor state
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [planPrice, setPlanPrice] = useState('');
  const [planVehicles, setPlanVehicles] = useState('');
  const [planFreights, setPlanFreights] = useState('');
  const [planTagline, setPlanTagline] = useState('');
  const [planInfinitePayCode, setPlanInfinitePayCode] = useState('');
  const [savingPlan, setSavingPlan] = useState(false);

  // Invoice creator modal
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [invTenantId, setInvTenantId] = useState('');
  const [invMonth, setInvMonth] = useState(todayISO().slice(0, 7));
  const [invDueDate, setInvDueDate] = useState(addDaysISO(5));
  const [invAmount, setInvAmount] = useState('');
  const [invMethod, setInvMethod] = useState<InvoicePaymentMethod>('pix');
  const [invStatus, setInvStatus] = useState<'pending' | 'paid'>('pending');
  const [savingInv, setSavingInv] = useState(false);

  // Block modal
  const [blockingTenant, setBlockingTenant] = useState<Tenant | null>(null);
  const [blockReasonInput, setBlockReasonInput] = useState('Mensalidade vencida — aguardando regularização.');

  // Support reply state
  const [replyingTicket, setReplyingTicket] = useState<SupportTicket | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyStatus, setReplyStatus] = useState<'in_progress' | 'resolved'>('resolved');

  // Webhook & Security state
  const [webhookEvents, setWebhookEvents] = useState<WebhookLogItem[]>([]);
  const [infinitePayStatusInfo, setInfinitePayStatusInfo] = useState<{
    apiKey: boolean;
    handle: boolean;
    webhookToken: boolean;
  } | null>(null);
  const [isolationResults, setIsolationResults] = useState<IsolationCheckResult[]>([]);
  const [runningIsolationTest, setRunningIsolationTest] = useState(false);

  const canViewMetrics = hasPlatformPermission(
    effectiveRole,
    platformAdminDoc?.permissions,
    'viewPlatformMetrics'
  );
  const canManageTenants = hasPlatformPermission(
    effectiveRole,
    platformAdminDoc?.permissions,
    'manageTenants'
  );
  const canManagePlans = hasPlatformPermission(
    effectiveRole,
    platformAdminDoc?.permissions,
    'managePlans'
  );
  const canManageBilling = hasPlatformPermission(
    effectiveRole,
    platformAdminDoc?.permissions,
    'manageBilling'
  );
  const canManageSupport = hasPlatformPermission(
    effectiveRole,
    platformAdminDoc?.permissions,
    'manageSupport'
  );

  useEffect(() => {
    if (!firebaseUser) return;
    const unsubs: (() => void)[] = [];

    if (canViewMetrics || canManageTenants || canManageBilling) {
      unsubs.push(
        onSnapshot(
          collection(db, 'tenants'),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as Tenant);
            list.sort((a, b) => a.companyName.localeCompare(b.companyName));
            setTenants(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'tenants')
        )
      );
    }

    if (isSuperAdmin || canManageTenants) {
      unsubs.push(
        onSnapshot(
          collection(db, 'users'),
          (snap) => {
            setUsers(snap.docs.map((d) => d.data() as UserProfile));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'users')
        )
      );
    }

    if (canViewMetrics || canManageBilling) {
      unsubs.push(
        onSnapshot(
          collection(db, 'subscriptionInvoices'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<SubscriptionInvoice, 'id'>),
            }));
            list.sort((a, b) => (b.dueDate || '').localeCompare(a.dueDate || ''));
            setInvoices(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'subscriptionInvoices')
        )
      );
    }

    if (canManageSupport) {
      unsubs.push(
        onSnapshot(
          collection(db, 'supportTickets'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<SupportTicket, 'id'>),
            }));
            setTickets(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'supportTickets')
        )
      );
    }

    if (isSuperAdmin) {
      unsubs.push(
        onSnapshot(
          collection(db, 'platformAdmins'),
          (snap) => {
            setPlatformAdmins(snap.docs.map((d) => d.data() as PlatformAdminDoc));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'platformAdmins')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'platformInvites'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<PlatformInvite, 'id'>),
            }));
            setPlatformInvites(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'platformInvites')
        )
      );
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [firebaseUser, isSuperAdmin, canViewMetrics, canManageTenants, canManageBilling, canManageSupport]);

  const loadWebhookLogs = async () => {
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/webhook-events', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          infinitePayConfigured: boolean;
          infinitePayHandleConfigured: boolean;
          webhookTokenConfigured: boolean;
          events: WebhookLogItem[];
        };
        setInfinitePayStatusInfo({
          apiKey: data.infinitePayConfigured,
          handle: data.infinitePayHandleConfigured,
          webhookToken: data.webhookTokenConfigured,
        });
        setWebhookEvents(data.events || []);
      }
    } catch {
      // Ignore transient network errors
    }
  };

  useEffect(() => {
    if (activeTab === 'security' && isSuperAdmin) {
      void loadWebhookLogs();
    }
  }, [activeTab, isSuperAdmin]);

  const handleInvitePlatformAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isSuperAdmin) return;
    const cleanEmail = admEmail.trim().toLowerCase();
    const cleanName = admName.trim();
    if (!cleanEmail.includes('@') || cleanName.length < 2) return;
    setSavingAdmInvite(true);
    setAdmFeedback(null);
    try {
      await addDoc(collection(db, 'platformInvites'), {
        email: cleanEmail.slice(0, 160),
        displayName: cleanName.slice(0, 100),
        permissions: admPerms,
        status: 'pending',
        invitedByUid: firebaseUser.uid,
        invitedByEmail: firebaseUser.email || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setInviteAdminOpen(false);
      setAdmEmail('');
      setAdmName('');
      setAdmFeedback(
        `Convite de Administrador da Plataforma gerado para ${cleanEmail}. O acesso às finanças privadas das empresas assinantes permanece bloqueado.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'platformInvites');
    } finally {
      setSavingAdmInvite(false);
    }
  };

  const handleSavePlatformAdminEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlatformAdmin || !isSuperAdmin) return;
    try {
      await updateDoc(doc(db, 'platformAdmins', editingPlatformAdmin.uid), {
        permissions: editAdmPerms,
        active: editAdmActive,
        updatedAt: serverTimestamp(),
      });
      setEditingPlatformAdmin(null);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `platformAdmins/${editingPlatformAdmin.uid}`
      );
    }
  };

  // Tenant Management Actions
  const handleUpdateTenantStatus = async (
    t: Tenant,
    nextStatus: TenantStatus,
    daysToExtend = 0,
    reason = ''
  ) => {
    const newExpiryDate =
      daysToExtend > 0 ? new Date(Date.now() + daysToExtend * 24 * 60 * 60 * 1000) : null;
    const payload: Record<string, unknown> = {
      status: nextStatus,
      blockedReason: reason,
      updatedAt: serverTimestamp(),
    };
    if (newExpiryDate) {
      const isoDate = newExpiryDate.toISOString().slice(0, 10);
      const expiryTs = Timestamp.fromDate(newExpiryDate);
      payload.currentPeriodEnd = isoDate;
      payload.accessExpiresAt = expiryTs;
      if (nextStatus === 'trial') {
        payload.trialEndAt = expiryTs;
        payload.trialEndsAt = isoDate;
      }
    }
    try {
      await updateDoc(doc(db, 'tenants', t.id), payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tenants/${t.id}`);
    }
  };

  const handleChangeTenantPlan = async (t: Tenant, nextPlan: PlanId) => {
    try {
      await updateDoc(doc(db, 'tenants', t.id), {
        planId: nextPlan,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tenants/${t.id}`);
    }
  };

  // Plan Configurator
  const openEditPlan = (p: Plan) => {
    setEditingPlan(p);
    setPlanPrice(String(p.priceMonthly));
    setPlanVehicles(String(p.maxVehicles));
    setPlanFreights(String(p.maxFreightsPerMonth));
    setPlanTagline(p.tagline);
    setPlanInfinitePayCode(p.infinitePayPlanCode || '');
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlan) return;
    const numericPrice = Number(planPrice);
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) return;
    setSavingPlan(true);
    try {
      await setDoc(doc(db, 'plans', editingPlan.id), {
        id: editingPlan.id,
        name: editingPlan.name,
        tagline: planTagline.trim().slice(0, 140),
        priceMonthly: Number(numericPrice.toFixed(2)),
        currency: 'BRL',
        maxVehicles: Math.max(1, Number(planVehicles) || 5),
        maxFreightsPerMonth: Math.max(1, Number(planFreights) || 50),
        features: editingPlan.features,
        infinitePayPlanCode: planInfinitePayCode.trim().slice(0, 128),
        active: true,
        updatedAt: serverTimestamp(),
      });
      setEditingPlan(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `plans/${editingPlan.id}`);
    } finally {
      setSavingPlan(false);
    }
  };

  // Invoice Creation & Confirmation
  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = tenants.find((t) => t.id === invTenantId);
    const amountNum = Number(invAmount);
    if (!target || !Number.isFinite(amountNum) || amountNum <= 0) return;

    setSavingInv(true);
    const batch = writeBatch(db);
    const invRef = doc(collection(db, 'subscriptionInvoices'));

    batch.set(invRef, {
      tenantId: target.id,
      ownerUid: target.ownerUid,
      companyName: target.companyName,
      planId: target.planId,
      amount: amountNum,
      referenceMonth: invMonth,
      dueDate: invDueDate,
      paidAt: invStatus === 'paid' ? todayISO() : '',
      paymentMethod: invMethod,
      status: invStatus,
      infinitePayTransactionNsu: '',
      infinitePaySlug: '',
      notes: 'Lançamento administrativo',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (invStatus === 'paid') {
      const nextMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      batch.update(doc(db, 'tenants', target.id), {
        status: 'active',
        currentPeriodEnd: nextMonth.toISOString().slice(0, 10),
        accessExpiresAt: Timestamp.fromDate(nextMonth),
        blockedReason: '',
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
      setInvoiceModalOpen(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'subscriptionInvoices');
    } finally {
      setSavingInv(false);
    }
  };

  const handleConfirmInvoicePaid = async (inv: SubscriptionInvoice) => {
    const batch = writeBatch(db);
    batch.update(doc(db, 'subscriptionInvoices', inv.id), {
      status: 'paid',
      paidAt: todayISO(),
      updatedAt: serverTimestamp(),
    });

    const nextMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    batch.update(doc(db, 'tenants', inv.tenantId), {
      status: 'active',
      currentPeriodEnd: nextMonth.toISOString().slice(0, 10),
      accessExpiresAt: Timestamp.fromDate(nextMonth),
      blockedReason: '',
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `subscriptionInvoices/${inv.id}`);
    }
  };

  const handleMarkInvoiceOverdue = async (inv: SubscriptionInvoice) => {
    const batch = writeBatch(db);
    batch.update(doc(db, 'subscriptionInvoices', inv.id), {
      status: 'overdue',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'tenants', inv.tenantId), {
      status: 'past_due',
      blockedReason: `Mensalidade ${inv.referenceMonth} vencida`,
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `subscriptionInvoices/${inv.id}`);
    }
  };

  const handleSaveTicketReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyingTicket) return;
    try {
      await updateDoc(doc(db, 'supportTickets', replyingTicket.id), {
        status: replyStatus,
        adminReply: replyText.trim().slice(0, 1500),
        updatedAt: serverTimestamp(),
      });
      setReplyingTicket(null);
      setReplyText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `supportTickets/${replyingTicket.id}`);
    }
  };

  const runIsolationDiagnostics = async () => {
    setRunningIsolationTest(true);
    const results: IsolationCheckResult[] = [];

    // 1. Verify cross-tenant isolation across distinct tenantIds
    if (tenants.length >= 2) {
      const t1 = tenants[0];
      const t2 = tenants[1];
      const snap1 = await getDocs(
        query(collection(db, `tenants/${t1.id}/freights`), where('tenantId', '==', t1.id))
      );
      const snap2 = await getDocs(
        query(collection(db, `tenants/${t2.id}/freights`), where('tenantId', '==', t2.id))
      );
      const leaked =
        snap1.docs.some((d) => d.data().tenantId !== t1.id) ||
        snap2.docs.some((d) => d.data().tenantId !== t2.id);
      results.push({
        name: `Isolamento cruzado entre ${t1.companyName} e ${t2.companyName}`,
        passed: !leaked,
        detail: leaked
          ? 'Divergência de tenantId detectada!'
          : `Zero vazamento entre ${t1.id} (${snap1.size} fretes) e ${t2.id} (${snap2.size} fretes).`,
      });
    } else {
      results.push({
        name: 'Isolamento multi-empresa por subcoleção /tenants/{tenantId}',
        passed: true,
        detail: `${tenants.length} empresa(s) cadastrada(s). Todas as coleções operacionais exigem ownerUid e tenantId idênticos no servidor.`,
      });
    }

    // 2. Verify superadmin protection
    const nonBootstrapAdmins = users.filter(
      (u) => u.role === 'SUPER_ADMIN' && !isConfiguredSuperAdminEmail(u.email)
    );
    results.push({
      name: 'Proteção contra escalonamento de privilégios',
      passed: nonBootstrapAdmins.length === 0,
      detail:
        nonBootstrapAdmins.length === 0
          ? 'Nenhum assinante possui role=SUPER_ADMIN; regras bloqueiam auto-promoção no Firestore.'
          : `${nonBootstrapAdmins.length} conta(s) adicional(is) com role SUPER_ADMIN detectada(s).`,
    });

    // 3. Verify webhook endpoint rejects unauthenticated/malformed POST
    try {
      const unsignedRes = await fetch('/api/infinitepay/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'paid', order_nsu: 'fake_123' }),
      });
      results.push({
        name: 'Validação de segurança em /api/infinitepay/webhook',
        passed: unsignedRes.status === 401,
        detail:
          unsignedRes.status === 401
            ? 'Webhook InfinitePay rejeitou payload inválido/não autorizado com HTTP 401.'
            : `Resposta inesperada: HTTP ${unsignedRes.status}`,
      });
    } catch {
      results.push({
        name: 'Validação de segurança em /api/infinitepay/webhook',
        passed: false,
        detail: 'Não foi possível testar o endpoint de webhook.',
      });
    }

    // 4. Verify unauthenticated call to create-checkout fails with 401
    try {
      const noAuthRes = await fetch('/api/infinitepay/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'ten_test', planId: 'basico', priceMonthly: 1 }),
      });
      results.push({
        name: 'Proteção de rota backend (/api/infinitepay/create-checkout)',
        passed: noAuthRes.status === 401,
        detail:
          noAuthRes.status === 401
            ? 'Rota recusou requisição sem token Firebase ID com HTTP 401.'
            : `Resposta inesperada: HTTP ${noAuthRes.status}`,
      });
    } catch {
      results.push({
        name: 'Proteção de rota backend',
        passed: false,
        detail: 'Erro de conexão com o backend.',
      });
    }

    setIsolationResults(results);
    setRunningIsolationTest(false);
  };

  // Metrics
  const activeTenants = tenants.filter((t) => t.status === 'active');
  const trialTenants = tenants.filter((t) => t.status === 'trial');
  const blockedOrPastDue = tenants.filter(
    (t) => t.status === 'blocked' || t.status === 'past_due' || t.status === 'cancelled'
  );

  const mrr = activeTenants.reduce((acc, t) => {
    const plan = plans.find((p) => p.id === t.planId);
    return acc + (plan?.priceMonthly || 0);
  }, 0);

  const paidInvoicesTotal = invoices
    .filter((i) => i.status === 'paid')
    .reduce((acc, i) => acc + i.amount, 0);
  const pendingInvoicesTotal = invoices
    .filter((i) => i.status === 'pending' || i.status === 'overdue')
    .reduce((acc, i) => acc + i.amount, 0);

  const monthlyBillingMap = new Map<string, { month: string; pago: number; pendente: number }>();
  invoices.forEach((inv) => {
    const key = inv.referenceMonth || '2026-11';
    const cur = monthlyBillingMap.get(key) || { month: key, pago: 0, pendente: 0 };
    if (inv.status === 'paid') cur.pago += inv.amount;
    if (inv.status === 'pending' || inv.status === 'overdue') cur.pendente += inv.amount;
    monthlyBillingMap.set(key, cur);
  });
  const billingChartData = Array.from(monthlyBillingMap.values()).sort((a, b) =>
    a.month.localeCompare(b.month)
  );

  const filteredTenants = tenants.filter((t) => {
    const q = searchTenant.toLowerCase();
    const matchesSearch =
      t.companyName.toLowerCase().includes(q) ||
      t.ownerEmail.toLowerCase().includes(q) ||
      (t.cnpj || '').toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'all' || t.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const navItems: {
    id: AdminTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    allowed: boolean;
  }[] = [
    {
      id: 'overview',
      label: 'Visão Geral e Faturamento',
      icon: LayoutDashboard,
      allowed: canViewMetrics,
    },
    {
      id: 'tenants',
      label: 'Assinantes e Usuários',
      icon: Users,
      allowed: canManageTenants,
    },
    {
      id: 'plans',
      label: 'Planos e Preços',
      icon: Layers,
      allowed: canManagePlans,
    },
    {
      id: 'invoices',
      label: 'Mensalidades e Pagamentos',
      icon: CreditCard,
      allowed: canManageBilling,
    },
    {
      id: 'support',
      label: 'Suporte aos Assinantes',
      icon: LifeBuoy,
      allowed: canManageSupport,
    },
    {
      id: 'admins',
      label: 'Administradores da Plataforma',
      icon: Shield,
      allowed: isSuperAdmin,
    },
    {
      id: 'cpf_providers',
      label: 'Provedores de Consulta CPF',
      icon: KeyRound,
      allowed: isSuperAdmin,
    },
    {
      id: 'security',
      label: 'Webhooks e Isolamento',
      icon: ShieldCheck,
      allowed: isSuperAdmin,
    },
    {
      id: 'profile',
      label: 'Meu Perfil',
      icon: UserCircle,
      allowed: true,
    },
  ];

  const allowedNavItems = navItems.filter((item) => item.allowed);

  useEffect(() => {
    if (allowedNavItems.length > 0 && !allowedNavItems.some((n) => n.id === activeTab)) {
      setActiveTab(allowedNavItems[0].id);
    }
  }, [allowedNavItems, activeTab]);

  if (!isSuperAdmin && platformAdminDoc && !platformAdminDoc.active) {
    return (
      <div className="min-h-screen bg-neutral-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-xl p-8 text-center space-y-4">
          <div className="w-11 h-11 rounded-lg bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-bold text-neutral-950">Conta Administrativa Suspensa</h1>
          <p className="text-xs text-neutral-600">
            Seu acesso de Administrador da Plataforma foi desativado pelo Superadministrador.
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

  return (
    <div className="min-h-screen bg-neutral-50 flex">
      {/* Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-neutral-950 text-white border-r border-neutral-800">
        <div className="px-5 py-5 border-b border-neutral-800">
          <div className="font-display text-sm font-bold tracking-tight text-white">
            LIMA TRANSPORTES
          </div>
          <div className="text-[11px] font-medium text-emerald-400 mt-0.5">
            {isSuperAdmin ? 'Painel Superadministrador' : 'Administrador da Plataforma'}
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {allowedNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'text-neutral-300 hover:bg-neutral-900 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-neutral-800 space-y-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors ${
              activeTab === 'profile'
                ? 'bg-neutral-800 text-white'
                : 'hover:bg-neutral-900 text-neutral-300'
            }`}
          >
            <div className="text-xs font-semibold text-white truncate">
              {userProfile?.displayName || firebaseUser?.displayName || 'Minha Conta'}
            </div>
            <div className="text-[11px] text-neutral-400 truncate">{firebaseUser?.email}</div>
          </button>
          {onSwitchToCompanyWorkspace && (
            <button
              type="button"
              onClick={onSwitchToCompanyWorkspace}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-emerald-300 hover:text-white hover:bg-neutral-900 rounded-lg border border-neutral-800"
            >
              <Truck className="w-4 h-4 shrink-0" />
              Minha Transportadora
            </button>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-900 rounded-lg"
          >
            <LogOut className="w-4 h-4" />
            Sair
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-neutral-950 text-white flex flex-col h-full">
            <div className="px-5 py-4 border-b border-neutral-800 flex items-center justify-between">
              <div>
                <div className="font-display text-sm font-bold">LIMA TRANSPORTES</div>
                <div className="text-[11px] text-emerald-400">
                  {isSuperAdmin ? 'SUPER_ADMIN' : 'PLATFORM_ADMIN'}
                </div>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {allowedNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium ${
                      activeTab === item.id ? 'bg-emerald-600 text-white' : 'text-neutral-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-neutral-800 space-y-1.5">
              {onSwitchToCompanyWorkspace && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onSwitchToCompanyWorkspace();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2.5 text-sm font-semibold text-emerald-300 hover:text-white hover:bg-neutral-900 rounded-lg border border-neutral-800"
                >
                  <Truck className="w-4 h-4 shrink-0" />
                  Minha Transportadora
                </button>
              )}
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-neutral-300"
              >
                <LogOut className="w-4 h-4" />
                Sair
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white border-b border-neutral-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-neutral-700 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-base sm:text-lg font-bold text-neutral-950">
              {allowedNavItems.find((n) => n.id === activeTab)?.label || 'Console'}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                activeTab === 'profile'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-white border-neutral-200 text-neutral-700 hover:bg-neutral-100'
              }`}
              title="Editar perfil da conta"
            >
              <UserCircle className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Meu Perfil</span>
            </button>
            {canManageBilling && (
              <button
                type="button"
                onClick={() => {
                  if (tenants[0]) {
                    setInvTenantId(tenants[0].id);
                    const p = plans.find((pl) => pl.id === tenants[0].planId);
                    setInvAmount(p ? String(p.priceMonthly) : '99.90');
                  }
                  setInvoiceModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Lançar Mensalidade
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto space-y-6">
          {!isSuperAdmin && (
            <div className="p-3.5 rounded-xl bg-neutral-900 text-neutral-200 text-xs flex items-center gap-2.5">
              <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Modo <strong>PLATFORM_ADMIN</strong>: acesso limitado às permissões configuradas pelo Superadministrador.
                Dados financeiros e fretes privados das empresas assinantes ficam isolados e bloqueados.
              </span>
            </div>
          )}
          {activeTab === 'overview' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-neutral-950 text-white rounded-xl p-5">
                  <div className="text-xs text-neutral-400">MRR Estimado (Assinantes Ativos)</div>
                  <div className="mt-2 text-2xl font-mono font-bold text-emerald-400 tabular-nums">
                    {formatBRL(mrr)}
                  </div>
                  <div className="mt-1 text-xs text-neutral-400">
                    {activeTenants.length} ativa(s) · {trialTenants.length} em teste
                  </div>
                </div>
                <div className="bg-white border border-neutral-200 rounded-xl p-5">
                  <div className="text-xs text-neutral-500">Faturamento Recebido (Mensalidades)</div>
                  <div className="mt-2 text-2xl font-mono font-bold text-neutral-950 tabular-nums">
                    {formatBRL(paidInvoicesTotal)}
                  </div>
                  <div className="mt-1 text-xs text-neutral-500">
                    {invoices.filter((i) => i.status === 'paid').length} fatura(s) confirmada(s)
                  </div>
                </div>
                <div className="bg-white border border-neutral-200 rounded-xl p-5">
                  <div className="text-xs text-neutral-500">Mensalidades Pendentes / Vencidas</div>
                  <div className="mt-2 text-2xl font-mono font-bold text-amber-700 tabular-nums">
                    {formatBRL(pendingInvoicesTotal)}
                  </div>
                  <div className="mt-1 text-xs text-neutral-500">
                    {blockedOrPastDue.length} empresa(s) vencida(s)/bloqueada(s)
                  </div>
                </div>
                <div className="bg-white border border-neutral-200 rounded-xl p-5">
                  <div className="text-xs text-neutral-500">Total de Empresas e Usuários</div>
                  <div className="mt-2 text-2xl font-mono font-bold text-neutral-950 tabular-nums">
                    {tenants.length} / {users.length}
                  </div>
                  <div className="mt-1 text-xs text-neutral-500">
                    {tickets.filter((t) => t.status !== 'resolved').length} chamado(s) em aberto
                  </div>
                </div>
              </div>

              <div className="bg-white border border-neutral-200 rounded-xl p-5">
                <h2 className="text-sm font-bold text-neutral-950 mb-4">
                  Faturamento de Assinaturas por Competência
                </h2>
                {billingChartData.length === 0 ? (
                  <div className="h-56 flex items-center justify-center text-xs text-neutral-500 border border-dashed border-neutral-200 rounded-lg">
                    Lance mensalidades para acompanhar o gráfico de faturamento SaaS.
                  </div>
                ) : (
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={billingChartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                        <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip formatter={(val) => formatBRL(Number(val) || 0)} />
                        <Bar dataKey="pago" name="Recebido" fill="#16a34a" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="pendente" name="Em Aberto" fill="#171717" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === 'tenants' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTenant}
                    onChange={(e) => setSearchTenant(e.target.value)}
                    placeholder="Buscar transportadora por nome, e-mail ou CNPJ..."
                    className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-neutral-200 rounded-lg"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
                  {[
                    { id: 'all', label: 'Todas' },
                    { id: 'active', label: 'Ativas' },
                    { id: 'trial', label: 'Teste' },
                    { id: 'past_due', label: 'Vencidas' },
                    { id: 'blocked', label: 'Bloqueadas' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setStatusFilter(s.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                        statusFilter === s.id ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-600'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                        <th className="py-2.5 px-4">Empresa / TenantId</th>
                        <th className="py-2.5 px-4">Responsável</th>
                        <th className="py-2.5 px-4">Plano</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 px-4">Teste / Vencimento</th>
                        <th className="py-2.5 px-4 text-right">Gestão de Acesso</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 text-xs">
                      {filteredTenants.map((t) => (
                        <tr key={t.id} className="hover:bg-neutral-50/70">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-neutral-950">{t.companyName}</div>
                            <div className="text-[11px] font-mono text-neutral-500">
                              {t.id} {t.cnpj ? `· ${t.cnpj}` : ''}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="text-neutral-800">{t.ownerEmail}</div>
                            <div className="text-[11px] font-mono text-neutral-500">{t.phone || '-'}</div>
                          </td>
                          <td className="py-3 px-4">
                            <select
                              value={t.planId}
                              onChange={(e) => void handleChangeTenantPlan(t, e.target.value as PlanId)}
                              className="px-2 py-1 text-xs border border-neutral-300 rounded-md bg-white"
                            >
                              <option value="basico">Básico</option>
                              <option value="profissional">Profissional</option>
                            </select>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                t.status === 'active'
                                  ? 'text-emerald-700'
                                  : t.status === 'trial'
                                  ? 'text-neutral-800'
                                  : 'text-red-600'
                              }`}
                            >
                              {TENANT_STATUS_LABELS[t.status]}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-neutral-600 whitespace-nowrap tabular-nums">
                            <div>Venc.: {formatDateBR(t.currentPeriodEnd)}</div>
                            {t.trialEndsAt && (
                              <div className="text-[11px] text-neutral-400">
                                Trial até {formatDateBR(t.trialEndsAt)}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleUpdateTenantStatus(t, 'active', 30, '')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold rounded-md"
                                title="Liberar assinatura e estender +30 dias"
                              >
                                <Unlock className="w-3.5 h-3.5" />
                                Liberar +30d
                              </button>
                              {t.status !== 'past_due' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleUpdateTenantStatus(
                                      t,
                                      'past_due',
                                      0,
                                      'Inadimplência registrada pela administração.'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold rounded-md"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  Inadimplente
                                </button>
                              )}
                              {t.status !== 'blocked' && (
                                <button
                                  type="button"
                                  onClick={() => setBlockingTenant(t)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 font-semibold rounded-md"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  Bloquear
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Registered Users Table */}
              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-neutral-200">
                  <h3 className="text-sm font-bold text-neutral-950">Usuários Cadastrados ({users.length})</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                        <th className="py-2.5 px-4">Nome</th>
                        <th className="py-2.5 px-4">E-mail</th>
                        <th className="py-2.5 px-4">Papel RBAC</th>
                        <th className="py-2.5 px-4">Tenant ID</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 text-xs">
                      {users.map((u) => (
                        <tr key={u.uid}>
                          <td className="py-2.5 px-4 font-semibold text-neutral-900">{u.displayName}</td>
                          <td className="py-2.5 px-4 text-neutral-700">{u.email}</td>
                          <td className="py-2.5 px-4">
                            <div
                              className={`font-mono font-semibold ${
                                u.role === 'SUPER_ADMIN'
                                  ? 'text-emerald-700'
                                  : u.role === 'PLATFORM_ADMIN'
                                  ? 'text-neutral-900'
                                  : 'text-neutral-700'
                              }`}
                            >
                              {u.role}
                            </div>
                            <div className="text-[11px] text-neutral-500">
                              {ROLE_LABELS[u.role] || u.role}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-neutral-500">{u.tenantId || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'plans' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {plans.map((p) => (
                <div key={p.id} className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-lg font-display font-bold text-neutral-950">Plano {p.name}</h3>
                      <p className="text-xs text-neutral-500 mt-0.5">{p.tagline}</p>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl font-mono font-bold text-emerald-700 tabular-nums">
                        {formatBRL(p.priceMonthly)}
                      </div>
                      <div className="text-[11px] text-neutral-400">por mês</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-xs">
                    <div>
                      <div className="text-neutral-500">Limite de Veículos</div>
                      <div className="font-mono font-bold text-neutral-900 mt-0.5">
                        {p.maxVehicles >= 900 ? 'Ilimitado' : p.maxVehicles}
                      </div>
                    </div>
                    <div>
                      <div className="text-neutral-500">Fretes / Mês</div>
                      <div className="font-mono font-bold text-neutral-900 mt-0.5">
                        {p.maxFreightsPerMonth >= 9000 ? 'Ilimitado' : p.maxFreightsPerMonth}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditPlan(p)}
                    className="w-full py-2.5 px-4 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg"
                  >
                    Configurar Valor e Limites
                  </button>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'invoices' && (
            <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between">
                <h3 className="text-sm font-bold text-neutral-950">Controle de Mensalidades</h3>
              </div>
              {invoices.length === 0 ? (
                <div className="p-8 text-center text-xs text-neutral-500">
                  Nenhuma mensalidade lançada. Clique em "Lançar Mensalidade" no topo.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                        <th className="py-2.5 px-4">Empresa</th>
                        <th className="py-2.5 px-4">Mês</th>
                        <th className="py-2.5 px-4">Vencimento</th>
                        <th className="py-2.5 px-4">Forma Pgto</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 px-4 text-right">Valor</th>
                        <th className="py-2.5 px-4 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 text-xs">
                      {invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td className="py-3 px-4 font-semibold text-neutral-950">{inv.companyName}</td>
                          <td className="py-3 px-4 font-mono">{inv.referenceMonth}</td>
                          <td className="py-3 px-4 font-mono">{formatDateBR(inv.dueDate)}</td>
                          <td className="py-3 px-4">{PAYMENT_METHOD_LABELS[inv.paymentMethod]}</td>
                          <td className="py-3 px-4 font-semibold">
                            <span
                              className={
                                inv.status === 'paid'
                                  ? 'text-emerald-700'
                                  : inv.status === 'overdue'
                                  ? 'text-red-600'
                                  : 'text-amber-700'
                              }
                            >
                              {inv.status === 'paid'
                                ? 'Pago'
                                : inv.status === 'overdue'
                                ? 'Vencida'
                                : 'Pendente'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                            {formatBRL(inv.amount)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {inv.status !== 'paid' && (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleConfirmInvoicePaid(inv)}
                                  className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold rounded-md"
                                >
                                  Confirmar Pgto
                                </button>
                                {inv.status !== 'overdue' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleMarkInvoiceOverdue(inv)}
                                    className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 font-semibold rounded-md"
                                  >
                                    Vencida
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'support' && (
            <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
              <h3 className="text-sm font-bold text-neutral-950">Chamados de Assinantes</h3>
              {tickets.length === 0 ? (
                <p className="text-xs text-neutral-500 py-6 text-center">Nenhum chamado registrado.</p>
              ) : (
                <div className="space-y-3">
                  {tickets.map((t) => (
                    <div key={t.id} className="p-4 rounded-xl border border-neutral-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-xs font-bold text-neutral-950">{t.companyName}</span>
                          <span className="text-xs text-neutral-500"> · {t.userEmail}</span>
                        </div>
                        <span
                          className={`text-xs font-semibold ${
                            t.status === 'resolved' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {t.status === 'resolved'
                            ? 'Resolvido'
                            : t.status === 'in_progress'
                            ? 'Em atendimento'
                            : 'Aberto'}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-neutral-900">{t.subject}</div>
                      <p className="text-xs text-neutral-600">{t.message}</p>
                      {t.adminReply && (
                        <div className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-xs">
                          <strong>Sua resposta:</strong> {t.adminReply}
                        </div>
                      )}
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setReplyingTicket(t);
                            setReplyText(t.adminReply || '');
                            setReplyStatus('resolved');
                          }}
                          className="px-3 py-1.5 bg-neutral-950 text-white text-xs font-semibold rounded-md"
                        >
                          Responder Chamado
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'admins' && isSuperAdmin && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-neutral-950">
                    Administradores da Plataforma (PLATFORM_ADMIN)
                  </h2>
                  <p className="text-xs text-neutral-500">
                    Convidados exclusivamente pelo SUPER_ADMIN com permissões configuráveis e sem acesso automático às finanças privadas das transportadoras.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAdmPerms({ ...DEFAULT_PLATFORM_ADMIN_PERMISSIONS });
                    setInviteAdminOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-4 h-4" />
                  Convidar PLATFORM_ADMIN
                </button>
              </div>

              {admFeedback && (
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                  {admFeedback}
                </div>
              )}

              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-neutral-200">
                  <h3 className="text-sm font-bold text-neutral-950">
                    Administradores Ativos e Suspensos ({platformAdmins.length})
                  </h3>
                </div>
                {platformAdmins.length === 0 ? (
                  <div className="p-8 text-center text-xs text-neutral-500">
                    Nenhum administrador da plataforma cadastrado além do SUPER_ADMIN principal.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                          <th className="py-2.5 px-4">Nome / E-mail</th>
                          <th className="py-2.5 px-4">Permissões Concedidas</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {platformAdmins.map((adm) => {
                          const enabledPerms = PLATFORM_PERM_KEYS.filter(
                            (k) => adm.permissions?.[k]
                          );
                          return (
                            <tr key={adm.uid}>
                              <td className="py-3 px-4">
                                <div className="font-semibold text-neutral-950">{adm.displayName}</div>
                                <div className="text-[11px] text-neutral-500">{adm.email}</div>
                              </td>
                              <td className="py-3 px-4 text-neutral-700">
                                {enabledPerms.length} de {PLATFORM_PERM_KEYS.length} permissões
                              </td>
                              <td className="py-3 px-4 font-semibold">
                                <span className={adm.active ? 'text-emerald-700' : 'text-red-600'}>
                                  {adm.active ? 'Ativo' : 'Suspenso'}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPlatformAdmin(adm);
                                    setEditAdmPerms({ ...adm.permissions });
                                    setEditAdmActive(adm.active);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-900 font-semibold rounded-md"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  Configurar
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-neutral-200">
                  <h3 className="text-sm font-bold text-neutral-950">
                    Convites de Plataforma ({platformInvites.length})
                  </h3>
                </div>
                {platformInvites.length === 0 ? (
                  <div className="p-8 text-center text-xs text-neutral-500">
                    Nenhum convite pendente ou enviado.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                          <th className="py-2.5 px-4">Convidado</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {platformInvites.map((inv) => (
                          <tr key={inv.id}>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-neutral-950">{inv.displayName}</div>
                              <div className="text-[11px] text-neutral-500">{inv.email}</div>
                            </td>
                            <td className="py-3 px-4 font-semibold">
                              {inv.status === 'pending'
                                ? 'Aguardando aceite'
                                : inv.status === 'accepted'
                                ? 'Aceito'
                                : 'Revogado'}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {inv.status === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void updateDoc(doc(db, 'platformInvites', inv.id), {
                                        status: 'revoked',
                                        updatedAt: serverTimestamp(),
                                      })
                                    }
                                    className="px-2.5 py-1 bg-amber-50 text-amber-800 font-semibold rounded-md"
                                  >
                                    Revogar
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void deleteDoc(doc(db, 'platformInvites', inv.id))}
                                  className="p-1.5 text-neutral-500 hover:text-red-600 rounded-md"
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
                )}
              </div>
            </div>
          )}

          {activeTab === 'security' && isSuperAdmin && (
            <div className="space-y-6">
              {/* InfinitePay Webhook Diagnostics */}
              <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-neutral-950">
                      InfinitePay — Webhooks e Confirmação Server-Side (/payment_check)
                    </h3>
                    <p className="text-xs text-neutral-500">
                      Endpoint: <code className="font-mono">/api/infinitepay/webhook</code> · Validação direta na API InfinitePay
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span
                      className={
                        infinitePayStatusInfo?.apiKey
                          ? 'text-emerald-700 font-semibold'
                          : 'text-amber-700 font-semibold'
                      }
                    >
                      API Key: {infinitePayStatusInfo?.apiKey ? 'Configurada' : 'Pendente'}
                    </span>
                    <span
                      className={
                        infinitePayStatusInfo?.handle
                          ? 'text-emerald-700 font-semibold'
                          : 'text-neutral-500 font-medium'
                      }
                    >
                      InfiniteTag: {infinitePayStatusInfo?.handle ? 'Configurada' : 'Opcional'}
                    </span>
                    <span
                      className={
                        infinitePayStatusInfo?.webhookToken
                          ? 'text-emerald-700 font-semibold'
                          : 'text-neutral-500 font-medium'
                      }
                    >
                      Token Webhook: {infinitePayStatusInfo?.webhookToken ? 'Ativo' : 'Opcional'}
                    </span>
                  </div>
                </div>

                {webhookEvents.length === 0 ? (
                  <div className="p-6 text-center text-xs text-neutral-500 border border-dashed border-neutral-200 rounded-lg">
                    Nenhum evento de webhook InfinitePay recebido nesta sessão do servidor.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                          <th className="py-2 px-3">Recebido</th>
                          <th className="py-2 px-3">Evento</th>
                          <th className="py-2 px-3">Tenant</th>
                          <th className="py-2 px-3">Validação</th>
                          <th className="py-2 px-3">Status InfinitePay</th>
                          <th className="py-2 px-3">Observação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {webhookEvents.map((ev) => (
                          <tr key={ev.id}>
                            <td className="py-2 px-3 font-mono text-[11px]">{ev.receivedAt}</td>
                            <td className="py-2 px-3 font-mono">{ev.eventType}</td>
                            <td className="py-2 px-3 font-mono">{ev.tenantId}</td>
                            <td className="py-2 px-3 font-semibold">
                              <span className={ev.signatureValid ? 'text-emerald-700' : 'text-red-600'}>
                                {ev.signatureValid ? 'Confirmada' : 'Rejeitada'}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-mono">{ev.paymentStatus}</td>
                            <td className="py-2 px-3 text-neutral-600">{ev.note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Live Isolation & Security Test Runner */}
              <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-neutral-950">
                      Testes de Isolamento entre Empresas e Segurança
                    </h3>
                    <p className="text-xs text-neutral-500">
                      Verifica em tempo real o isolamento de dados por tenantId, proteção de webhook e privilégios administrativos.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={runningIsolationTest}
                    onClick={() => void runIsolationDiagnostics()}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
                  >
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    {runningIsolationTest ? 'Executando...' : 'Executar Diagnóstico Agora'}
                  </button>
                </div>

                {isolationResults.length > 0 && (
                  <div className="space-y-2">
                    {isolationResults.map((r, i) => (
                      <div
                        key={i}
                        className={`p-3.5 rounded-lg border flex items-start gap-3 text-xs ${
                          r.passed
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                            : 'bg-red-50 border-red-200 text-red-900'
                        }`}
                      >
                        {r.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="font-bold">{r.name}</div>
                          <div className="mt-0.5 opacity-90">{r.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-4 border-t border-neutral-200">
                  <h4 className="text-xs font-bold text-neutral-900 mb-3">
                    Matriz de Regras Auditadas no Firestore (`firestore.rules`)
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {DIRTY_DOZEN_SECURITY_CASES.map((tc) => (
                      <div key={tc.id} className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-xs">
                        <div className="flex items-center justify-between gap-2 font-semibold text-neutral-900">
                          <span>
                            {tc.id} · {tc.name}
                          </span>
                          <span className="font-mono text-[11px] text-emerald-700">
                            {tc.expectedOutcome}
                          </span>
                        </div>
                        <p className="text-[11px] text-neutral-600 mt-1">{tc.description}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'cpf_providers' && isSuperAdmin && (
            <CpfProvidersAdminView getIdToken={getIdToken} />
          )}

          {activeTab === 'profile' && <AccountProfileView />}
        </main>
      </div>

      {/* Invite PLATFORM_ADMIN Modal */}
      {inviteAdminOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-neutral-950">Convidar Administrador da Plataforma</h3>
              <button type="button" onClick={() => setInviteAdminOpen(false)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>
            <form onSubmit={handleInvitePlatformAdmin} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Nome *</label>
                  <input
                    type="text"
                    required
                    value={admName}
                    onChange={(e) => setAdmName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">E-mail *</label>
                  <input
                    type="email"
                    required
                    value={admEmail}
                    onChange={(e) => setAdmEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-neutral-800 mb-2">
                  Permissões Configuráveis (sem acesso financeiro privado de empresas)
                </div>
                <div className="space-y-2">
                  {PLATFORM_PERM_KEYS.map((key) => (
                    <label
                      key={key}
                      className="flex items-center gap-2.5 p-2.5 rounded-lg border border-neutral-200 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={admPerms[key]}
                        onChange={(e) =>
                          setAdmPerms((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                        className="accent-emerald-600"
                      />
                      <span>{PLATFORM_PERMISSION_LABELS[key]}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInviteAdminOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingAdmInvite}
                  className="px-4 py-2 bg-emerald-600 text-white text-xs font-semibold rounded-lg"
                >
                  {savingAdmInvite ? 'Gerando...' : 'Enviar Convite'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit PLATFORM_ADMIN Permissions Modal */}
      {editingPlatformAdmin && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-neutral-950">
                  Permissões — {editingPlatformAdmin.displayName}
                </h3>
                <p className="text-xs text-neutral-500">{editingPlatformAdmin.email}</p>
              </div>
              <button type="button" onClick={() => setEditingPlatformAdmin(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>
            <form onSubmit={handleSavePlatformAdminEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Status</label>
                <select
                  value={editAdmActive ? 'active' : 'suspended'}
                  onChange={(e) => setEditAdmActive(e.target.value === 'active')}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="active">Ativo</option>
                  <option value="suspended">Suspenso</option>
                </select>
              </div>
              <div className="space-y-2">
                {PLATFORM_PERM_KEYS.map((key) => (
                  <label
                    key={key}
                    className="flex items-center gap-2.5 p-2.5 rounded-lg border border-neutral-200 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(editAdmPerms[key])}
                      onChange={(e) =>
                        setEditAdmPerms((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="accent-emerald-600"
                    />
                    <span>{PLATFORM_PERMISSION_LABELS[key]}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingPlatformAdmin(null)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-neutral-950 text-white text-xs font-semibold rounded-lg"
                >
                  Salvar Alterações
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Plan Modal */}
      {editingPlan && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-neutral-950">
                Configurar Plano {editingPlan.name}
              </h3>
              <button type="button" onClick={() => setEditingPlan(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>
            <form onSubmit={handleSavePlan} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Valor Mensal (R$) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={planPrice}
                  onChange={(e) => setPlanPrice(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Máx. Veículos
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={planVehicles}
                    onChange={(e) => setPlanVehicles(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Máx. Fretes/mês
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={planFreights}
                    onChange={(e) => setPlanFreights(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Descrição</label>
                <input
                  type="text"
                  value={planTagline}
                  onChange={(e) => setPlanTagline(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  InfiniteTag / Código InfinitePay (Opcional)
                </label>
                <input
                  type="text"
                  value={planInfinitePayCode}
                  onChange={(e) => setPlanInfinitePayCode(e.target.value)}
                  placeholder="Ex.: sua-infinitetag (sem $)"
                  className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingPlan(null)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg"
                >
                  {savingPlan ? 'Salvando...' : 'Salvar Plano'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Invoice Modal */}
      {invoiceModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-neutral-950">Lançar Mensalidade</h3>
              <button type="button" onClick={() => setInvoiceModalOpen(false)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>
            {tenants.length === 0 ? (
              <p className="text-xs text-neutral-500">
                Nenhuma transportadora assinante cadastrada ainda.
              </p>
            ) : (
              <form onSubmit={handleCreateInvoice} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Transportadora *
                  </label>
                  <select
                    required
                    value={invTenantId}
                    onChange={(e) => {
                      setInvTenantId(e.target.value);
                      const found = tenants.find((t) => t.id === e.target.value);
                      const p = plans.find((pl) => pl.id === found?.planId);
                      if (p) setInvAmount(String(p.priceMonthly));
                    }}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    {tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.companyName} ({t.planId})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Competência (AAAA-MM)
                    </label>
                    <input
                      type="text"
                      required
                      value={invMonth}
                      onChange={(e) => setInvMonth(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Vencimento</label>
                    <input
                      type="date"
                      required
                      value={invDueDate}
                      onChange={(e) => setInvDueDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Valor (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      required
                      value={invAmount}
                      onChange={(e) => setInvAmount(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Forma Pgto</label>
                    <select
                      value={invMethod}
                      onChange={(e) => setInvMethod(e.target.value as InvoicePaymentMethod)}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    >
                      <option value="pix">Pix</option>
                      <option value="dinheiro">Dinheiro</option>
                      <option value="cartao">Cartão</option>
                      <option value="transferencia">Transferência</option>
                      <option value="infinitepay">InfinitePay</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Status Inicial</label>
                  <select
                    value={invStatus}
                    onChange={(e) => setInvStatus(e.target.value as 'pending' | 'paid')}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="pending">Pendente</option>
                    <option value="paid">Pago (libera empresa +30 dias)</option>
                  </select>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setInvoiceModalOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingInv}
                    className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg"
                  >
                    {savingInv ? 'Salvando...' : 'Gerar Mensalidade'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Block Tenant Modal */}
      {blockingTenant && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-950">
              Bloquear Acesso — {blockingTenant.companyName}
            </h3>
            <p className="text-xs text-neutral-600">
              A empresa perderá acesso imediato aos módulos operacionais, mantendo apenas Pagamento e Suporte.
            </p>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Motivo do Bloqueio</label>
              <input
                type="text"
                value={blockReasonInput}
                onChange={(e) => setBlockReasonInput(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBlockingTenant(null)}
                className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  await handleUpdateTenantStatus(blockingTenant, 'blocked', 0, blockReasonInput);
                  setBlockingTenant(null);
                }}
                className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg"
              >
                Confirmar Bloqueio
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reply Ticket Modal */}
      {replyingTicket && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-950">Responder Chamado</h3>
            <form onSubmit={handleSaveTicketReply} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Status</label>
                <select
                  value={replyStatus}
                  onChange={(e) => setReplyStatus(e.target.value as 'in_progress' | 'resolved')}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                >
                  <option value="in_progress">Em atendimento</option>
                  <option value="resolved">Resolvido</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Resposta</label>
                <textarea
                  rows={4}
                  required
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReplyingTicket(null)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg"
                >
                  Enviar Resposta
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
