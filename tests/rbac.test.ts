import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_COMPANY_ADMIN_PERMISSIONS,
  DEFAULT_EMPLOYEE_PERMISSIONS,
  DEFAULT_PLATFORM_ADMIN_PERMISSIONS,
  FULL_COMPANY_PERMISSIONS,
  TRIAL_DURATION_DAYS,
  canAccessPlatformConsole,
  canAccessTenantPrivateFinances,
  computeServerTrialWindow,
  evaluateTenantSubscription,
  hasCompanyModuleAccess,
  hasPlatformPermission,
  hasServerSubscriptionTimestamps,
  isPublicRegistrationRoleAllowed,
  isSignupRoutePath,
  resolveAppDestination,
} from '../src/lib/rbac.ts';
import type { TenantMember } from '../src/types/domain.ts';

function fakeTimestamp(ms: number) {
  return {
    toMillis: () => ms,
    toDate: () => new Date(ms),
  } as unknown as NonNullable<import('../src/types/domain.ts').Tenant['trialEndAt']>;
}

test('RBAC: apenas COMPANY_OWNER é permitido em cadastro público', () => {
  assert.equal(isPublicRegistrationRoleAllowed('COMPANY_OWNER'), true);
  assert.equal(isPublicRegistrationRoleAllowed('SUPER_ADMIN'), false);
  assert.equal(isPublicRegistrationRoleAllowed('PLATFORM_ADMIN'), false);
  assert.equal(isPublicRegistrationRoleAllowed('COMPANY_ADMIN'), false);
  assert.equal(isPublicRegistrationRoleAllowed('EMPLOYEE'), false);
});

test('RBAC: acesso ao console administrativo restrito a SUPER_ADMIN e PLATFORM_ADMIN', () => {
  assert.equal(canAccessPlatformConsole('SUPER_ADMIN'), true);
  assert.equal(canAccessPlatformConsole('PLATFORM_ADMIN'), true);
  assert.equal(canAccessPlatformConsole('COMPANY_OWNER'), false);
  assert.equal(canAccessPlatformConsole('COMPANY_ADMIN'), false);
  assert.equal(canAccessPlatformConsole('EMPLOYEE'), false);
});

test('RBAC: PLATFORM_ADMIN respeita permissões configuráveis e NÃO acessa finanças privadas de empresas', () => {
  const customPerms = {
    ...DEFAULT_PLATFORM_ADMIN_PERMISSIONS,
    managePlans: false,
    manageBilling: false,
  };

  assert.equal(hasPlatformPermission('SUPER_ADMIN', null, 'managePlans'), true);
  assert.equal(hasPlatformPermission('PLATFORM_ADMIN', customPerms, 'manageTenants'), true);
  assert.equal(hasPlatformPermission('PLATFORM_ADMIN', customPerms, 'managePlans'), false);
  assert.equal(hasPlatformPermission('PLATFORM_ADMIN', customPerms, 'manageBilling'), false);
  assert.equal(hasPlatformPermission('COMPANY_OWNER', customPerms, 'manageTenants'), false);

  // Isolamento financeiro privado das transportadoras contra PLATFORM_ADMIN
  assert.equal(canAccessTenantPrivateFinances('PLATFORM_ADMIN', '', 'ten_alpha'), false);
  assert.equal(canAccessTenantPrivateFinances('PLATFORM_ADMIN', 'ten_alpha', 'ten_alpha'), false);
  assert.equal(
    hasCompanyModuleAccess({
      role: 'PLATFORM_ADMIN',
      member: null,
      userTenantId: '',
      targetTenantId: 'ten_alpha',
      module: 'financial',
    }),
    false
  );
});

test('Isolamento entre tenants: usuários da empresa A não acessam dados da empresa B', () => {
  const memberAlpha: TenantMember = {
    uid: 'uid_admin_a',
    tenantId: 'ten_alpha',
    email: 'admin@alpha.com',
    displayName: 'Admin Alpha',
    role: 'COMPANY_ADMIN',
    permissions: { ...DEFAULT_COMPANY_ADMIN_PERMISSIONS },
    active: true,
  };

  assert.equal(
    hasCompanyModuleAccess({
      role: 'COMPANY_OWNER',
      member: null,
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_alpha',
      module: 'financial',
    }),
    true
  );

  assert.equal(
    hasCompanyModuleAccess({
      role: 'COMPANY_OWNER',
      member: null,
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_beta',
      module: 'financial',
    }),
    false
  );

  assert.equal(
    hasCompanyModuleAccess({
      role: 'COMPANY_ADMIN',
      member: memberAlpha,
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_beta',
      module: 'freights',
    }),
    false
  );

  assert.equal(canAccessTenantPrivateFinances('COMPANY_OWNER', 'ten_alpha', 'ten_beta'), false);
  assert.equal(canAccessTenantPrivateFinances('COMPANY_OWNER', 'ten_alpha', 'ten_alpha'), true);
});

