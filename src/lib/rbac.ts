import type {
  CompanyModuleKey,
  CompanyPermissions,
  PlatformPermissionKey,
  PlatformPermissions,
  Tenant,
  TenantMember,
  UserRole,
} from '../types/domain';

export const TRIAL_DURATION_DAYS = 7;

export const FULL_COMPANY_PERMISSIONS: CompanyPermissions = {
  dashboard: true,
  clients: true,
  vehicles: true,
  freights: true,
  quotes: true,
  financial: true,
  reports: true,
  team: true,
  billing: true,
};

export const DEFAULT_COMPANY_ADMIN_PERMISSIONS: CompanyPermissions = {
  dashboard: true,
  clients: true,
  vehicles: true,
  freights: true,
  quotes: true,
  financial: true,
  reports: true,
  team: false,
  billing: false,
};

export const DEFAULT_EMPLOYEE_PERMISSIONS: CompanyPermissions = {
  dashboard: true,
  clients: true,
  vehicles: true,
  freights: true,
  quotes: true,
  financial: false,
  reports: false,
  team: false,
  billing: false,
};

export const FULL_PLATFORM_PERMISSIONS: PlatformPermissions = {
  viewPlatformMetrics: true,
  manageTenants: true,
  managePlans: true,
  manageBilling: true,
  manageSupport: true,
};

export const DEFAULT_PLATFORM_ADMIN_PERMISSIONS: PlatformPermissions = {
  viewPlatformMetrics: true,
  manageTenants: true,
  managePlans: false,
  manageBilling: true,
  manageSupport: true,
};

export function computeServerTrialWindow(nowMs: number = Date.now()): {
  trialStartMs: number;
  trialEndMs: number;
  trialEndsAtISO: string;
} {
  const trialStartMs = nowMs;
  const trialEndMs = nowMs + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;
  return {
    trialStartMs,
    trialEndMs,
    trialEndsAtISO: new Date(trialEndMs).toISOString().slice(0, 10),
  };
}

export function isPublicRegistrationRoleAllowed(role: UserRole): boolean {
  return role === 'COMPANY_OWNER';
}

export function canAccessPlatformConsole(role: UserRole): boolean {
  return role === 'SUPER_ADMIN' || role === 'PLATFORM_ADMIN';
}

/**
 * PLATFORM_ADMIN does NOT have automatic access to private operational/financial data of subscriber companies.
 */
export function canAccessTenantPrivateFinances(
  role: UserRole,
  userTenantId: string,
  targetTenantId: string
): boolean {
  if (!targetTenantId) return false;
  if (role === 'SUPER_ADMIN') return true;
  if (role === 'PLATFORM_ADMIN') return false;
  return userTenantId === targetTenantId;
}

export function hasPlatformPermission(
  role: UserRole,
  permissions: Partial<PlatformPermissions> | null | undefined,
  key: PlatformPermissionKey
): boolean {
  if (role === 'SUPER_ADMIN') return true;
  if (role !== 'PLATFORM_ADMIN') return false;
  return Boolean(permissions?.[key]);
}

export function hasCompanyModuleAccess(params: {
  role: UserRole;
  member: TenantMember | null | undefined;
  userTenantId: string;
  targetTenantId: string;
  module: CompanyModuleKey;
  currentUid?: string;
  tenantOwnerUid?: string;
}): boolean {
  const { role, member, userTenantId, targetTenantId, module, currentUid, tenantOwnerUid } = params;
  if (role === 'SUPER_ADMIN') return true;
  if (role === 'PLATFORM_ADMIN') return false;
  if (!targetTenantId || !userTenantId || userTenantId !== targetTenantId) return false;

  if (role === 'COMPANY_OWNER') {
    if (currentUid && tenantOwnerUid) {
      if (currentUid === tenantOwnerUid) return true;
      return Boolean(
        member &&
          member.active &&
          member.tenantId === targetTenantId &&
          (member.role === 'COMPANY_OWNER' || member.permissions?.[module])
      );
    }
    return true;
  }
  if (!member || !member.active || member.tenantId !== targetTenantId) return false;

  return Boolean(member.permissions?.[module]);
}

export interface SubscriptionEvaluation {
  isOperational: boolean;
  isBlocked: boolean;
  reason: string;
  daysRemaining: number;
}

export function hasServerSubscriptionTimestamps(
  tenant: Pick<Tenant, 'status' | 'trialEndAt' | 'accessExpiresAt'> | null | undefined
): boolean {
  if (!tenant) return false;
  const hasTrialTs = Boolean(
    tenant.trialEndAt && typeof tenant.trialEndAt.toMillis === 'function'
  );
  const hasAccessTs = Boolean(
    tenant.accessExpiresAt && typeof tenant.accessExpiresAt.toMillis === 'function'
  );
  if (tenant.status === 'trial') return hasTrialTs || hasAccessTs;
  if (tenant.status === 'active') return hasAccessTs;
  return false;
}

