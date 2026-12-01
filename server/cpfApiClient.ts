import {
  formatCpfMask,
  isValidCpf,
  normalizeCpfDigits,
  type CpfLookupResult,
} from '../src/lib/brDocuments';

export const CPF_API_TIMEOUT_MS = 10_000;
export const CPF_API_MAX_RETRIES = 2;
export const CPF_API_BASE_BACKOFF_MS = 300;

export type CpfApiMethod = 'GET' | 'POST';
export type CpfApiAuthType = 'bearer' | 'api_key';

export interface CpfApiEnvConfig {
  cloudFunctionUrl?: string;
  cloudFunctionSecret?: string;
  baseUrl?: string;
  route?: string;
  method?: string;
  authType?: string;
  apiUrl?: string;
  apiToken?: string;
  apiKey?: string;
}

export interface CpfApiRetryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: (message: string) => void;
}

export interface ExternalCpfRecord {
  CPF?: string | number | null;
  NASC?: string | null;
  NOME?: string | null;
  NOME_MAE?: string | null;
  NOME_PAI?: string | null;
  ORGAO_EMISSOR?: string | null;
  RENDA?: string | number | null;
  RG?: string | null;
  SEXO?: string | null;
  SO?: string | boolean | null;
  TITULO_ELEITOR?: string | null;
  UF_EMISSAO?: string | null;
  TELEFONE?: string | null;
  CELULAR?: string | null;
  EMAIL?: string | null;
  CEP?: string | null;
  LOGRADOURO?: string | null;
  ENDERECO?: string | null;
  NUMERO?: string | null;
  BAIRRO?: string | null;
  CIDADE?: string | null;
  MUNICIPIO?: string | null;
  UF?: string | null;
  ESTADO?: string | null;
}

export interface ExternalCpfEnvelope {
  dados?: ExternalCpfRecord[];
  parentes?: Array<{
    CPF_VINCULO?: string | number | null;
    NOME_VINCULO?: string | null;
    VINCULO?: string | null;
  }>;
  status?: number;
  name?: string;
  nome?: string;
  birthDate?: string;
  dataNascimento?: string;
  data_nascimento?: string;
  phone?: string;
  telefone?: string;
  email?: string;
  cep?: string;
  street?: string;
  logradouro?: string;
  number?: string;
  numero?: string;
  neighborhood?: string;
  bairro?: string;
  city?: string;
  cidade?: string;
  state?: string;
  uf?: string;
}

export interface ResolvedCpfApiConfig {
  endpointUrl: string;
  method: CpfApiMethod;
  authType: CpfApiAuthType;
  credential: string;
}

/**
 * Always masks CPF values for diagnostic logs so no personal identifier is ever logged.
 */
export function maskCpfForLogs(_rawCpf?: string): string {
  return '***.***.***-**';
}

export function isSafeHttpsEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.startsWith('169.254.')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Normalizes DD/MM/YYYY or YYYY-MM-DD birth dates into YYYY-MM-DD,
 * rejecting placeholder values such as "00/00/0000".
 */