test('Permissões individuais de COMPANY_ADMIN, EMPLOYEE e membro suspenso', () => {
  const employee: TenantMember = {
    uid: 'uid_emp_1',
    tenantId: 'ten_alpha',
    email: 'func@alpha.com',
    displayName: 'Funcionário Fretes',
    role: 'EMPLOYEE',
    permissions: { ...DEFAULT_EMPLOYEE_PERMISSIONS },
    active: true,
  };

  assert.equal(
    hasCompanyModuleAccess({
      role: 'EMPLOYEE',
      member: employee,
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_alpha',
      module: 'freights',
    }),
    true
  );
  assert.equal(
    hasCompanyModuleAccess({
      role: 'EMPLOYEE',
      member: employee,
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_alpha',
      module: 'financial',
    }),
    false
  );
  assert.equal(
    hasCompanyModuleAccess({
      role: 'EMPLOYEE',
      member: employee,
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_alpha',
      module: 'team',
    }),
    false
  );

  // Membro suspenso perde todo o acesso operacional mesmo com checkboxes marcados
  const suspendedAdmin: TenantMember = {
    ...employee,
    role: 'COMPANY_ADMIN',
    permissions: { ...FULL_COMPANY_PERMISSIONS },
    active: false,
  };
  assert.equal(
    hasCompanyModuleAccess({
      role: 'COMPANY_ADMIN',
      member: suspendedAdmin,
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_alpha',
      module: 'freights',
    }),
    false
  );
});

test('Teste grátis de 7 dias calculado no servidor e bloqueio automático após expiração', () => {
  const startMs = Date.UTC(2026, 10, 1, 12, 0, 0);
  const window = computeServerTrialWindow(startMs);

  assert.equal(window.trialStartMs, startMs);
  assert.equal(window.trialEndMs - window.trialStartMs, TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000);

  const trialTenant = {
    status: 'trial' as const,
    trialEndAt: fakeTimestamp(window.trialEndMs),
    accessExpiresAt: fakeTimestamp(window.trialEndMs),
    currentPeriodEnd: window.trialEndsAtISO,
    blockedReason: '',
  };

  // Dia 3: dentro do período de teste
  const day3 = evaluateTenantSubscription(trialTenant, startMs + 3 * 24 * 60 * 60 * 1000);
  assert.equal(day3.isOperational, true);
  assert.equal(day3.isBlocked, false);
  assert.equal(day3.daysRemaining, 4);

  // Após 7 dias + 1 minuto: teste expirado -> módulos bloqueados
  const afterDay7 = evaluateTenantSubscription(trialTenant, window.trialEndMs + 60_000);
  assert.equal(afterDay7.isOperational, false);
  assert.equal(afterDay7.isBlocked, true);
  assert.equal(afterDay7.daysRemaining, 0);
  assert.match(afterDay7.reason, /7 dias expirou/i);
});

test('Bloqueio por inadimplência, suspensão manual e liberação após pagamento', () => {
  const nowMs = Date.UTC(2026, 10, 15, 12, 0, 0);

  const pastDue = evaluateTenantSubscription(
    {
      status: 'past_due',
      currentPeriodEnd: '2026-11-10',
      blockedReason: 'Mensalidade 2026-11 vencida',
    },
    nowMs
  );
  assert.equal(pastDue.isBlocked, true);
  assert.equal(pastDue.isOperational, false);

  const blocked = evaluateTenantSubscription(
    {
      status: 'blocked',
      currentPeriodEnd: '2026-11-10',
      blockedReason: 'Bloqueio administrativo',
    },
    nowMs
  );
  assert.equal(blocked.isBlocked, true);

  const expiredActive = evaluateTenantSubscription(
    {
      status: 'active',
      accessExpiresAt: fakeTimestamp(nowMs - 1000),
      currentPeriodEnd: '2026-11-14',
    },
    nowMs
  );
  assert.equal(expiredActive.isBlocked, true);

  const paidActive = evaluateTenantSubscription(
    {
      status: 'active',
      accessExpiresAt: fakeTimestamp(nowMs + 30 * 24 * 60 * 60 * 1000),
      currentPeriodEnd: '2026-12-15',
    },
    nowMs
  );
  assert.equal(paidActive.isBlocked, false);
  assert.equal(paidActive.isOperational, true);
});

