import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Truck } from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SubscriberWorkspace } from './components/SubscriberWorkspace';
import { SuperadminPanel } from './components/SuperadminPanel';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { resolveAppDestination } from './lib/rbac';

const AppRouter: React.FC = () => {
  const {
    firebaseUser,
    effectiveRole,
    authLoading,
    profileLoading,
    tenantLoading,
    invitesLoaded,
    autoProvisioning,
    autoProvisionError,
    retryAutoProvision,
    tenant,
    pendingPlatformInvites,
    pendingCompanyInvites,
    logout,
  } = useAuth();

  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');
  const [adminViewCompany, setAdminViewCompany] = useState(false);

  useEffect(() => {
    const handlePopState = () => {
      setPathname(window.location.pathname || '/');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    const target = to.startsWith('/') ? to : `/${to}`;
    if (window.location.pathname !== target) {
      if (options?.replace) {
        window.history.replaceState({}, '', target);
      } else {
        window.history.pushState({}, '', target);
      }
      setPathname(target);
    }
  }, []);

  const hasPendingInvites =
    pendingPlatformInvites.length > 0 || pendingCompanyInvites.length > 0;

  const { destination, redirectToPath } = resolveAppDestination({
    pathname,
    authLoading,
    profileLoading,
    tenantLoading: tenantLoading || (Boolean(firebaseUser?.emailVerified) && !invitesLoaded),
    provisioningTenant: autoProvisioning,
    isAuthenticated: Boolean(firebaseUser),
    emailVerified: Boolean(firebaseUser?.emailVerified),
    effectiveRole,
    hasTenant: Boolean(tenant),
    hasPendingInvites,
  });

  useEffect(() => {
    if (redirectToPath && pathname !== redirectToPath) {
      navigate(redirectToPath, { replace: true });
    }
  }, [redirectToPath, pathname, navigate]);

  if (autoProvisionError && !tenant && firebaseUser?.emailVerified) {
    return (
      <div className="min-h-screen bg-neutral-950 text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white text-neutral-950 border border-neutral-200 rounded-xl p-6 space-y-4">
          <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
            <Truck className="w-5 h-5" />
          </div>
          <h1 className="text-base font-bold">Não foi possível abrir o painel</h1>
          <p className="text-xs text-neutral-600 leading-relaxed">{autoProvisionError}</p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={retryAutoProvision}
              className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg"
            >
              Tentar novamente
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="py-2.5 px-4 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-medium rounded-lg"
            >
              Sair
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (destination === 'loading') {
    return (
      <div className="min-h-screen bg-neutral-950 text-white flex flex-col items-center justify-center p-6">
        <div className="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center mb-4 animate-pulse">
          <Truck className="w-6 h-6" />
        </div>
        <div className="font-display text-base font-bold tracking-tight">
          LIMA TRANSPORTES GESTÃO
        </div>
        <p className="text-xs text-neutral-400 mt-1.5">
          {autoProvisioning
            ? 'Preparando o painel da sua transportadora...'
            : 'Verificando sessão, empresa e permissões de acesso...'}
        </p>
      </div>
    );
  }

  if (destination === 'platform_console') {
    if (adminViewCompany && tenant) {
      return (
        <div className="min-h-screen flex flex-col">
          <div className="bg-neutral-950 text-white px-4 py-2 border-b border-neutral-800 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-2 font-medium text-neutral-300">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              Modo Transportadora ({tenant.companyName})
            </span>
            <button
              type="button"
              onClick={() => setAdminViewCompany(false)}
              className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-md transition-colors"
            >
              Voltar ao Painel Superadmin
            </button>
          </div>
          <div className="flex-1">
            <SubscriberWorkspace />
          </div>
        </div>
      );
    }
    return (
      <SuperadminPanel
        onSwitchToCompanyWorkspace={tenant ? () => setAdminViewCompany(true) : undefined}
      />
    );
  }

  if (destination === 'subscriber_workspace') {
    return <SubscriberWorkspace />;
  }

  return <AuthScreen viewMode={destination} onNavigate={(path) => navigate(path)} />;
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </ErrorBoundary>
  );
}