export function evaluateTenantSubscription(
  tenant: (Pick<
    Tenant,
    'status' | 'trialEndAt' | 'accessExpiresAt' | 'blockedReason' | 'currentPeriodEnd'
  > & { trialEndsAt?: string }) | null,
  nowMs: number = Date.now()
): SubscriptionEvaluation {
  if (!tenant) {
    return {
      isOperational: false,
      isBlocked: true,
      reason: 'Empresa não localizada.',
      daysRemaining: 0,
    };
  }

  if (tenant.status === 'blocked') {
    return {
      isOperational: false,
      isBlocked: true,
      reason: tenant.blockedReason || 'Acesso bloqueado pela administração da plataforma.',
      daysRemaining: 0,
    };
  }

  if (tenant.status === 'past_due') {
    return {
      isOperational: false,
      isBlocked: true,
      reason:
        tenant.blockedReason ||
        'Assinatura vencida por inadimplência. Regularize o pagamento para liberar os módulos operacionais.',
      daysRemaining: 0,
    };
  }

  if (tenant.status === 'cancelled') {
    return {
      isOperational: false,
      isBlocked: true,
      reason: 'Assinatura cancelada. Escolha um plano para reativar os módulos.',
      daysRemaining: 0,
    };
  }

  const readTimestampMs = (ts?: { toMillis?: () => number } | null): number => {
    if (ts && typeof ts.toMillis === 'function') {
      return ts.toMillis();
    }
    return 0;
  };

  if (tenant.status === 'trial') {
    let trialEndMs = Math.max(
      readTimestampMs(tenant.trialEndAt),
      readTimestampMs(tenant.accessExpiresAt)
    );
    if (trialEndMs <= 0 && tenant.trialEndsAt) {
      const parsed = Date.parse(`${tenant.trialEndsAt.slice(0, 10)}T23:59:59Z`);
      if (Number.isFinite(parsed)) trialEndMs = parsed;
    }
    const diffMs = trialEndMs - nowMs;
    if (trialEndMs <= 0 || diffMs <= 0) {
      return {
        isOperational: false,
        isBlocked: true,
        reason:
          'Seu período de teste grátis de 7 dias expirou. Assine um plano para liberar os módulos operacionais.',
        daysRemaining: 0,
      };
    }
    const daysRemaining = Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
    return {
      isOperational: true,
      isBlocked: false,
      reason: '',
      daysRemaining,
    };
  }

  // status === 'active'
  let activeEndMs = readTimestampMs(tenant.accessExpiresAt);
  if (activeEndMs <= 0 && tenant.currentPeriodEnd) {
    const parsed = Date.parse(`${tenant.currentPeriodEnd.slice(0, 10)}T23:59:59Z`);
    if (Number.isFinite(parsed)) activeEndMs = parsed;
  }
  if (activeEndMs <= 0 || activeEndMs <= nowMs) {
    return {
      isOperational: false,
      isBlocked: true,
      reason:
        'Sua assinatura mensal venceu. Efetue o pagamento para continuar utilizando os módulos.',
      daysRemaining: 0,
    };
  }

  const daysRemaining = Math.max(0, Math.ceil((activeEndMs - nowMs) / (24 * 60 * 60 * 1000)));
  return {
    isOperational: true,
    isBlocked: false,
    reason: '',
    daysRemaining,
  };
}

export type AppViewDestination =
  | 'loading'
  | 'login'
  | 'cadastro'
  | 'verify_email'
  | 'platform_console'
  | 'subscriber_workspace'
  | 'pending_invites';

export function isSignupRoutePath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return normalized === '/cadastro' || normalized === '/criar-conta';
}

export function resolveAppDestination(params: {
  pathname: string;
  authLoading: boolean;
  profileLoading: boolean;
  tenantLoading: boolean;
  provisioningTenant?: boolean;
  isAuthenticated: boolean;
  emailVerified: boolean;
  effectiveRole: UserRole;
  hasTenant: boolean;
  hasPendingInvites?: boolean;
}): { destination: AppViewDestination; redirectToPath: string | null } {
  const onSignupRoute = isSignupRoutePath(params.pathname);

  if (params.authLoading) {
    return { destination: 'loading', redirectToPath: null };
  }

  if (!params.isAuthenticated) {
    return {
      destination: onSignupRoute ? 'cadastro' : 'login',
      redirectToPath: null,
    };
  }

  if (!params.emailVerified) {
    return { destination: 'verify_email', redirectToPath: null };
  }

  if (params.profileLoading || params.tenantLoading || params.provisioningTenant) {
    return { destination: 'loading', redirectToPath: null };
  }

  if (canAccessPlatformConsole(params.effectiveRole)) {
    return {
      destination: 'platform_console',
      redirectToPath: onSignupRoute ? '/' : null,
    };
  }

  if (params.hasTenant) {
    return {
      destination: 'subscriber_workspace',
      redirectToPath: onSignupRoute ? '/' : null,
    };
  }

  if (onSignupRoute) {
    return { destination: 'cadastro', redirectToPath: null };
  }

  if (params.hasPendingInvites) {
    return { destination: 'pending_invites', redirectToPath: null };
  }

  // On '/', verified users without a company auto-provision directly into the Dashboard.
  return { destination: 'loading', redirectToPath: null };
}