test('Trial prorrogado por accessExpiresAt, validação de ownerUid e timestamps de servidor', () => {
  const nowMs = Date.UTC(2026, 10, 20, 12, 0, 0);

  // Quando trialEndAt já expirou mas accessExpiresAt foi prorrogado pelo admin, deve permanecer operacional
  const extendedTrial = evaluateTenantSubscription(
    {
      status: 'trial',
      trialEndAt: fakeTimestamp(nowMs - 2 * 24 * 60 * 60 * 1000),
      accessExpiresAt: fakeTimestamp(nowMs + 15 * 24 * 60 * 60 * 1000),
      currentPeriodEnd: '2026-12-05',
    },
    nowMs
  );
  assert.equal(extendedTrial.isOperational, true);
  assert.equal(extendedTrial.isBlocked, false);
  assert.equal(extendedTrial.daysRemaining, 15);

  // Verificação de timestamps exigidos pelas Firestore Rules
  assert.equal(
    hasServerSubscriptionTimestamps({
      status: 'trial',
      trialEndAt: undefined,
      accessExpiresAt: fakeTimestamp(nowMs + 1000),
    }),
    true
  );
  assert.equal(
    hasServerSubscriptionTimestamps({
      status: 'trial',
      trialEndAt: undefined,
      accessExpiresAt: undefined,
    }),
    false
  );
  assert.equal(
    hasServerSubscriptionTimestamps({
      status: 'active',
      trialEndAt: fakeTimestamp(nowMs + 1000),
      accessExpiresAt: undefined,
    }),
    false
  );
  assert.equal(
    hasServerSubscriptionTimestamps({
      status: 'active',
      trialEndAt: undefined,
      accessExpiresAt: fakeTimestamp(nowMs + 1000),
    }),
    true
  );

  // COMPANY_OWNER só tem acesso irrestrito quando currentUid === tenantOwnerUid ou possui member doc ativo
  assert.equal(
    hasCompanyModuleAccess({
      role: 'COMPANY_OWNER',
      member: null,
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_alpha',
      module: 'quotes',
      currentUid: 'owner_uid',
      tenantOwnerUid: 'owner_uid',
    }),
    true
  );

  assert.equal(
    hasCompanyModuleAccess({
      role: 'COMPANY_OWNER',
      member: null,
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_alpha',
      module: 'quotes',
      currentUid: 'other_uid',
      tenantOwnerUid: 'owner_uid',
    }),
    false
  );

  assert.equal(
    hasCompanyModuleAccess({
      role: 'COMPANY_OWNER',
      member: {
        uid: 'other_uid',
        tenantId: 'ten_alpha',
        email: 'socio@alpha.com',
        displayName: 'Sócio Alpha',
        role: 'COMPANY_ADMIN',
        permissions: { ...DEFAULT_COMPANY_ADMIN_PERMISSIONS, quotes: true },
        active: true,
      },
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_alpha',
      module: 'quotes',
      currentUid: 'other_uid',
      tenantOwnerUid: 'owner_uid',
    }),
    true
  );

  assert.equal(
    hasCompanyModuleAccess({
      role: 'COMPANY_OWNER',
      member: {
        uid: 'other_uid',
        tenantId: 'ten_alpha',
        email: 'socio@alpha.com',
        displayName: 'Sócio Alpha',
        role: 'COMPANY_ADMIN',
        permissions: { ...DEFAULT_COMPANY_ADMIN_PERMISSIONS, quotes: false },
        active: true,
      },
      userTenantId: 'ten_alpha',
      targetTenantId: 'ten_alpha',
      module: 'quotes',
      currentUid: 'other_uid',
      tenantOwnerUid: 'owner_uid',
    }),
    false
  );
});

