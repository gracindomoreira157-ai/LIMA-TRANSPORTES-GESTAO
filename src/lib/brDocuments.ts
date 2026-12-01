export interface CnpjPartner {
  name: string;
  role: string;
}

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
  openingDate?: string;
  legalNature?: string;
  companySize?: string;
  shareCapital?: number;
  branchType?: string;
  secondaryCnaes?: string[];
  partners?: CnpjPartner[];
  provider?: 'brasilapi';
}

export interface CpfLookupResult {
  valid: boolean;
  configured: boolean;
  authorizedConsultationAvailable: boolean;
  cpf: string;
  name?: string;
  birthDate?: string;
  phone?: string;
  email?: string;
  cep?: string;
  street?: string;
  number?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  message: string;
}

export function normalizeCpfDigits(raw?: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, 11);
}

/**
 * Normalizes numeric and Receita Federal alphanumeric CNPJs (^[0-9A-Z]{12}[0-9]{2}$).
 */
export function normalizeCnpjDigits(raw?: string): string {
  return (raw || '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 14);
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
  const alnum = normalizeCnpjDigits(raw);
  if (/[A-Z]/.test(alnum) || alnum.length > 11) {
    return formatCnpjMask(alnum);
  }
  return formatCpfMask(alnum);
}

export function normalizePhoneDigits(raw?: string): string {
  let digits = (raw || '').replace(/\D/g, '');
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  return digits.slice(0, 11);
}

/**
 * Formats Brazilian mobile (11 digits: (11) 99999-9999) and landline (10 digits: (11) 3333-4444) numbers.
 */
export function formatBrazilianPhoneMask(raw?: string): string {
  const d = normalizePhoneDigits(raw);
  if (d.length === 0) return '';
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  const isMobile = d.length === 11 || d[2] === '9';
  if (isMobile) {
    if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7, 11)}`;
  }
  return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6, 10)}`;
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

/**
 * Validates both traditional numeric CNPJs and Receita Federal alphanumeric CNPJs
 * using the official ASCII-48 Modulo 11 check-digit rule.
 */
export function isValidCnpj(raw?: string): boolean {
  const normalized = normalizeCnpjDigits(raw);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(normalized)) return false;
  if (/^([0-9A-Z])\1{13}$/.test(normalized)) return false;

  const calcDigit = (slice: string, weights: number[]): number => {
    let total = 0;
    for (let i = 0; i < weights.length; i += 1) {
      total += (slice.charCodeAt(i) - 48) * weights[i];
    }
    const mod = total % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  const d1 = calcDigit(normalized.slice(0, 12), w1);
  if (d1 !== Number(normalized[12])) return false;
  const d2 = calcDigit(normalized.slice(0, 13), w2);
  return d2 === Number(normalized[13]);
}

export function validateCpfOrCnpj(raw?: string): {
  kind: 'empty' | 'incomplete' | 'cpf' | 'cnpj';
  valid: boolean;
  error?: string;
} {
  const normalized = normalizeCnpjDigits(raw);
  if (normalized.length === 0) return { kind: 'empty', valid: true };
  if (normalized.length === 11 && /^\d{11}$/.test(normalized)) {
    const ok = isValidCpf(normalized);
    return {
      kind: 'cpf',
      valid: ok,
      error: ok ? undefined : 'CPF inválido. Verifique os dígitos verificadores.',
    };
  }
  if (normalized.length === 14) {
    const ok = isValidCnpj(normalized);
    return {
      kind: 'cnpj',
      valid: ok,
      error: ok ? undefined : 'CNPJ inválido. Verifique os dígitos verificadores.',
    };
  }
  return {
    kind: 'incomplete',
    valid: false,
    error: 'Informe um CPF (11 dígitos) ou CNPJ (14 caracteres) completo.',
  };
}

export async function lookupCnpjData(
  rawCnpj: string,
  signal?: AbortSignal
): Promise<CnpjLookupResult> {
  const normalized = normalizeCnpjDigits(rawCnpj);
  if (!isValidCnpj(normalized)) {
    throw new Error('CNPJ inválido. Verifique os 14 caracteres e os dígitos verificadores antes de consultar.');
  }

  const response = await fetch(`/api/cnpj/${encodeURIComponent(normalized)}`, {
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
    cnpj: payload.cnpj || formatCnpjMask(normalized),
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
    openingDate: payload.openingDate || '',
    legalNature: payload.legalNature || '',
    companySize: payload.companySize || '',
    shareCapital: typeof payload.shareCapital === 'number' ? payload.shareCapital : undefined,
    branchType: payload.branchType || '',
    secondaryCnaes: Array.isArray(payload.secondaryCnaes) ? payload.secondaryCnaes : [],
    partners: Array.isArray(payload.partners) ? payload.partners : [],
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
    phone: payload.phone,
    email: payload.email,
    cep: payload.cep,
    street: payload.street,
    number: payload.number,
    neighborhood: payload.neighborhood,
    city: payload.city,
    state: payload.state,
    message: payload.message || 'CPF válido.',
  };
}
