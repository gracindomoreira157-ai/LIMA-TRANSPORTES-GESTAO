import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  KeyRound,
  Loader2,
  Mail,
  Phone,
  Save,
  Search,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  formatBrazilianPhoneMask,
  formatCnpjMask,
  isValidCnpj,
  lookupCnpjData,
  normalizeCnpjDigits,
} from '../../lib/brDocuments';
import { ROLE_LABELS } from '../../types/domain';
import { CompanyLogoUploaderField } from './CompanyLogoControl';

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export const AccountProfileView: React.FC = () => {
  const {
    firebaseUser,
    userProfile,
    effectiveRole,
    tenant,
    isSuperAdmin,
    updateAccountProfile,
    updateCompanyProfile,
    changeAccountPassword,
    sendPasswordReset,
  } = useAuth();

  // Personal profile state
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Company profile state (available for tenant owner or superadmin)
  const canEditCompany = Boolean(
    tenant && firebaseUser && (tenant.ownerUid === firebaseUser.uid || isSuperAdmin)
  );
  const [companyName, setCompanyName] = useState('');
  const [companyCnpj, setCompanyCnpj] = useState('');
  const [companyPhone, setCompanyPhone] = useState('');
  const [companyCity, setCompanyCity] = useState('');
  const [companyState, setCompanyState] = useState('');
  const [companyLogoDataUrl, setCompanyLogoDataUrl] = useState('');
  const [lookingUpCnpj, setLookingUpCnpj] = useState(false);
  const [savingCompany, setSavingCompany] = useState(false);
  const [companySuccess, setCompanySuccess] = useState<string | null>(null);
  const [companyError, setCompanyError] = useState<string | null>(null);

  // Password & security state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [securitySuccess, setSecuritySuccess] = useState<string | null>(null);
  const [securityError, setSecurityError] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(userProfile?.displayName || firebaseUser?.displayName || '');
    setPhone(formatBrazilianPhoneMask(userProfile?.phone || ''));
  }, [userProfile?.displayName, userProfile?.phone, firebaseUser?.displayName]);

  useEffect(() => {
    if (!tenant) return;
    setCompanyName(tenant.companyName || '');
    setCompanyCnpj(formatCnpjMask(tenant.cnpj || ''));
    setCompanyPhone(formatBrazilianPhoneMask(tenant.phone || ''));
    setCompanyCity(tenant.city || '');
    setCompanyState((tenant.state || '').toUpperCase().slice(0, 2));
    setCompanyLogoDataUrl(tenant.logoDataUrl || '');
  }, [tenant]);

  const providerIds = useMemo(
    () => (firebaseUser?.providerData || []).map((p) => p.providerId),
    [firebaseUser?.providerData]
  );
  const hasPasswordProvider = providerIds.includes('password');
  const hasGoogleProvider = providerIds.includes('google.com');

  const email = userProfile?.email || firebaseUser?.email || '';
  const initials = getInitials(displayName || userProfile?.displayName, email);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);

    const trimmedName = displayName.trim();
    if (trimmedName.length < 2) {
      setProfileError('Informe seu nome completo (mínimo 2 caracteres).');
      return;
    }

    setSavingProfile(true);
    try {
      await updateAccountProfile({
        displayName: trimmedName,
        phone: formatBrazilianPhoneMask(phone),
      });
      setProfileSuccess('Dados do perfil atualizados com sucesso.');
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Não foi possível atualizar o perfil.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLookupCompanyCnpj = async () => {
    setCompanyError(null);
    setCompanySuccess(null);
    const normalized = normalizeCnpjDigits(companyCnpj);
    if (!isValidCnpj(normalized)) {
      setCompanyError('Informe um CNPJ válido com 14 caracteres antes de consultar.');
      return;
    }

    setLookingUpCnpj(true);
    try {
      const result = await lookupCnpjData(normalized);
      setCompanyCnpj(result.cnpj);
      if (result.tradeName || result.legalName) {
        setCompanyName(result.tradeName || result.legalName);
      }
      if (result.phone) setCompanyPhone(formatBrazilianPhoneMask(result.phone));
      if (result.city) setCompanyCity(result.city);
      if (result.state) setCompanyState(result.state.toUpperCase().slice(0, 2));
      setCompanySuccess('Dados do CNPJ preenchidos automaticamente. Clique em Salvar para confirmar.');
    } catch (err) {
      setCompanyError(err instanceof Error ? err.message : 'Falha ao consultar CNPJ.');
    } finally {
      setLookingUpCnpj(false);
    }
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setCompanyError(null);
    setCompanySuccess(null);

    if (companyName.trim().length < 2) {
      setCompanyError('Informe o nome da transportadora (mínimo 2 caracteres).');
      return;
    }
    const normalizedCnpj = normalizeCnpjDigits(companyCnpj);
    if (normalizedCnpj.length > 0 && !isValidCnpj(normalizedCnpj)) {
      setCompanyError('O CNPJ informado é inválido. Verifique os 14 caracteres.');
      return;
    }

    setSavingCompany(true);
    try {
      await updateCompanyProfile({
        companyName: companyName.trim(),
        cnpj: normalizedCnpj ? formatCnpjMask(normalizedCnpj) : '',
        phone: formatBrazilianPhoneMask(companyPhone),
        city: companyCity.trim(),
        state: companyState.trim().toUpperCase().slice(0, 2),
        logoDataUrl: companyLogoDataUrl,
      });
      setCompanySuccess('Dados da transportadora atualizados com sucesso.');
    } catch (err) {
      setCompanyError(
        err instanceof Error ? err.message : 'Não foi possível atualizar os dados da transportadora.'
      );
    } finally {
      setSavingCompany(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityError(null);
    setSecuritySuccess(null);

    if (!currentPassword) {
      setSecurityError('Informe sua senha atual.');
      return;
    }
    if (newPassword.length < 6) {
      setSecurityError('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setSecurityError('A confirmação da nova senha não confere.');
      return;
    }

    setSavingPassword(true);
    try {
      await changeAccountPassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSecuritySuccess('Senha alterada com sucesso.');
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : 'Não foi possível alterar a senha.');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!email) return;
    setSecurityError(null);
    setSecuritySuccess(null);
    setSendingReset(true);
    try {
      await sendPasswordReset(email);
      setSecuritySuccess(`Enviamos um link de redefinição de senha para ${email}.`);
    } catch (err) {
      setSecurityError(
        err instanceof Error ? err.message : 'Não foi possível enviar o e-mail de redefinição.'
      );
    } finally {
      setSendingReset(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Account Summary Card */}
      <section className="bg-white border border-neutral-200 rounded-xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 rounded-xl bg-neutral-950 text-white font-display font-bold text-lg flex items-center justify-center shrink-0">
            {initials}
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-neutral-950 truncate">
              {displayName || 'Usuário'}
            </h2>
            <p className="text-xs text-neutral-500 truncate">{email}</p>
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                <ShieldCheck className="w-3.5 h-3.5" />
                {ROLE_LABELS[effectiveRole]}
              </span>
              {firebaseUser?.emailVerified && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-700 bg-neutral-100 px-2 py-0.5 rounded-md">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  E-mail verificado
                </span>
              )}
              {hasGoogleProvider && (
                <span className="text-[11px] font-medium text-neutral-600 bg-neutral-100 px-2 py-0.5 rounded-md">
                  Conta Google
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Section 1: Personal Profile */}
      <section className="bg-white border border-neutral-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-neutral-100 text-neutral-800 flex items-center justify-center shrink-0">
            <User className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-neutral-950">Dados Pessoais da Conta</h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Atualize seu nome de exibição e telefone de contato vinculados à sua conta.
            </p>
          </div>
        </div>

        {profileError && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{profileError}</span>
          </div>
        )}

        {profileSuccess && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{profileSuccess}</span>
          </div>
        )}

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Nome Completo *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Seu nome completo"
                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                WhatsApp / Telefone
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="tel"
                  inputMode="tel"
                  maxLength={15}
                  value={phone}
                  onChange={(e) => setPhone(formatBrazilianPhoneMask(e.target.value))}
                  placeholder="(11) 99999-9999"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                E-mail da Conta
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  value={email}
                  disabled
                  className="w-full pl-9 pr-3 py-2 text-sm border border-neutral-200 rounded-lg bg-neutral-50 text-neutral-500 cursor-not-allowed"
                />
              </div>
              <p className="text-[11px] text-neutral-400 mt-1">
                O e-mail de login não pode ser alterado diretamente por segurança.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Perfil de Acesso
              </label>
              <input
                type="text"
                value={ROLE_LABELS[effectiveRole]}
                disabled
                className="w-full px-3 py-2 text-sm border border-neutral-200 rounded-lg bg-neutral-50 text-neutral-500 cursor-not-allowed"
              />
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-neutral-950 hover:bg-neutral-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors"
            >
              {savingProfile ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {savingProfile ? 'Salvando...' : 'Salvar Dados Pessoais'}
            </button>
          </div>
        </form>
      </section>

      {/* Section 2: Company Profile (for Owner or Superadmin with a linked company) */}
      {canEditCompany && tenant && (
        <section className="bg-white border border-neutral-200 rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-neutral-950">Dados da Transportadora</h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Informações exibidas nos seus documentos, orçamentos em PDF e cabeçalho do painel.
              </p>
            </div>
          </div>

          {companyError && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{companyError}</span>
            </div>
          )}

          {companySuccess && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{companySuccess}</span>
            </div>
          )}

          <form onSubmit={handleSaveCompany} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <CompanyLogoUploaderField
                tenant={{
                  ...tenant,
                  companyName: companyName || tenant.companyName,
                  cnpj: companyCnpj || tenant.cnpj,
                  phone: companyPhone || tenant.phone,
                  city: companyCity || tenant.city,
                  state: companyState || tenant.state,
                }}
                value={companyLogoDataUrl}
                onChange={setCompanyLogoDataUrl}
              />

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Nome da Transportadora *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Razão social ou nome fantasia"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">CNPJ</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={18}
                    value={companyCnpj}
                    onChange={(e) => setCompanyCnpj(formatCnpjMask(e.target.value))}
                    placeholder="00.000.000/0000-00"
                    className="flex-1 min-w-0 px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                  />
                  <button
                    type="button"
                    disabled={lookingUpCnpj || normalizeCnpjDigits(companyCnpj).length < 14}
                    onClick={() => void handleLookupCompanyCnpj()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-neutral-100 hover:bg-neutral-200 disabled:opacity-50 text-neutral-800 text-xs font-semibold rounded-lg border border-neutral-200 shrink-0 transition-colors"
                  >
                    {lookingUpCnpj ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    Buscar
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  WhatsApp / Telefone da Empresa
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  maxLength={15}
                  value={companyPhone}
                  onChange={(e) => setCompanyPhone(formatBrazilianPhoneMask(e.target.value))}
                  placeholder="(11) 99999-9999"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Cidade</label>
                <input
                  type="text"
                  maxLength={80}
                  value={companyCity}
                  onChange={(e) => setCompanyCity(e.target.value)}
                  placeholder="Ex.: São Paulo"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Estado (UF)</label>
                <input
                  type="text"
                  maxLength={2}
                  value={companyState}
                  onChange={(e) =>
                    setCompanyState(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2))
                  }
                  placeholder="SP"
                  className="w-full px-3 py-2 text-sm uppercase border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingCompany}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                {savingCompany ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                {savingCompany ? 'Salvando...' : 'Salvar Dados da Empresa'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Section 3: Security & Password */}
      <section className="bg-white border border-neutral-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-neutral-100 text-neutral-800 flex items-center justify-center shrink-0">
            <KeyRound className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-neutral-950">Segurança e Senha</h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              {hasPasswordProvider
                ? 'Altere sua senha de acesso ou solicite um link de redefinição por e-mail.'
                : 'Sua conta está conectada via Google. Você também pode solicitar um link por e-mail caso queira definir uma senha.'}
            </p>
          </div>
        </div>

        {securityError && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{securityError}</span>
          </div>
        )}

        {securitySuccess && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{securitySuccess}</span>
          </div>
        )}

        {hasPasswordProvider ? (
          <form onSubmit={handleChangePassword} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Senha Atual *
                </label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Nova Senha *
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Confirmar Nova Senha *
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita a nova senha"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                disabled={sendingReset || !email}
                onClick={() => void handleSendPasswordReset()}
                className="text-xs font-semibold text-neutral-600 hover:text-neutral-950 underline underline-offset-2 disabled:opacity-50"
              >
                {sendingReset ? 'Enviando link...' : 'Esqueci minha senha (enviar link por e-mail)'}
              </button>

              <button
                type="submit"
                disabled={savingPassword}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-neutral-950 hover:bg-neutral-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                {savingPassword ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <KeyRound className="w-4 h-4" />
                )}
                {savingPassword ? 'Atualizando...' : 'Alterar Senha'}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg bg-neutral-50 border border-neutral-200">
            <div className="text-xs text-neutral-600">
              Seu acesso é autenticado pela sua <strong>Conta Google</strong> ({email}).
            </div>
            <button
              type="button"
              disabled={sendingReset || !email}
              onClick={() => void handleSendPasswordReset()}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-white hover:bg-neutral-100 disabled:opacity-50 text-neutral-900 text-xs font-semibold rounded-lg border border-neutral-300 shrink-0 transition-colors"
            >
              {sendingReset ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Mail className="w-3.5 h-3.5" />
              )}
              {sendingReset ? 'Enviando...' : 'Enviar link para criar senha'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
