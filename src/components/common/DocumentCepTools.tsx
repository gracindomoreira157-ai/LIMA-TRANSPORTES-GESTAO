import React, { useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, Loader2, Search, ShieldCheck } from 'lucide-react';
import { formatCepMask, lookupAddressByCep, normalizeCepDigits, type CepLookupResult } from '../../lib/cep';
import {
  formatCnpjMask,
  formatCpfMask,
  formatCpfOrCnpjMask,
  isValidCnpj,
  isValidCpf,
  lookupCnpjData,
  lookupCpfData,
  normalizeCnpjDigits,
  normalizeCpfDigits,
  type CnpjLookupResult,
  type CpfLookupResult,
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

  const digits = value.replace(/\D/g, '');
  const showCnpjLookupBtn = mode === 'cnpj' || (mode === 'cpf_or_cnpj' && digits.length > 11);

  const runCnpjLookup = async (raw: string) => {
    const cnpjDigits = normalizeCnpjDigits(raw);
    if (!isValidCnpj(cnpjDigits)) {
      setFeedback({
        type: 'error',
        text: 'CNPJ inválido. Verifique os 14 dígitos e os dígitos verificadores.',
      });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setFeedback(null);
    lastFetchedCnpjRef.current = cnpjDigits;

    try {
      const data = await lookupCnpjData(cnpjDigits, controller.signal);
      onChangeValue(data.cnpj || formatCnpjMask(cnpjDigits));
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
    const nextDigits = masked.replace(/\D/g, '');
    onChangeValue(masked);

    if (mode === 'cpf') {
      setFeedback(null);
      return;
    }

    if (nextDigits.length < 14) {
      lastFetchedCnpjRef.current = '';
      if (mode === 'cnpj' || nextDigits.length <= 11) {
        setFeedback(null);
      }
    }

    if (nextDigits.length === 14 && nextDigits !== lastFetchedCnpjRef.current) {
      void runCnpjLookup(nextDigits);
    }
  };

  return (
    <div>
      {label && <label className="block text-xs font-medium text-neutral-700 mb-1">{label}</label>}
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          inputMode="numeric"
          maxLength={mode === 'cpf' ? 14 : 18}
          value={value}
          onChange={(e) => handleChange(e.target.value)}
          placeholder={
            placeholder ||
            (mode === 'cpf'
              ? '000.000.000-00'
              : mode === 'cnpj'
              ? '00.000.000/0001-00'
              : '000.000.000-00 ou CNPJ')
          }
          className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
        {showCnpjLookupBtn && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void runCnpjLookup(value)}
            title="Consultar CNPJ na BrasilAPI"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 shrink-0"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            ) : (
              <Search className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span className="hidden sm:inline">{loading ? 'Consultando...' : 'CNPJ'}</span>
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
  return (
    <div className="p-3 rounded-lg bg-neutral-950 text-white border border-neutral-800 text-xs space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-emerald-400">
          Dados Receita Federal (BrasilAPI)
        </span>
        {data.registrationStatus && (
          <span className="font-mono text-[11px] text-emerald-300">
            Situação: {data.registrationStatus}
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-neutral-300">
        {data.tradeName && (
          <div>
            <span className="text-neutral-400">Nome fantasia: </span>
            <span className="text-white font-medium">{data.tradeName}</span>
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
                data.neighborhood,
                data.city && data.state ? `${data.city}/${data.state}` : data.city,
                data.cep ? `CEP ${data.cep}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

interface CpfLookupConsentBoxProps {
  cpf: string;
  getIdToken: () => Promise<string>;
  onResult: (result: CpfLookupResult) => void;
}

export const CpfLookupConsentBox: React.FC<CpfLookupConsentBoxProps> = ({
  cpf,
  getIdToken,
  onResult,
}) => {
  const digits = normalizeCpfDigits(cpf);
  const valid = isValidCpf(digits);
  const [lgpdConsent, setLgpdConsent] = useState(false);
  const [birthDateInput, setBirthDateInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(
    null
  );
  const [resolvedBirthDate, setResolvedBirthDate] = useState('');

  if (digits.length === 0) return null;

  if (digits.length < 11) {
    return (
      <p className="text-[11px] text-neutral-500">
        Digite os 11 dígitos do CPF para validação automática.
      </p>
    );
  }

  if (!valid) {
    return (
      <p className="text-[11px] font-medium text-red-600 flex items-center gap-1">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>CPF inválido. Verifique os dígitos verificadores antes de salvar.</span>
      </p>
    );
  }

  const handleConsultCpf = async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const res = await lookupCpfData({
        cpf: digits,
        birthDate: birthDateInput || undefined,
        lgpdConsent,
        idToken: token,
      });
      onResult(res);
      if (res.birthDate) setResolvedBirthDate(res.birthDate);
      setFeedback({
        type: res.authorizedConsultationAvailable ? 'success' : 'info',
        text: res.message,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao consultar CPF.',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          CPF válido (dígitos verificadores conferem)
        </span>
        <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          LGPD
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
        <div className="sm:col-span-5">
          <label className="block text-[11px] font-medium text-neutral-600 mb-1">
            Data de nascimento (opcional p/ consulta)
          </label>
          <input
            type="date"
            value={birthDateInput}
            onChange={(e) => setBirthDateInput(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <div className="sm:col-span-7 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <label className="flex items-start gap-2 text-[11px] text-neutral-700 cursor-pointer">
            <input
              type="checkbox"
              checked={lgpdConsent}
              onChange={(e) => setLgpdConsent(e.target.checked)}
              className="mt-0.5 rounded border-neutral-300 text-emerald-600 focus:ring-emerald-600"
            />
            <span>Titular autorizou consulta cadastral (LGPD)</span>
          </label>
          <button
            type="button"
            disabled={loading || !lgpdConsent}
            onClick={() => void handleConsultCpf()}
            title="Consultar CPF em integração autorizada"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-50 shrink-0"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            ) : (
              <Search className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span>{loading ? 'Consultando...' : 'Consultar CPF'}</span>
          </button>
        </div>
      </div>

      {resolvedBirthDate && (
        <div className="text-[11px] font-mono text-neutral-700">
          Data de nascimento retornada (exibição temporária): <strong>{resolvedBirthDate}</strong>
        </div>
      )}

      {feedback && (
        <p
          className={`text-[11px] font-medium ${
            feedback.type === 'error'
              ? 'text-red-600'
              : feedback.type === 'success'
              ? 'text-emerald-700'
              : 'text-neutral-600'
          }`}
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
};
