import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { hasCompanyLogo, processCompanyLogoFile } from '../../lib/companyLogo';
import type { Tenant } from '../../types/domain';

interface PdfHeaderPreviewProps {
  tenant: Tenant;
  logoDataUrl: string;
  docLabel?: string;
}

const PdfHeaderPreview: React.FC<PdfHeaderPreviewProps> = ({
  tenant,
  logoDataUrl,
  docLabel = 'ORÇAMENTO DE FRETE',
}) => {
  const companyMeta = [
    tenant.cnpj ? `CNPJ: ${tenant.cnpj}` : null,
    tenant.phone ? `Tel: ${tenant.phone}` : null,
    tenant.city ? `${tenant.city}${tenant.state ? '/' + tenant.state : ''}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="rounded-lg overflow-hidden border border-neutral-200 shadow-xs">
      <div className="bg-neutral-950 px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {hasCompanyLogo(logoDataUrl) ? (
            <div className="bg-white rounded-md p-1.5 h-12 max-w-[96px] flex items-center justify-center shrink-0">
              <img
                src={logoDataUrl}
                alt={`Logo ${tenant.companyName}`}
                className="max-h-9 max-w-[82px] w-auto object-contain"
              />
            </div>
          ) : (
            <div className="w-10 h-10 rounded-md bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-white uppercase truncate">
              {tenant.companyName || 'SUA TRANSPORTADORA'}
            </div>
            <div className="text-[10px] text-neutral-300 truncate">
              {companyMeta || 'LIMA TRANSPORTES GESTÃO'}
            </div>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[11px] font-bold text-emerald-400">{docLabel}</div>
          <div className="text-[10px] font-mono text-white">ORC-2026-001</div>
        </div>
      </div>
      <div className="h-1 bg-emerald-600" />
    </div>
  );
};

interface CompanyLogoToolbarButtonProps {
  tenant: Tenant;
  docLabel?: string;
}

export const CompanyLogoToolbarButton: React.FC<CompanyLogoToolbarButtonProps> = ({
  tenant,
  docLabel = 'ORÇAMENTO DE FRETE',
}) => {
  const { firebaseUser, tenantMember, isSuperAdmin, updateCompanyLogo } = useAuth();
  const [open, setOpen] = useState(false);
  const [draftLogo, setDraftLogo] = useState(tenant.logoDataUrl || '');
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const canManageLogo = Boolean(
    firebaseUser &&
      (tenant.ownerUid === firebaseUser.uid ||
        isSuperAdmin ||
        (tenantMember?.active &&
          tenantMember.tenantId === tenant.id &&
          (tenantMember.role === 'COMPANY_OWNER' || tenantMember.role === 'COMPANY_ADMIN')))
  );

  useEffect(() => {
    if (open) {
      setDraftLogo(tenant.logoDataUrl || '');
      setError(null);
      setSuccess(null);
    }
  }, [open, tenant.logoDataUrl]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setSuccess(null);
    setProcessing(true);
    try {
      const optimized = await processCompanyLogoFile(file);
      setDraftLogo(optimized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar a imagem.');
    } finally {
      setProcessing(false);
    }
  };

  const handleSave = async () => {
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      await updateCompanyLogo(draftLogo);
      setSuccess(
        draftLogo
          ? 'Logo salva! Ela será exibida automaticamente em todos os orçamentos e PDFs.'
          : 'Logo removida. Os PDFs voltaram a usar o emblema padrão.'
      );
      window.setTimeout(() => {
        setOpen(false);
      }, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a logo.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveLogo = async () => {
    setError(null);
    setSuccess(null);
    if (!hasCompanyLogo(tenant.logoDataUrl)) {
      setDraftLogo('');
      return;
    }
    setSaving(true);
    try {
      await updateCompanyLogo('');
      setDraftLogo('');
      setSuccess('Logo removida dos orçamentos.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível remover a logo.');
    } finally {
      setSaving(false);
    }
  };

  const currentHasLogo = hasCompanyLogo(tenant.logoDataUrl);
  const hasUnsavedChanges = draftLogo !== (tenant.logoDataUrl || '');

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 bg-white hover:bg-neutral-50 text-neutral-800 border border-neutral-200 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
        title="Configurar logo da empresa nos orçamentos e PDFs"
      >
        {currentHasLogo ? (
          <img
            src={tenant.logoDataUrl}
            alt="Logo da empresa"
            className="w-5 h-5 rounded object-contain bg-neutral-50 border border-neutral-200 p-0.5 shrink-0"
          />
        ) : (
          <ImagePlus className="w-4 h-4 text-emerald-600 shrink-0" />
        )}
        <span>{currentHasLogo ? 'Logo nos Orçamentos' : 'Adicionar Logo'}</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
              <div>
                <h3 className="text-base font-bold text-neutral-950">
                  Logo da Empresa nos Orçamentos
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  A logo configurada aparece automaticamente nos orçamentos de frete, mudanças e PDFs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 text-neutral-400 hover:text-neutral-700 rounded-lg"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-neutral-700">
                  Pré-visualização do Cabeçalho no PDF
                </div>
                <PdfHeaderPreview
                  tenant={tenant}
                  logoDataUrl={draftLogo}
                  docLabel={docLabel}
                />
              </div>

              {error && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {success && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{success}</span>
                </div>
              )}

              {canManageLogo ? (
                <div className="space-y-3">
                  <input
                    ref={inputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleFileChange(e)}
                    className="hidden"
                  />

                  <div className="flex flex-col sm:flex-row items-center gap-4 p-4 rounded-xl border border-dashed border-neutral-300 bg-neutral-50">
                    <div className="w-24 h-16 rounded-lg bg-white border border-neutral-200 flex items-center justify-center p-2 shrink-0">
                      {hasCompanyLogo(draftLogo) ? (
                        <img
                          src={draftLogo}
                          alt="Prévia da logo"
                          className="max-h-12 max-w-full object-contain"
                        />
                      ) : (
                        <ImagePlus className="w-6 h-6 text-neutral-300" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 text-center sm:text-left">
                      <div className="text-xs font-semibold text-neutral-900">
                        {hasCompanyLogo(draftLogo)
                          ? 'Logo pronta para uso nos orçamentos'
                          : 'Envie a logo da sua transportadora'}
                      </div>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        Formatos aceitos: PNG (fundo transparente recomendado), JPG ou WebP até 5 MB.
                      </p>
                      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 mt-3">
                        <button
                          type="button"
                          disabled={processing || saving}
                          onClick={() => inputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg disabled:opacity-60"
                        >
                          {processing ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          {processing
                            ? 'Processando...'
                            : hasCompanyLogo(draftLogo)
                            ? 'Trocar Imagem'
                            : 'Escolher Imagem'}
                        </button>

                        {hasCompanyLogo(draftLogo) && (
                          <button
                            type="button"
                            disabled={processing || saving}
                            onClick={() => void handleRemoveLogo()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-red-50 text-red-600 border border-red-200 text-xs font-semibold rounded-lg disabled:opacity-60"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remover Logo
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-600">
                  Apenas o proprietário ou administrador da empresa pode alterar a logo exibida nos
                  orçamentos.
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-100 rounded-lg"
                >
                  Fechar
                </button>
                {canManageLogo && (
                  <button
                    type="button"
                    disabled={saving || processing || !hasUnsavedChanges}
                    onClick={() => void handleSave()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {saving ? 'Salvando...' : 'Salvar Logo nos Orçamentos'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

interface CompanyLogoUploaderFieldProps {
  tenant: Tenant;
  value: string;
  onChange: (nextLogoDataUrl: string) => void;
}

export const CompanyLogoUploaderField: React.FC<CompanyLogoUploaderFieldProps> = ({
  tenant,
  value,
  onChange,
}) => {
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setProcessing(true);
    try {
      const optimized = await processCompanyLogoFile(file);
      onChange(optimized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível processar a logo.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="sm:col-span-2 space-y-3 p-4 rounded-xl bg-neutral-50 border border-neutral-200">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <label className="block text-xs font-bold text-neutral-900">
            Logo da Empresa nos Orçamentos e PDFs
          </label>
          <p className="text-[11px] text-neutral-500 mt-0.5">
            Enviada em PNG, JPG ou WebP (máx. 5 MB). Aparece no cabeçalho dos orçamentos de frete e mudança.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void handleSelect(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={processing}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg disabled:opacity-60"
          >
            {processing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            {processing ? 'Otimizando...' : hasCompanyLogo(value) ? 'Alterar Logo' : 'Enviar Logo'}
          </button>
          {hasCompanyLogo(value) && (
            <button
              type="button"
              disabled={processing}
              onClick={() => onChange('')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-red-50 text-red-600 border border-red-200 text-xs font-semibold rounded-lg"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remover
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <PdfHeaderPreview tenant={tenant} logoDataUrl={value} docLabel="ORÇAMENTO DE FRETE" />
    </div>
  );
};
