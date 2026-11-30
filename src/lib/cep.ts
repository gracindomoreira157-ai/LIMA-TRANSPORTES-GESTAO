export interface CepLookupResult {
  cep: string;
  street: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  provider?: 'viacep' | 'brasilapi';
}

export function normalizeCepDigits(raw?: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, 8);
}

export function formatCepMask(raw?: string): string {
  const digits = normalizeCepDigits(raw);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function isValidCepDigits(raw?: string): boolean {
  return normalizeCepDigits(raw).length === 8;
}

export async function lookupAddressByCep(
  rawCep: string,
  signal?: AbortSignal
): Promise<CepLookupResult> {
  const digits = normalizeCepDigits(rawCep);
  if (digits.length !== 8) {
    throw new Error('Informe um CEP válido com 8 dígitos.');
  }

  const response = await fetch(`/api/cep/${digits}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  let payload: (Partial<CepLookupResult> & { error?: string }) | null = null;
  try {
    payload = (await response.json()) as Partial<CepLookupResult> & { error?: string };
  } catch {
    payload = null;
  }

  if (!response.ok || !payload || !payload.city) {
    throw new Error(payload?.error || 'Não foi possível consultar o CEP informado.');
  }

  return {
    cep: payload.cep || formatCepMask(digits),
    street: payload.street || '',
    complement: payload.complement || '',
    neighborhood: payload.neighborhood || '',
    city: payload.city || '',
    state: (payload.state || '').toUpperCase().slice(0, 2),
    provider: payload.provider,
  };
}
