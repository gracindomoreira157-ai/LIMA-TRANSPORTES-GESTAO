import React, { useCallback, useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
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
    tenant,
  } = useAuth();

  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');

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

  const { destination, redirectToPath } = resolveAppDestination({
    pathname,
    authLoading,
    profileLoading,
    tenantLoading,
    isAuthenticated: Boolean(firebaseUser),
    emailVerified: Boolean(firebaseUser?.emailVerified),
    effectiveRole,
    hasTenant: Boolean(tenant),
  });

  useEffect(() => {
    if (redirectToPath && pathname !== redirectToPath) {
      navigate(redirectToPath, { replace: true });
    }
  }, [redirectToPath, pathname, navigate]);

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
          Verificando sessão, empresa e permissões de acesso...
        </p>
      </div>
    );
  }

  if (destination === 'platform_console') {
    return <SuperadminPanel />;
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
