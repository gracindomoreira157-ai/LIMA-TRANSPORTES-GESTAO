export interface CnpjLookupResult {
  cnpj: string;
  legalName: string;
  tradeName: string;
  registrationStatus: string;
  phone: string;
  email: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  primaryCnae: string;
  provider?: 'brasilapi';
}

export interface CpfLookupResult {
  valid: boolean;
  configured: boolean;
  authorizedConsultationAvailable: boolean;
  cpf: string;
  name?: string;
  birthDate?: string;
  message: string;
}

export function normalizeCpfDigits(raw?: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, 11);
}

export function normalizeCnpjDigits(raw?: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, 14);
}

export function formatCpfMask(raw?: string): string {
  const d = normalizeCpfDigits(raw);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`;
}

export function formatCnpjMask(raw?: string): string {
  const d = normalizeCnpjDigits(raw);
  if (d.length <= 2) return d;
  if (d.length <= 5) return `${d.slice(0, 2)}.${d.slice(2)}`;
  if (d.length <= 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`;
  if (d.length <= 12) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`;
}

export function formatCpfOrCnpjMask(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, 14);
  if (digits.length <= 11) return formatCpfMask(digits);
  return formatCnpjMask(digits);
}

export function isValidCpf(raw?: string): boolean {
  const digits = normalizeCpfDigits(raw);
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(digits[i]) * (10 - i);
  }
  let rem = (sum * 10) % 11;
  if (rem === 10 || rem === 11) rem = 0;
  if (rem !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(digits[i]) * (11 - i);
  }
  rem = (sum * 10) % 11;
  if (rem === 10 || rem === 11) rem = 0;
  return rem === Number(digits[10]);
}

export function isValidCnpj(raw?: string): boolean {
  const digits = normalizeCnpjDigits(raw);
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const calcDigit = (slice: string, weights: number[]): number => {
    let total = 0;
    for (let i = 0; i < weights.length; i += 1) {
      total += Number(slice[i]) * weights[i];
    }
    const mod = total % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  const d1 = calcDigit(digits.slice(0, 12), w1);
  if (d1 !== Number(digits[12])) return false;
  const d2 = calcDigit(digits.slice(0, 13), w2);
  return d2 === Number(digits[13]);
}

export function validateCpfOrCnpj(raw?: string): {
  kind: 'empty' | 'incomplete' | 'cpf' | 'cnpj';
  valid: boolean;
  error?: string;
} {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length === 0) return { kind: 'empty', valid: true };
  if (digits.length === 11) {
    const ok = isValidCpf(digits);
    return {
      kind: 'cpf',
      valid: ok,
      error: ok ? undefined : 'CPF inválido. Verifique os dígitos verificadores.',
    };
  }
  if (digits.length === 14) {
    const ok = isValidCnpj(digits);
    return {
      kind: 'cnpj',
      valid: ok,
      error: ok ? undefined : 'CNPJ inválido. Verifique os dígitos verificadores.',
    };
  }
  return {
    kind: 'incomplete',
    valid: false,
    error: 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) completo.',
  };
}

export async function lookupCnpjData(
  rawCnpj: string,
  signal?: AbortSignal
): Promise<CnpjLookupResult> {
  const digits = normalizeCnpjDigits(rawCnpj);
  if (!isValidCnpj(digits)) {
    throw new Error('CNPJ inválido. Verifique os 14 dígitos antes de consultar.');
  }

  const response = await fetch(`/api/cnpj/${digits}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  let payload: (Partial<CnpjLookupResult> & { error?: string }) | null = null;
  try {
    payload = (await response.json()) as Partial<CnpjLookupResult> & { error?: string };
  } catch {
    payload = null;
  }

  if (!response.ok || !payload || !payload.legalName) {
    throw new Error(payload?.error || 'Não foi possível consultar o CNPJ na BrasilAPI.');
  }

  return {
    cnpj: payload.cnpj || formatCnpjMask(digits),
    legalName: payload.legalName,
    tradeName: payload.tradeName || '',
    registrationStatus: payload.registrationStatus || '',
    phone: payload.phone || '',
    email: payload.email || '',
    cep: payload.cep || '',
    street: payload.street || '',
    number: payload.number || '',
    complement: payload.complement || '',
    neighborhood: payload.neighborhood || '',
    city: payload.city || '',
    state: (payload.state || '').toUpperCase().slice(0, 2),
    primaryCnae: payload.primaryCnae || '',
    provider: payload.provider || 'brasilapi',
  };
}

export async function lookupCpfData(params: {
  cpf: string;
  birthDate?: string;
  lgpdConsent: boolean;
  idToken: string;
  signal?: AbortSignal;
}): Promise<CpfLookupResult> {
  const digits = normalizeCpfDigits(params.cpf);
  if (!isValidCpf(digits)) {
    throw new Error('CPF inválido. Os dígitos verificadores não conferem.');
  }
  if (!params.lgpdConsent) {
    throw new Error('É necessário confirmar a autorização do titular (LGPD) antes de consultar o CPF.');
  }

  const response = await fetch('/api/cpf/lookup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      cpf: digits,
      birthDate: (params.birthDate || '').trim(),
      lgpdConsent: true,
    }),
    signal: params.signal,
  });

  let payload: (Partial<CpfLookupResult> & { error?: string }) | null = null;
  try {
    payload = (await response.json()) as Partial<CpfLookupResult> & { error?: string };
  } catch {
    payload = null;
  }

  if (!response.ok || !payload) {
    throw new Error(payload?.error || 'Falha ao validar ou consultar CPF.');
  }

  return {
    valid: Boolean(payload.valid),
    configured: Boolean(payload.configured),
    authorizedConsultationAvailable: Boolean(payload.authorizedConsultationAvailable),
    cpf: payload.cpf || formatCpfMask(digits),
    name: payload.name,
    birthDate: payload.birthDate,
    message: payload.message || 'CPF válido.',
  };
}