export function normalizeBrazilianDate(rawDate?: string | null): string | undefined {
  const value = (rawDate || '').trim();
  if (!value) return undefined;

  let year = 0;
  let month = 0;
  let day = 0;

  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (brMatch) {
    day = Number(brMatch[1]);
    month = Number(brMatch[2]);
    year = Number(brMatch[3]);
  } else {
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (!isoMatch) return undefined;
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return undefined;
  }

  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return undefined;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Extracts only the minimum necessary registration fields (name, birthDate) from
 * either the { dados: [{ CPF, NOME, NASC, ... }], status } contract or a flat
 * authorized response, intentionally discarding sensitive non-essential PII
 * (RG, RENDA, TITULO_ELEITOR, NOME_MAE, NOME_PAI, parentes).
 */
function cleanOptionalField(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed || undefined;
}

export function parseCpfProviderResponse(payload: unknown): {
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
  providerStatus?: number;
  hasRecord: boolean;
} {
  if (!payload || typeof payload !== 'object') {
    return { hasRecord: false };
  }

  const envelope = payload as ExternalCpfEnvelope;
  const providerStatus = typeof envelope.status === 'number' ? envelope.status : undefined;

  if (Array.isArray(envelope.dados)) {
    const first = envelope.dados[0];
    if (!first || typeof first !== 'object') {
      return { providerStatus, hasRecord: false };
    }
    const resolvedName = cleanOptionalField(first.NOME, 120);
    const resolvedBirthDate = normalizeBrazilianDate(first.NASC);
    return {
      name: resolvedName,
      birthDate: resolvedBirthDate,
      phone: cleanOptionalField(first.CELULAR || first.TELEFONE, 32),
      email: cleanOptionalField(first.EMAIL, 160),
      cep: cleanOptionalField(first.CEP, 12),
      street: cleanOptionalField(first.LOGRADOURO || first.ENDERECO, 160),
      number: cleanOptionalField(first.NUMERO, 24),
      neighborhood: cleanOptionalField(first.BAIRRO, 80),
      city: cleanOptionalField(first.CIDADE || first.MUNICIPIO, 80),
      state: cleanOptionalField(first.UF || first.ESTADO, 4)?.toUpperCase(),
      providerStatus,
      hasRecord: Boolean(resolvedName || resolvedBirthDate || first.CPF),
    };
  }

  const resolvedName = cleanOptionalField(envelope.name || envelope.nome, 120);
  const resolvedBirthDate = normalizeBrazilianDate(
    envelope.birthDate || envelope.dataNascimento || envelope.data_nascimento
  );

  return {
    name: resolvedName,
    birthDate: resolvedBirthDate,
    phone: cleanOptionalField(envelope.phone || envelope.telefone, 32),
    email: cleanOptionalField(envelope.email, 160),
    cep: cleanOptionalField(envelope.cep, 12),
    street: cleanOptionalField(envelope.street || envelope.logradouro, 160),
    number: cleanOptionalField(envelope.number || envelope.numero, 24),
    neighborhood: cleanOptionalField(envelope.neighborhood || envelope.bairro, 80),
    city: cleanOptionalField(envelope.city || envelope.cidade, 80),
    state: cleanOptionalField(envelope.state || envelope.uf, 4)?.toUpperCase(),
    providerStatus,
    hasRecord: Boolean(resolvedName || resolvedBirthDate),
  };
}

export function resolveCpfApiConfig(envConfig?: CpfApiEnvConfig): ResolvedCpfApiConfig | null {
  const cloudFnUrl = (envConfig?.cloudFunctionUrl ?? process.env.CPF_CLOUD_FUNCTION_URL ?? '').trim();
  const cloudFnSecret = (
    envConfig?.cloudFunctionSecret ??
    process.env.CPF_CLOUD_FUNCTION_SECRET ??
    ''
  ).trim();

  if (cloudFnUrl) {
    return {
      endpointUrl: cloudFnUrl,
      method: 'POST',
      authType: 'bearer',
      credential: cloudFnSecret,
    };
  }

  const baseUrl = (envConfig?.baseUrl ?? process.env.CPF_API_BASE_URL ?? '').trim();
  const route = (envConfig?.route ?? process.env.CPF_API_ROUTE ?? '/consulta').trim();
  const legacyUrl = (envConfig?.apiUrl ?? process.env.CPF_API_URL ?? '').trim();
  const apiToken = (envConfig?.apiToken ?? process.env.CPF_API_TOKEN ?? '').trim();
  const apiKey = (envConfig?.apiKey ?? process.env.CPF_API_KEY ?? '').trim();

  let endpointUrl = '';
  if (baseUrl) {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const cleanRoute = route ? (route.startsWith('/') ? route : `/${route}`) : '';
    endpointUrl = `${cleanBase}${cleanRoute}`;
  } else if (legacyUrl) {
    endpointUrl = legacyUrl;
  }

  if (!endpointUrl) return null;

  const rawMethod = (envConfig?.method ?? process.env.CPF_API_METHOD ?? 'POST')
    .trim()
    .toUpperCase();
  const method: CpfApiMethod = rawMethod === 'GET' ? 'GET' : 'POST';

  const rawAuthType = (envConfig?.authType ?? process.env.CPF_API_AUTH_TYPE ?? '')
    .trim()
    .toLowerCase();

  let authType: CpfApiAuthType;
  let credential: string;
  if (rawAuthType === 'api_key' || rawAuthType === 'x-api-key' || (!rawAuthType && !apiToken && apiKey)) {
    authType = 'api_key';
    credential = apiKey || apiToken;
  } else {
    authType = 'bearer';
    credential = apiToken || apiKey;
  }

  return {
    endpointUrl,
    method,
    authType,
    credential,
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status >= 500 && status <= 599;
}

export async function lookupAuthorizedCpf(
  params: {
    cpf: string;
    birthDate?: string;
    lgpdConsent: boolean;
    requestedByUid?: string;
  },
  fetchImpl: typeof fetch = fetch,
  envConfig?: CpfApiEnvConfig,
  retryOptions?: CpfApiRetryOptions
): Promise<{ status: number; data?: CpfLookupResult; error?: string }> {
  // 1. Strip punctuation, validate 11 digits & Modulo-11 check digits BEFORE calling API
  const digits = normalizeCpfDigits(params.cpf);
  if (digits.length !== 11 || !isValidCpf(digits)) {
    return {
      status: 400,
      error: 'CPF inválido. Informe 11 dígitos válidos com dígitos verificadores corretos.',
    };
  }

  if (!params.lgpdConsent) {
    return {
      status: 400,
      error: 'Autorização do titular (LGPD) obrigatória para validar ou consultar CPF.',
    };
  }

  const formattedCpf = formatCpfMask(digits);
  const config = resolveCpfApiConfig(envConfig);

  if (!config) {
    return {
      status: 200,
      data: {
        valid: true,
        configured: false,
        authorizedConsultationAvailable: false,
        cpf: formattedCpf,
        message:
          'CPF matematicamente válido (dígitos verificadores conferem). Nenhuma API oficial de consulta cadastral está configurada no servidor; preencha o nome manualmente.',
      },
    };
  }

  if (!isSafeHttpsEndpoint(config.endpointUrl)) {
    return {
      status: 500,
      error: 'Endpoint de consulta de CPF configurado de forma inválida (HTTPS externo obrigatório).',
    };
  }

  const timeoutMs = retryOptions?.timeoutMs ?? CPF_API_TIMEOUT_MS;
  const maxRetries = Math.max(0, retryOptions?.maxRetries ?? CPF_API_MAX_RETRIES);
  const baseBackoffMs = Math.max(0, retryOptions?.baseBackoffMs ?? CPF_API_BASE_BACKOFF_MS);
  const sleep = retryOptions?.sleepImpl ?? defaultSleep;
  const log = retryOptions?.logger;

  // Build request URL & authentication headers (credentials never placed in query string)
  let requestUrl = config.endpointUrl;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'LimaTransportesGestao/1.0',
  };

  if (config.credential) {
    if (config.authType === 'api_key') {
      headers['X-API-Key'] = config.credential;
    } else {
      headers.Authorization = `Bearer ${config.credential}`;
    }
  }

  let body: string | undefined;
  if (config.method === 'GET') {
    const parsedUrl = new URL(config.endpointUrl);
    if (parsedUrl.pathname.includes('{{cpf}}') || parsedUrl.pathname.includes('%7B%7Bcpf%7D%7D')) {
      parsedUrl.pathname = parsedUrl.pathname
        .replace('{{cpf}}', encodeURIComponent(digits))
        .replace('%7B%7Bcpf%7D%7D', encodeURIComponent(digits));
    } else {
      parsedUrl.searchParams.set('cpf', digits);
    }
    requestUrl = parsedUrl.toString();
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({
      cpf: digits,
      birthDate: (params.birthDate || '').trim() || undefined,
      lgpdConsent: true,
      requestedByUid: params.requestedByUid || undefined,
    });
  }

  let lastResponse: Response | null = null;
  let lastErrorWasTimeout = false;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetchImpl(requestUrl, {
        method: config.method,
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      lastResponse = res;

      // Never retry 4xx client errors
      if (res.status >= 400 && res.status < 500) {
        break;
      }

      if (res.ok) {
        break;
      }

      // Retry 5xx with exponential backoff
      if (isRetryableStatus(res.status) && attempt < maxRetries) {
        const delayMs = baseBackoffMs * Math.pow(2, attempt);
        log?.(
          `[cpf-api] Upstream ${res.status} para CPF ${maskCpfForLogs(digits)} — tentativa ${attempt + 1}/${maxRetries + 1}; nova tentativa em ${delayMs}ms.`
        );
        await sleep(delayMs);
        continue;
      }
      break;
    } catch (err) {
      const errName = (err as { name?: string })?.name || '';
      lastErrorWasTimeout = errName === 'TimeoutError' || errName === 'AbortError';
      lastResponse = null;

      if (attempt < maxRetries) {
        const delayMs = baseBackoffMs * Math.pow(2, attempt);
        log?.(
          `[cpf-api] ${lastErrorWasTimeout ? 'Timeout' : 'Falha de rede'} para CPF ${maskCpfForLogs(digits)} — tentativa ${attempt + 1}/${maxRetries + 1}; nova tentativa em ${delayMs}ms.`
        );
        await sleep(delayMs);
        continue;
      }
    }
  }

  if (!lastResponse) {
    return {
      status: lastErrorWasTimeout ? 504 : 502,
      error: lastErrorWasTimeout
        ? 'Tempo limite excedido (10s) ao consultar o serviço autorizado de CPF.'
        : 'Não foi possível conectar ao serviço autorizado de consulta de CPF.',
    };
  }

  if (lastResponse.status === 400 || lastResponse.status === 422) {
    return {
      status: 400,
      error: 'CPF rejeitado pelo serviço de consulta cadastral.',
    };
  }
  if (lastResponse.status === 401 || lastResponse.status === 403) {
    return {
      status: 502,
      error: 'Falha de autenticação com o serviço configurado de consulta de CPF.',
    };
  }
  if (lastResponse.status === 404) {
    return {
      status: 404,
      error: 'CPF não localizado na base cadastral autorizada.',
    };
  }
  if (lastResponse.status === 429) {
    return {
      status: 429,
      error: 'Limite de consultas cadastrais atingido. Tente novamente em instantes.',
    };
  }
  if (!lastResponse.ok) {
    return {
      status: 502,
      error: 'Serviço autorizado de consulta de CPF indisponível no momento.',
    };
  }

  let rawJson: unknown;
  try {
    rawJson = await lastResponse.json();
  } catch {
    return {
      status: 502,
      error: 'Resposta inválida recebida do serviço de consulta de CPF.',
    };
  }

  const parsed = parseCpfProviderResponse(rawJson);
  if (parsed.providerStatus === 404 || !parsed.hasRecord) {
    return {
      status: 404,
      error: 'CPF não localizado na base cadastral autorizada.',
    };
  }

  return {
    status: 200,
    data: {
      valid: true,
      configured: true,
      authorizedConsultationAvailable: true,
      cpf: formattedCpf,
      name: parsed.name,
      birthDate: parsed.birthDate,
      phone: parsed.phone,
      email: parsed.email,
      cep: parsed.cep,
      street: parsed.street,
      number: parsed.number,
      neighborhood: parsed.neighborhood,
      city: parsed.city,
      state: parsed.state,
      message: parsed.name
        ? 'CPF validado e dados cadastrais básicos obtidos mediante consulta autorizada (LGPD).'
        : 'CPF validado na integração autorizada.',
    },
  };
}
