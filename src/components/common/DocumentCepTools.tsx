import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, Loader2, Search } from 'lucide-react';
import { formatCepMask, lookupAddressByCep, normalizeCepDigits, type CepLookupResult } from '../../lib/cep';
import {
  formatCnpjMask,
  formatCpfMask,
  formatCpfOrCnpjMask,
  isValidCnpj,
  lookupCnpjData,
  normalizeCnpjDigits,
  normalizeCpfDigits,
  type CnpjLookupResult,
} from '../../lib/brDocuments';

interface DocumentLookupFieldProps {
  mode: 'cpf' | 'cnpj' | 'cpf_or_cnpj';
  label?: string;
  value: string;
  onChangeValue: (masked: string) => void;
  onCnpjFound?: (data: CnpjLookupResult) => void;
  placeholder?: string;
}

export const DocumentLookupField: React.FC<DocumentLookupFieldProps> = ({
  mode,
  label,
  value,
  onChangeValue,
  onCnpjFound,
  placeholder,
}) => {
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const lastFetchedCnpjRef = useRef('');
  const abortRef = useRef<AbortController | null>(null);

  const alnum = normalizeCnpjDigits(value);
  const isPureShortCpf = mode === 'cpf_or_cnpj' && alnum.length > 0 && alnum.length <= 11 && /^\d+$/.test(alnum);
  const showCnpjLookupBtn = mode === 'cnpj' || (mode === 'cpf_or_cnpj' && !isPureShortCpf);

  const runCnpjLookup = async (raw: string) => {
    const cnpjNormalized = normalizeCnpjDigits(raw);
    if (!isValidCnpj(cnpjNormalized)) {
      setFeedback({
        type: 'error',
        text: 'CNPJ inválido. Informe os 14 caracteres válidos antes de consultar.',
      });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setFeedback(null);
    lastFetchedCnpjRef.current = cnpjNormalized;

    try {
      const data = await lookupCnpjData(cnpjNormalized, controller.signal);
      onChangeValue(data.cnpj || formatCnpjMask(cnpjNormalized));
      onCnpjFound?.(data);
      setFeedback({
        type: 'success',
        text: `CNPJ encontrado: ${data.legalName}${
          data.registrationStatus ? ` (${data.registrationStatus})` : ''
        }`,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'CNPJ não encontrado.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (raw: string) => {
    const masked =
      mode === 'cpf'
        ? formatCpfMask(raw)
        : mode === 'cnpj'
        ? formatCnpjMask(raw)
        : formatCpfOrCnpjMask(raw);
    const nextNormalized = mode === 'cpf' ? normalizeCpfDigits(masked) : normalizeCnpjDigits(masked);
    onChangeValue(masked);

    if (mode === 'cpf') {
      setFeedback(null);
      return;
    }

    if (nextNormalized.length < 14) {
      lastFetchedCnpjRef.current = '';
      if (mode === 'cnpj' || nextNormalized.length <= 11) {
        setFeedback(null);
      }
    }

    if (nextNormalized.length === 14 && nextNormalized !== lastFetchedCnpjRef.current) {
      void runCnpjLookup(nextNormalized);
    }
  };

  return (
    <div>
      {label && <label className="block text-xs font-medium text-neutral-700 mb-1">{label}</label>}
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          inputMode={mode === 'cpf' ? 'numeric' : 'text'}
          maxLength={mode === 'cpf' ? 14 : 18}
          value={value}
          onChange={(e) => handleChange(e.target.value)}
          placeholder={
            placeholder ||
            (mode === 'cpf'
              ? '000.000.000-00'
              : mode === 'cnpj'
              ? '00.000.000/0001-00'
              : '000.000.000-00 ou 00.000.000/0001-00')
          }
          className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
        {showCnpjLookupBtn && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void runCnpjLookup(value)}
            title="Consultar CNPJ na BrasilAPI (Receita Federal)"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 shrink-0"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            ) : (
              <Search className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span>{loading ? 'Buscando...' : 'CNPJ'}</span>
          </button>
        )}
      </div>
      {feedback && (
        <p
          className={`mt-1 text-[11px] font-medium flex items-center gap-1 ${
            feedback.type === 'success' ? 'text-emerald-700' : 'text-red-600'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-3 h-3 shrink-0" />
          ) : (
            <AlertTriangle className="w-3 h-3 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </p>
      )}
    </div>
  );
};

interface QuickCepFieldProps {
  label?: string;
  value: string;
  onChangeValue: (maskedCep: string) => void;
  onAddressFound: (data: CepLookupResult) => void;
  placeholder?: string;
  className?: string;
}

export const QuickCepField: React.FC<QuickCepFieldProps> = ({
  label = 'Buscar endereço por CEP (ViaCEP)',
  value,
  onChangeValue,
  onAddressFound,
  placeholder = '00000-000',
  className = '',
}) => {
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const lastCepRef = useRef('');
  const abortRef = useRef<AbortController | null>(null);

  const runLookup = async (raw: string) => {
    const digits = normalizeCepDigits(raw);
    if (digits.length !== 8) {
      setFeedback({ type: 'error', text: 'Informe os 8 números do CEP.' });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setFeedback(null);
    lastCepRef.current = digits;

    try {
      const data = await lookupAddressByCep(digits, controller.signal);
      onChangeValue(data.cep || formatCepMask(digits));
      onAddressFound(data);
      const streetPart = data.street ? `${data.street}, ` : '';
      const bairroPart = data.neighborhood ? `${data.neighborhood} - ` : '';
      setFeedback({
        type: 'success',
        text: `CEP encontrado: ${streetPart}${bairroPart}${data.city}/${data.state}`,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'CEP não encontrado.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (raw: string) => {
    const masked = formatCepMask(raw);
    const digits = normalizeCepDigits(raw);
    onChangeValue(masked);
    if (digits.length < 8) {
      setFeedback(null);
      lastCepRef.current = '';
      return;
    }
    if (digits.length === 8 && digits !== lastCepRef.current) {
      void runLookup(digits);
    }
  };

  return (
    <div className={className}>
      {label && <label className="block text-xs font-medium text-neutral-700 mb-1">{label}</label>}
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          inputMode="numeric"
          maxLength={9}
          value={value}
          onChange={(e) => handleInputChange(e.target.value)}
          placeholder={placeholder}
          className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => void runLookup(value)}
          title="Consultar CEP"
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 shrink-0"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
          ) : (
            <Search className="w-3.5 h-3.5 text-emerald-400" />
          )}
          <span className="hidden sm:inline">{loading ? 'Buscando...' : 'CEP'}</span>
        </button>
      </div>
      {feedback && (
        <p
          className={`mt-1 text-[11px] font-medium flex items-center gap-1 ${
            feedback.type === 'success' ? 'text-emerald-700' : 'text-red-600'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-3 h-3 shrink-0" />
          ) : (
            <AlertTriangle className="w-3 h-3 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </p>
      )}
    </div>
  );
};

interface CnpjInfoCardProps {
  data: CnpjLookupResult | null;
}

export const CnpjInfoCard: React.FC<CnpjInfoCardProps> = ({ data }) => {
  if (!data) return null;
  const formattedOpeningDate =
    data.openingDate && /^\d{4}-\d{2}-\d{2}$/.test(data.openingDate)
      ? `${data.openingDate.slice(8, 10)}/${data.openingDate.slice(5, 7)}/${data.openingDate.slice(0, 4)}`
      : data.openingDate;
  const formattedCapital =
    typeof data.shareCapital === 'number' && data.shareCapital > 0
      ? data.shareCapital.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
      : '';

  return (
    <div className="p-3.5 rounded-lg bg-neutral-950 text-white border border-neutral-800 text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-emerald-400">
          Dados Receita Federal (BrasilAPI)
        </span>
        <div className="flex items-center gap-2 font-mono text-[11px]">
          {data.branchType && <span className="text-neutral-300">{data.branchType}</span>}
          {data.registrationStatus && (
            <span className="text-emerald-300">Situação: {data.registrationStatus}</span>
          )}
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-neutral-300">
        <div className="sm:col-span-2">
          <span className="text-neutral-400">Razão social: </span>
          <span className="text-white font-semibold">{data.legalName}</span>
        </div>
        {data.tradeName && (
          <div>
            <span className="text-neutral-400">Nome fantasia: </span>
            <span className="text-white font-medium">{data.tradeName}</span>
          </div>
        )}
        {formattedOpeningDate && (
          <div>
            <span className="text-neutral-400">Abertura: </span>
            <span className="text-white font-mono">{formattedOpeningDate}</span>
          </div>
        )}
        {data.companySize && (
          <div>
            <span className="text-neutral-400">Porte: </span>
            <span className="text-white">{data.companySize}</span>
          </div>
        )}
        {formattedCapital && (
          <div>
            <span className="text-neutral-400">Capital social: </span>
            <span className="text-emerald-300 font-mono">{formattedCapital}</span>
          </div>
        )}
        {data.legalNature && (
          <div className="sm:col-span-2">
            <span className="text-neutral-400">Natureza jurídica: </span>
            <span className="text-white">{data.legalNature}</span>
          </div>
        )}
        {data.primaryCnae && (
          <div className="sm:col-span-2">
            <span className="text-neutral-400">CNAE principal: </span>
            <span className="text-white">{data.primaryCnae}</span>
          </div>
        )}
        {(data.street || data.city) && (
          <div className="sm:col-span-2">
            <span className="text-neutral-400">Logradouro: </span>
            <span className="text-white">
              {[
                data.street,
                data.number ? `nº ${data.number}` : '',
                data.complement,
                data.neighborhood,
                data.city && data.state ? `${data.city}/${data.state}` : data.city,
                data.cep ? `CEP ${data.cep}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        )}
        {data.partners && data.partners.length > 0 && (
          <div className="sm:col-span-2 pt-1 border-t border-neutral-800">
            <span className="text-neutral-400">Quadro societário (QSA): </span>
            <span className="text-white">
              {data.partners
                .slice(0, 3)
                .map((p) => (p.role ? `${p.name} (${p.role})` : p.name))
                .join('; ')}
              {data.partners.length > 3 ? ` +${data.partners.length - 3}` : ''}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
