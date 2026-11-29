import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  KeyRound,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  Truck,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ROLE_LABELS, formatBRL, type PlanId } from '../types/domain';

export type AuthScreenViewMode = 'login' | 'cadastro' | 'verify_email' | 'account_welcome';

interface AuthScreenProps {
  viewMode: AuthScreenViewMode;
  onNavigate: (path: string) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ viewMode, onNavigate }) => {
  const {
    firebaseUser,
    plans,
    pendingPlatformInvites,
    pendingCompanyInvites,
    authError,
    clearAuthError,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    sendPasswordReset,
    resendVerificationEmail,
    refreshUserVerification,
    completeTenantOnboarding,
    acceptPlatformInvite,
    acceptCompanyInvite,
    logout,
  } = useAuth();

  const [loginSubMode, setLoginSubMode] = useState<'login' | 'reset'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  // Onboarding form state (only rendered on /cadastro or /criar-conta)
  const [companyName, setCompanyName] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [stateUf, setStateUf] = useState('');
  const [selectedPlan, setSelectedPlan] = useState<PlanId>('basico');

  const switchLoginSubMode = (next: 'login' | 'reset') => {
    setLoginSubMode(next);
    setInfoMessage(null);
    setLocalError(null);
    clearAuthError();
  };

  // 1. Email verification gate (when signed in via email/password and not yet verified)
  if (viewMode === 'verify_email' && firebaseUser && !firebaseUser.emailVerified) {
    return (
      <div className="min-h-screen bg-neutral-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-neutral-200 rounded-xl p-8">
          <div className="w-11 h-11 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 mb-5">
            <MailCheck className="w-5 h-5" />
          </div>
          <h1 className="text-xl font-bold text-neutral-950 tracking-tight mb-2">
            Confirme seu e-mail para continuar
          </h1>
          <p className="text-sm text-neutral-600 leading-relaxed mb-5">
            Enviamos um link de confirmação para{' '}
            <strong className="text-neutral-950">{firebaseUser.email}</strong>. Por segurança, as
            regras do servidor exigem e-mail verificado antes de liberar o acesso.
          </p>

          {infoMessage && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {infoMessage}
            </div>
          )}
          {localError && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {localError}
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                setLocalError(null);
                try {
                  const ok = await refreshUserVerification();
                  if (!ok) {
                    setLocalError(
                      'Seu e-mail ainda não foi confirmado. Clique no link recebido na caixa de entrada ou spam.'
                    );
                  }
                } catch {
                  setLocalError('Não foi possível verificar agora. Tente novamente.');
                } finally {
                  setSubmitting(false);
                }
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60"
            >
              <RefreshCw className="w-4 h-4" />
              Já verifiquei meu e-mail
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                setLocalError(null);
                try {
                  await resendVerificationEmail();
                  setInfoMessage('Novo e-mail de verificação enviado.');
                } catch {
                  setLocalError('Aguarde alguns instantes antes de reenviar.');
                } finally {
                  setSubmitting(false);
                }
              }}
              className="w-full py-2.5 px-4 bg-neutral-100 hover:bg-neutral-200 text-neutral-900 text-sm font-medium rounded-lg transition-colors"
            >
              Reenviar e-mail de verificação
            </button>

            <button
              type="button"
              onClick={() => void logout()}
              className="w-full flex items-center justify-center gap-2 py-2 text-xs font-medium text-neutral-500 hover:text-neutral-900 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sair desta conta
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Reusable Pending Invites block (shown when user has platform or company invites)
  const hasPendingInvites = pendingPlatformInvites.length > 0 || pendingCompanyInvites.length > 0;
  const renderPendingInvitesCard = () => {
    if (!firebaseUser || !hasPendingInvites) return null;
    return (
      <div className="bg-neutral-950 text-white border border-neutral-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <UserPlus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">Convite pendente encontrado</h2>
              <p className="text-xs text-neutral-400">
                Sua conta ({firebaseUser.email}) foi convidada para acessar um ambiente existente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="text-xs font-medium text-neutral-400 hover:text-white whitespace-nowrap"
          >
            Sair
          </button>
        </div>

        {localError && (
          <div className="p-3 rounded-lg bg-red-950/60 border border-red-800 text-xs text-red-200">
            {localError}
          </div>
        )}

        <div className="space-y-3">
          {pendingPlatformInvites.map((inv) => (
            <div
              key={inv.id}
              className="p-4 rounded-lg bg-neutral-900 border border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <div className="text-sm font-bold text-white">
                  Administrador da Plataforma — LIMA TRANSPORTES GESTÃO
                </div>
                <div className="text-xs text-neutral-400 mt-0.5">
                  Convidado por {inv.invitedByEmail} · Acesso administrativo configurável
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  setLocalError(null);
                  try {
                    await acceptPlatformInvite(inv);
                    onNavigate('/');
                  } catch (err) {
                    setLocalError(err instanceof Error ? err.message : 'Erro ao aceitar convite.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {submitting ? 'Ativando...' : 'Aceitar Convite da Plataforma'}
              </button>
            </div>
          ))}

          {pendingCompanyInvites.map((inv) => (
            <div
              key={inv.id}
              className="p-4 rounded-lg bg-neutral-900 border border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <div className="text-sm font-bold text-white">{inv.companyName}</div>
                <div className="text-xs text-neutral-400 mt-0.5">
                  Papel atribuído:{' '}
                  <strong className="text-emerald-400">{ROLE_LABELS[inv.role]}</strong> · Tenant{' '}
                  <span className="font-mono">{inv.tenantId}</span>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  setLocalError(null);
                  try {
                    await acceptCompanyInvite(inv);
                    onNavigate('/');
                  } catch (err) {
                    setLocalError(err instanceof Error ? err.message : 'Erro ao aceitar convite.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {submitting ? 'Entrando...' : 'Entrar na Empresa'}
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // 2. Authenticated verified user on '/' without a linked company yet (NEVER renders the registration form on '/')
  if (viewMode === 'account_welcome' && firebaseUser && firebaseUser.emailVerified) {
    return (
      <div className="min-h-screen bg-neutral-950 flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-xl w-full space-y-5">
          {renderPendingInvitesCard()}

          <div className="bg-white border border-neutral-200 rounded-xl p-6 sm:p-8 space-y-5">
            <div className="flex items-center justify-between gap-4 pb-5 border-b border-neutral-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold text-neutral-950">
                    Conta autenticada — LIMA TRANSPORTES GESTÃO
                  </h1>
                  <p className="text-xs text-neutral-500">{firebaseUser.email}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-950"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sair
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-sm text-neutral-700 leading-relaxed">
                {hasPendingInvites
                  ? 'Aceite um dos convites acima para acessar sua equipe ou prossiga para cadastrar uma nova transportadora.'
                  : 'Sua conta está autenticada, mas ainda não possui uma transportadora vinculada.'}
              </p>
              <p className="text-xs text-neutral-500">
                Para iniciar o teste grátis de 7 dias e configurar sua empresa, acesse a página de cadastro e planos.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('/cadastro')}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                Cadastrar transportadora / Conhecer planos
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="py-2.5 px-4 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-sm font-medium rounded-lg transition-colors"
              >
                Trocar de conta
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 3. Separate /cadastro and /criar-conta route (Plans + Account Signup OR Company Onboarding Form)
  if (viewMode === 'cadastro') {
    // 3a. Authenticated & verified user -> show Company Onboarding form ("Cadastrar Nova Transportadora")
    if (firebaseUser && firebaseUser.emailVerified) {
      return (
        <div className="min-h-screen bg-neutral-50 flex items-center justify-center p-4 sm:p-6">
          <div className="max-w-2xl w-full space-y-5">
            {renderPendingInvitesCard()}

            <div className="w-full bg-white border border-neutral-200 rounded-xl p-6 sm:p-8">
              <div className="flex items-center justify-between gap-4 pb-6 border-b border-neutral-200 mb-6">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-neutral-950 text-emerald-400 flex items-center justify-center">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h1 className="text-lg font-bold text-neutral-950">
                      Cadastrar Nova Transportadora
                    </h1>
                    <p className="text-xs text-neutral-500">
                      Inicia automaticamente 7 dias de teste grátis calculados no servidor (papel: Proprietário da Empresa)
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => onNavigate('/')}
                    className="text-xs font-medium text-neutral-600 hover:text-neutral-950 whitespace-nowrap"
                  >
                    Início
                  </button>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="text-xs font-medium text-neutral-500 hover:text-neutral-900 whitespace-nowrap"
                  >
                    Sair
                  </button>
                </div>
              </div>

              {localError && !hasPendingInvites && (
                <div className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {localError}
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (companyName.trim().length < 2) {
                    setLocalError('Informe o nome da transportadora.');
                    return;
                  }
                  setSubmitting(true);
                  setLocalError(null);
                  try {
                    await completeTenantOnboarding({
                      companyName,
                      cnpj,
                      phone,
                      city,
                      state: stateUf,
                      planId: selectedPlan,
                    });
                    onNavigate('/');
                  } catch (err) {
                    setLocalError(err instanceof Error ? err.message : 'Erro ao criar empresa.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="space-y-5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                      Razão Social / Nome da Transportadora *
                    </label>
                    <input
                      type="text"
                      required
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Ex.: Expresso Lima Logística Ltda"
                      className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1.5">CNPJ</label>
                    <input
                      type="text"
                      value={cnpj}
                      onChange={(e) => setCnpj(e.target.value)}
                      placeholder="00.000.000/0001-00"
                      className="w-full px-3.5 py-2.5 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                      WhatsApp / Telefone
                    </label>
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="(11) 99999-9999"
                      className="w-full px-3.5 py-2.5 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1.5">Cidade</label>
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="São Paulo"
                      className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1.5">UF</label>
                    <input
                      type="text"
                      maxLength={2}
                      value={stateUf}
                      onChange={(e) => setStateUf(e.target.value.toUpperCase())}
                      placeholder="SP"
                      className="w-full px-3.5 py-2.5 text-sm font-mono uppercase border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-2">
                    Selecione o Plano Inicial (7 dias de teste gratuito)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {plans.map((p) => {
                      const active = selectedPlan === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSelectedPlan(p.id)}
                          className={`text-left p-4 rounded-xl border transition-colors ${
                            active
                              ? 'border-emerald-600 bg-emerald-50/60'
                              : 'border-neutral-200 bg-white hover:border-neutral-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-sm font-bold text-neutral-950">{p.name}</span>
                            <span className="text-sm font-mono font-bold text-emerald-700 tabular-nums">
                              {formatBRL(p.priceMonthly)}/mês
                            </span>
                          </div>
                          <p className="text-xs text-neutral-600 leading-snug">{p.tagline}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-neutral-950 hover:bg-neutral-800 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60"
                >
                  {submitting ? 'Criando ambiente seguro...' : 'Iniciar Gestão da Transportadora'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        </div>
      );
    }

    // 3b. Unauthenticated on /cadastro or /criar-conta -> Plans Showcase + Create Account
    const activeError = localError || authError;
    return (
      <div className="min-h-screen bg-neutral-950 grid grid-cols-1 lg:grid-cols-12">
        {/* Plans & Value Proposition Panel */}
        <div className="lg:col-span-7 bg-neutral-950 text-white p-6 sm:p-10 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-neutral-800">
          <div>
            <div className="flex items-center justify-between gap-4 mb-8">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <Truck className="w-5 h-5" />
                </div>
                <span className="font-display text-base sm:text-lg font-bold tracking-tight">
                  LIMA TRANSPORTES GESTÃO
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-300 hover:text-white transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Voltar para login
              </button>
            </div>

            <div className="max-w-2xl space-y-3 mb-8">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-400 uppercase tracking-wider">
                <ShieldCheck className="w-4 h-4" />
                Teste grátis de 7 dias · Multiempresa isolado
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
                Planos sob medida para sua transportadora
              </h1>
              <p className="text-sm text-neutral-300 leading-relaxed">
                Crie sua conta, confirme seu e-mail e cadastre sua transportadora para liberar 7 dias
                gratuitos com acesso completo a fretes, veículos, clientes, orçamentos em PDF e
                relatórios de lucro.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl">
              {plans.map((plan) => (
                <div
                  key={plan.id}
                  className="rounded-xl border border-neutral-800 bg-neutral-900/90 p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <h2 className="text-base font-bold text-white">{plan.name}</h2>
                      {plan.id === 'profissional' && (
                        <span className="text-[11px] font-semibold text-emerald-400">
                          Recomendado
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-400 mb-4">{plan.tagline}</p>
                    <div className="mb-4">
                      <span className="text-2xl font-mono font-bold text-white tabular-nums">
                        {formatBRL(plan.priceMonthly)}
                      </span>
                      <span className="text-xs text-neutral-400"> / mês</span>
                    </div>
                    <ul className="space-y-2 text-xs text-neutral-300">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-neutral-800 text-xs text-neutral-500">
            Assinaturas recorrentes seguras processadas no backend via Mercado Pago (Pix, cartão e
            transferência).
          </div>
        </div>

        {/* Account Registration Form */}
        <div className="lg:col-span-5 bg-white flex items-center justify-center p-6 sm:p-10">
          <div className="w-full max-w-md">
            <div className="mb-6">
              <h2 className="font-display text-2xl font-bold text-neutral-950 tracking-tight">
                Criar conta
              </h2>
              <p className="text-sm text-neutral-500 mt-1">
                Etapa 1 de 2: crie seu acesso para em seguida cadastrar sua transportadora.
              </p>
            </div>

            {activeError && (
              <div className="mb-4 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                {activeError}
              </div>
            )}

            {infoMessage && (
              <div className="mb-4 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 leading-relaxed">
                {infoMessage}
              </div>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                setLocalError(null);
                try {
                  await loginWithGoogle();
                } catch {
                  // Handled via authError
                } finally {
                  setSubmitting(false);
                }
              }}
              className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 bg-white hover:bg-neutral-50 border border-neutral-300 text-neutral-900 text-sm font-semibold rounded-lg transition-colors disabled:opacity-60"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              Continuar com Google
            </button>

            <div className="relative my-5">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-neutral-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="px-3 bg-white text-neutral-400">ou cadastre com e-mail</span>
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSubmitting(true);
                setLocalError(null);
                setInfoMessage(null);
                try {
                  if (displayName.trim().length < 2) {
                    setLocalError('Informe seu nome completo.');
                    setSubmitting(false);
                    return;
                  }
                  await registerWithEmail({ displayName, email, password });
                  setInfoMessage(
                    'Conta criada. Verifique sua caixa de entrada para confirmar o e-mail.'
                  );
                } catch {
                  // Handled via authError
                } finally {
                  setSubmitting(false);
                }
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                  Nome Completo *
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Seu nome completo"
                  className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                  E-mail *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nome@transportadora.com.br"
                  className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                  Senha *
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60"
              >
                {submitting ? 'Processando...' : 'Criar Conta e Continuar'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="mt-6 pt-5 border-t border-neutral-200 text-center">
              <button
                type="button"
                onClick={() => onNavigate('/')}
                className="text-xs font-medium text-neutral-600 hover:text-neutral-950 transition-colors"
              >
                Já tem uma conta? <span className="text-emerald-700 font-semibold">Entrar</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 4. Default Home Route ('/') when NOT authenticated: Professional Login + Password Recovery + Discreet Signup/Plans Link
  const activeError = localError || authError;

  return (
    <div className="min-h-screen bg-neutral-950 grid grid-cols-1 lg:grid-cols-12">
      {/* Left Brand & Fleet Visual Panel */}
      <div className="relative hidden lg:flex lg:col-span-6 flex-col justify-between p-10 overflow-hidden bg-neutral-950 text-white border-r border-neutral-800">
        <img
          src="/src/assets/images/logistics_fleet_dark_1795977268717.jpg"
          alt="Frota corporativa em terminal logístico"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-40"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-neutral-950/75 to-neutral-950/60" />

        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
            <Truck className="w-5 h-5" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">
            LIMA TRANSPORTES GESTÃO
          </span>
        </div>

        <div className="relative z-10 max-w-lg space-y-6">
          <h1 className="font-display text-4xl font-bold tracking-tight leading-tight text-white [text-wrap:balance]">
            Controle operacional e lucro real por frete em cada viagem.
          </h1>
          <p className="text-sm text-neutral-300 leading-relaxed">
            Plataforma multiempresa para transportadoras gerenciarem clientes, frota, orçamentos em
            PDF com envio direto via WhatsApp, despesas individuais por viagem e contas a receber.
          </p>

          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-neutral-800">
            <div>
              <div className="text-xs text-neutral-400">Isolamento de Dados</div>
              <div className="text-sm font-semibold text-white mt-0.5 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                Multiempresa por tenantId
              </div>
            </div>
            <div>
              <div className="text-xs text-neutral-400">Meios de Pagamento</div>
              <div className="text-sm font-semibold text-white mt-0.5 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                Pix · Cartão · Transferência
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-neutral-400">
          LIMA TRANSPORTES GESTÃO · Plataforma SaaS para Transportadoras
        </div>
      </div>

      {/* Right Login / Password Recovery Form */}
      <div className="lg:col-span-6 bg-white flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="flex items-center gap-2.5 mb-8 lg:hidden">
            <div className="w-9 h-9 rounded-lg bg-neutral-950 text-emerald-400 flex items-center justify-center">
              <Truck className="w-5 h-5" />
            </div>
            <span className="font-display text-base font-bold text-neutral-950 tracking-tight">
              LIMA TRANSPORTES GESTÃO
            </span>
          </div>

          <div className="mb-6">
            <h2 className="font-display text-2xl font-bold text-neutral-950 tracking-tight">
              {loginSubMode === 'login' ? 'Acessar plataforma' : 'Recuperar senha'}
            </h2>
            <p className="text-sm text-neutral-500 mt-1">
              {loginSubMode === 'login'
                ? 'Entre com seu e-mail corporativo ou conta Google.'
                : 'Informe seu e-mail para receber o link de redefinição.'}
            </p>
          </div>

          {activeError && (
            <div className="mb-4 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
              {activeError}
            </div>
          )}

          {infoMessage && (
            <div className="mb-4 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 leading-relaxed">
              {infoMessage}
            </div>
          )}

          {loginSubMode === 'login' && (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  setLocalError(null);
                  try {
                    await loginWithGoogle();
                  } catch {
                    // Handled via authError
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 bg-white hover:bg-neutral-50 border border-neutral-300 text-neutral-900 text-sm font-semibold rounded-lg transition-colors disabled:opacity-60"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                Entrar com Google
              </button>

              <div className="relative my-5">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-neutral-200" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="px-3 bg-white text-neutral-400">ou com e-mail e senha</span>
                </div>
              </div>
            </>
          )}

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSubmitting(true);
              setLocalError(null);
              setInfoMessage(null);
              try {
                if (loginSubMode === 'login') {
                  await loginWithEmail(email, password);
                } else {
                  await sendPasswordReset(email);
                  setInfoMessage(
                    'Se o e-mail estiver cadastrado, enviamos as instruções de redefinição de senha.'
                  );
                }
              } catch {
                // Handled via authError
              } finally {
                setSubmitting(false);
              }
            }}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1.5">E-mail *</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nome@transportadora.com.br"
                className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            {loginSubMode === 'login' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-neutral-700">Senha *</label>
                  <button
                    type="button"
                    onClick={() => switchLoginSubMode('reset')}
                    className="text-xs font-medium text-emerald-700 hover:text-emerald-800 transition-colors"
                  >
                    Recuperar senha
                  </button>
                </div>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Sua senha"
                  className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60"
            >
              {loginSubMode === 'reset' && <KeyRound className="w-4 h-4" />}
              {submitting
                ? 'Processando...'
                : loginSubMode === 'login'
                ? 'Entrar na Plataforma'
                : 'Enviar Link de Recuperação'}
            </button>

            {loginSubMode === 'reset' && (
              <button
                type="button"
                onClick={() => switchLoginSubMode('login')}
                className="w-full py-2 text-xs font-medium text-neutral-600 hover:text-neutral-950 transition-colors"
              >
                Voltar para o login
              </button>
            )}
          </form>

          <div className="mt-6 pt-5 border-t border-neutral-200 flex items-center justify-center">
            <button
              type="button"
              onClick={() => onNavigate('/cadastro')}
              className="text-xs text-neutral-500 hover:text-neutral-950 transition-colors underline underline-offset-4 decoration-neutral-300 hover:decoration-emerald-600"
            >
              Criar conta / Conhecer planos
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