test('Redirecionamento inicial: Login em /, Cadastro apenas em /cadastro ou /criar-conta, e tela de carregamento sem flash', () => {
  assert.equal(isSignupRoutePath('/cadastro'), true);
  assert.equal(isSignupRoutePath('/criar-conta'), true);
  assert.equal(isSignupRoutePath('/'), false);

  // 1. Enquanto verifica sessão (onAuthStateChanged / profile / tenant), sempre exibe loading
  assert.deepEqual(
    resolveAppDestination({
      pathname: '/',
      authLoading: true,
      profileLoading: false,
      tenantLoading: false,
      isAuthenticated: false,
      emailVerified: false,
      effectiveRole: 'COMPANY_OWNER',
      hasTenant: false,
    }),
    { destination: 'loading', redirectToPath: null }
  );

  assert.deepEqual(
    resolveAppDestination({
      pathname: '/cadastro',
      authLoading: false,
      profileLoading: true,
      tenantLoading: true,
      isAuthenticated: true,
      emailVerified: true,
      effectiveRole: 'COMPANY_OWNER',
      hasTenant: false,
    }),
    { destination: 'loading', redirectToPath: null }
  );

  // 2. Não autenticado em '/' vai para Login (nunca para o formulário de cadastro)
  assert.deepEqual(
    resolveAppDestination({
      pathname: '/',
      authLoading: false,
      profileLoading: false,
      tenantLoading: false,
      isAuthenticated: false,
      emailVerified: false,
      effectiveRole: 'COMPANY_OWNER',
      hasTenant: false,
    }),
    { destination: 'login', redirectToPath: null }
  );

  // 3. Não autenticado em '/cadastro' ou '/criar-conta' vai para a página de planos/cadastro
  assert.deepEqual(
    resolveAppDestination({
      pathname: '/cadastro',
      authLoading: false,
      profileLoading: false,
      tenantLoading: false,
      isAuthenticated: false,
      emailVerified: false,
      effectiveRole: 'COMPANY_OWNER',
      hasTenant: false,
    }),
    { destination: 'cadastro', redirectToPath: null }
  );
  assert.deepEqual(
    resolveAppDestination({
      pathname: '/criar-conta',
      authLoading: false,
      profileLoading: false,
      tenantLoading: false,
      isAuthenticated: false,
      emailVerified: false,
      effectiveRole: 'COMPANY_OWNER',
      hasTenant: false,
    }),
    { destination: 'cadastro', redirectToPath: null }
  );

  // 4. Usuário autenticado com empresa vinculada é redirecionado ao painel da empresa
  assert.deepEqual(
    resolveAppDestination({
      pathname: '/cadastro',
      authLoading: false,
      profileLoading: false,
      tenantLoading: false,
      isAuthenticated: true,
      emailVerified: true,
      effectiveRole: 'COMPANY_OWNER',
      hasTenant: true,
    }),
    { destination: 'subscriber_workspace', redirectToPath: '/' }
  );

  // 5. SUPER_ADMIN sempre vai para o painel administrativo geral, nunca para empresa comum
  assert.deepEqual(
    resolveAppDestination({
      pathname: '/cadastro',
      authLoading: false,
      profileLoading: false,
      tenantLoading: false,
      isAuthenticated: true,
      emailVerified: true,
      effectiveRole: 'SUPER_ADMIN',
      hasTenant: false,
    }),
    { destination: 'platform_console', redirectToPath: '/' }
  );

  // 6. PLATFORM_ADMIN vai para o console administrativo conforme permissões
  assert.deepEqual(
    resolveAppDestination({
      pathname: '/',
      authLoading: false,
      profileLoading: false,
      tenantLoading: false,
      isAuthenticated: true,
      emailVerified: true,
      effectiveRole: 'PLATFORM_ADMIN',
      hasTenant: false,
    }),
    { destination: 'platform_console', redirectToPath: null }
  );

  // 7. Usuário autenticado sem empresa em '/' NÃO vê tela de boas-vindas/cadastro; inicia carregamento direto para o painel (ou convites se houver)
  assert.deepEqual(
    resolveAppDestination({
      pathname: '/',
      authLoading: false,
      profileLoading: false,
      tenantLoading: false,
      provisioningTenant: false,
      isAuthenticated: true,
      emailVerified: true,
      effectiveRole: 'COMPANY_OWNER',
      hasTenant: false,
      hasPendingInvites: false,
    }),
    { destination: 'loading', redirectToPath: null }
  );

  assert.deepEqual(
    resolveAppDestination({
      pathname: '/',
      authLoading: false,
      profileLoading: false,
      tenantLoading: false,
      isAuthenticated: true,
      emailVerified: true,
      effectiveRole: 'COMPANY_OWNER',
      hasTenant: false,
      hasPendingInvites: true,
    }),
    { destination: 'pending_invites', redirectToPath: null }
  );

  // 8. Usuário autenticado sem empresa em '/cadastro' vê o formulário de cadastro de transportadora
  assert.deepEqual(
    resolveAppDestination({
      pathname: '/cadastro',
      authLoading: false,
      profileLoading: false,
      tenantLoading: false,
      isAuthenticated: true,
      emailVerified: true,
      effectiveRole: 'COMPANY_OWNER',
      hasTenant: false,
    }),
    { destination: 'cadastro', redirectToPath: null }
  );
});


