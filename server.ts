import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import type { Express, Request, Response, NextFunction } from 'express';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { formatCepMask, normalizeCepDigits, type CepLookupResult } from './src/lib/cep';
import {
  formatCnpjMask,
  formatCpfMask,
  isValidCnpj,
  normalizeCnpjDigits,
  normalizeCpfDigits,
  type CnpjLookupResult,
} from './src/lib/brDocuments';
import {
  isSafeHttpsEndpoint,
  lookupAuthorizedCpf,
  maskCpfForLogs,
  normalizeBrazilianDate,
  parseCpfProviderResponse,
  resolveCpfApiConfig,
} from './server/cpfApiClient';
import { CryptoService, maskBaseUrl } from './server/cryptoService';
import {
  ALLOWED_INTERNAL_CPF_FIELDS,
  CpfInvalidoError,
  CpfProvedorIndisponivelError,
  CpfProviderService,
  CpfRespostaInvalidaError,
  EncryptedFileCpfProviderStore,
  InMemoryCpfProviderStore,
  buildRequestBody,
  getByPath,
  toPublicProviderDto,
} from './server/cpfProviderEngine';

export {
  ALLOWED_INTERNAL_CPF_FIELDS,
  CpfInvalidoError,
  CpfProvedorIndisponivelError,
  CpfProviderService,
  CpfRespostaInvalidaError,
  CryptoService,
  EncryptedFileCpfProviderStore,
  InMemoryCpfProviderStore,
  buildRequestBody,
  getByPath,
  isSafeHttpsEndpoint,
  lookupAuthorizedCpf,
  maskBaseUrl,
  maskCpfForLogs,
  normalizeBrazilianDate,
  parseCpfProviderResponse,
  resolveCpfApiConfig,
  toPublicProviderDto,
};

export const SUPERADMIN_EMAIL =
  (process.env.SUPERADMIN_EMAIL || 'gracindomoreira157@gmail.com').trim().toLowerCase();

export const SUPERADMIN_EMAILS: string[] = Array.from(
  new Set(
    [
      SUPERADMIN_EMAIL,
      'vivendodemotos@gmail.com',
      ...(process.env.SUPERADMIN_EMAILS || '').split(','),
    ]
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  )
);

export function isServerSuperAdminEmail(email?: string | null): boolean {
  const normalized = (email || '').trim().toLowerCase();
  return Boolean(normalized) && SUPERADMIN_EMAILS.includes(normalized);
}

function resolveServerPort(): number {
  const portFlagIdx = process.argv.indexOf('--port');
  if (portFlagIdx !== -1 && process.argv[portFlagIdx + 1]) {
    const parsed = Number(process.argv[portFlagIdx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  if (Number.isFinite(envPort) && envPort > 0 && envPort !== nginxPort) {
    return envPort;
  }
  return Number(process.env.DEFAULT_APP_PORT) || 3000;
}

const PORT = resolveServerPort();
export const TRIAL_DURATION_DAYS = 7;

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return {};
  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
      return {};
    }
    return parsed;
  } catch {
    return {};
  }
}

const fbConfig = loadFirebaseConfig();
const adminApp = fbConfig.projectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: fbConfig.projectId })
  : null;

const adminDb = adminApp
  ? fbConfig.firestoreDatabaseId && fbConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(adminApp, fbConfig.firestoreDatabaseId)
    : getFirestore(adminApp)
  : null;

interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
}

interface WebhookLogEntry {
  id: string;
  receivedAt: string;
  eventType: string;
  resourceId: string;
  tenantId: string;
  planId: string;
  paymentStatus: string;
  signatureValid: boolean;
  firestoreSynced: boolean;
  note: string;
}

const recentWebhookLogs: WebhookLogEntry[] = [];

function pushWebhookLog(entry: WebhookLogEntry) {
  recentWebhookLogs.unshift(entry);
  if (recentWebhookLogs.length > 50) {
    recentWebhookLogs.length = 50;
  }
}

async function verifyFirebaseUser(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!adminApp) {
    res.status(503).json({ error: 'Firebase Admin não inicializado no servidor.' });
    return;
  }
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Token de autenticação ausente.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Token de autenticação inválido.' });
    return;
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(idToken);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'E-mail não verificado. Confirme seu e-mail antes de prosseguir.' });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Sessão expirada ou token inválido.' });
  }
}

function requireSuperAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const email = (req.user?.email || '').trim().toLowerCase();
  if (!req.user || !isServerSuperAdminEmail(email) || !req.user.email_verified) {
    res.status(403).json({ error: 'Acesso restrito ao superadministrador.' });
    return;
  }
  next();
}

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(value);
}

export function computeServerTrialDates(nowMs: number = Date.now()) {
  const trialStartMs = nowMs;
  const trialEndMs = nowMs + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;
  return {
    trialStartMs,
    trialEndMs,
    trialEndsAtISO: new Date(trialEndMs).toISOString().slice(0, 10),
  };
}

export const INFINITEPAY_API_BASE_URL = 'https://api.checkout.infinitepay.io';

export function buildInfinitePayOrderNsu(
  tenantId: string,
  planId: 'basico' | 'profissional',
  nowMs: number = Date.now()
): string {
  return `${tenantId}__${planId}__${Math.floor(nowMs)}`;
}

export function parseInfinitePayOrderNsu(
  orderNsu: unknown
): { tenantId: string; planId: 'basico' | 'profissional' } | null {
  if (typeof orderNsu !== 'string' || orderNsu.length > 160) return null;
  const parts = orderNsu.trim().split('__');
  if (parts.length < 2) return null;
  const [tenantId, planId] = parts;
  if (!isValidId(tenantId)) return null;
  if (planId !== 'basico' && planId !== 'profissional') return null;
  return { tenantId, planId };
}

export function verifyInfinitePayWebhookToken(
  req: {
    header: (name: string) => string | undefined;
    query?: Record<string, unknown>;
  },
  tokenOverride?: string
): boolean {
  const expected = (tokenOverride ?? process.env.INFINITEPAY_WEBHOOK_TOKEN ?? '').trim();
  if (!expected) return false;

  const headerToken = (req.header('x-webhook-token') || '').trim();
  const queryRaw = req.query?.token;
  const queryToken = typeof queryRaw === 'string' ? queryRaw.trim() : '';
  const candidate = headerToken || queryToken;
  if (!candidate) return false;

  const expectedBuf = Buffer.from(expected, 'utf-8');
  const candidateBuf = Buffer.from(candidate, 'utf-8');
  if (expectedBuf.length !== candidateBuf.length || expectedBuf.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

export function mapInfinitePayStatusToTenantStatus(
  paymentStatus: string,
  paid?: boolean
): 'active' | 'past_due' | 'cancelled' | 'trial' {
  if (paid === true) return 'active';
  switch ((paymentStatus || '').trim().toLowerCase()) {
    case 'paid':
    case 'settled':
    case 'approved':
    case 'authorized':
    case 'completed':
      return 'active';
    case 'created':
    case 'pending':
    case 'processing':
    case 'in_process':
    case 'waiting_payment':
      return 'past_due';
    case 'canceled':
    case 'cancelled':
    case 'refunded':
    case 'payment_failed':
    case 'failed':
    case 'rejected':
    case 'charged_back':
      return 'cancelled';
    default:
      return 'past_due';
  }
}

export interface InfinitePayPaymentCheckResult {
  ok: boolean;
  httpStatus: number;
  paid: boolean;
  paymentStatus: string;
  amount?: number;
  paidAmount?: number;
  installments?: number;
  captureMethod?: string;
  error?: string;
}

export async function verifyInfinitePayPaymentServerSide(
  params: {
    apiKey: string;
    orderNsu: string;
    handle?: string;
    transactionNsu?: string;
    slug?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<InfinitePayPaymentCheckResult> {
  const payload: Record<string, unknown> = {
    order_nsu: params.orderNsu,
  };
  const cleanHandle = (params.handle || '').trim().replace(/^\$/, '');
  if (cleanHandle) payload.handle = cleanHandle;
  if (params.transactionNsu && params.transactionNsu.trim()) {
    payload.transaction_nsu = params.transactionNsu.trim();
  }
  if (params.slug && params.slug.trim()) {
    payload.slug = params.slug.trim();
  }

  try {
    const ipRes = await fetchImpl(`${INFINITEPAY_API_BASE_URL}/payment_check`, {
      method: 'POST',
      headers: {
        'X-Api-Key': params.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });

    const ipData = (await ipRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!ipRes.ok) {
      return {
        ok: false,
        httpStatus: ipRes.status,
        paid: false,
        paymentStatus: `api_error_${ipRes.status}`,
        error:
          typeof ipData.message === 'string'
            ? ipData.message
            : typeof ipData.error === 'string'
            ? ipData.error
            : 'Cobrança não encontrada ou recusada na InfinitePay.',
      };
    }

    const paid = ipData.paid === true;
    const rawStatus =
      typeof ipData.status === 'string' && ipData.status.trim()
        ? ipData.status.trim().toLowerCase()
        : paid
        ? 'paid'
        : 'pending';

    return {
      ok: true,
      httpStatus: 200,
      paid,
      paymentStatus: paid ? 'paid' : rawStatus,
      amount: typeof ipData.amount === 'number' ? ipData.amount : undefined,
      paidAmount: typeof ipData.paid_amount === 'number' ? ipData.paid_amount : undefined,
      installments: typeof ipData.installments === 'number' ? ipData.installments : undefined,
      captureMethod: typeof ipData.capture_method === 'string' ? ipData.capture_method : undefined,
    };
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      paid: false,
      paymentStatus: 'network_error',
      error: 'Falha de comunicação com a API da InfinitePay.',
    };
  }
}

async function trySyncTenantInFirestore(
  tenantId: string,
  planId: string,
  orderNsu: string,
  slug: string,
  paymentStatus: string,
  paid: boolean
): Promise<{ synced: boolean; reason?: string }> {
  if (!adminDb || !isValidId(tenantId)) {
    return { synced: false, reason: 'Admin Firestore indisponível' };
  }
  const mappedStatus = mapInfinitePayStatusToTenantStatus(paymentStatus, paid);
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000);
  const nextMonthIso = nextMonth.toISOString().slice(0, 10);

  const updatePayload: Record<string, unknown> = {
    infinitePayOrderNsu: orderNsu.slice(0, 160),
    infinitePaySlug: slug.slice(0, 160),
    infinitePayStatus: paymentStatus.slice(0, 64),
    updatedAt: Timestamp.now(),
  };

  if (mappedStatus === 'active') {
    updatePayload.status = 'active';
    updatePayload.currentPeriodEnd = nextMonthIso;
    updatePayload.accessExpiresAt = Timestamp.fromDate(nextMonth);
    updatePayload.blockedReason = '';
    if (planId === 'basico' || planId === 'profissional') {
      updatePayload.planId = planId;
    }
  } else if (mappedStatus === 'past_due' || mappedStatus === 'cancelled') {
    updatePayload.status = mappedStatus;
    updatePayload.blockedReason = `Pagamento InfinitePay com status: ${paymentStatus}`;
  }

  try {
    await adminDb.collection('tenants').doc(tenantId).update(updatePayload);
    return { synced: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { synced: false, reason: msg };
  }
}

interface ViaCepResponse {
  cep?: string;
  logradouro?: string;
  complemento?: string;
  bairro?: string;
  localidade?: string;
  uf?: string;
  erro?: boolean | string;
}

interface BrasilApiCepResponse {
  cep?: string;
  street?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
}

const EXTERNAL_LOOKUP_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'LimaTransportesGestao/1.0 (+https://brasilapi.com.br)',
};

export async function lookupCepAddress(
  rawCep: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ status: number; data?: CepLookupResult; error?: string }> {
  const digits = normalizeCepDigits(rawCep);
  if (digits.length !== 8) {
    return { status: 400, error: 'CEP inválido. Informe 8 dígitos.' };
  }

  let providerFailed = false;

  // Primary: ViaCEP
  try {
    const res = await fetchImpl(`https://viacep.com.br/ws/${digits}/json/`, {
      headers: EXTERNAL_LOOKUP_HEADERS,
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const json = (await res.json()) as ViaCepResponse;
      if (json.erro === true || json.erro === 'true') {
        return { status: 404, error: 'CEP não encontrado.' };
      }
      if (json.localidade) {
        return {
          status: 200,
          data: {
            cep: formatCepMask(json.cep || digits),
            street: (json.logradouro || '').trim(),
            complement: (json.complemento || '').trim(),
            neighborhood: (json.bairro || '').trim(),
            city: (json.localidade || '').trim(),
            state: (json.uf || '').trim().toUpperCase().slice(0, 2),
            provider: 'viacep',
          },
        };
      }
    } else if (res.status === 400 || res.status === 404) {
      return { status: 404, error: 'CEP não encontrado.' };
    } else {
      providerFailed = true;
    }
  } catch {
    providerFailed = true;
  }

  // Fallback: BrasilAPI
  try {
    const res = await fetchImpl(`https://brasilapi.com.br/api/cep/v1/${digits}`, {
      headers: EXTERNAL_LOOKUP_HEADERS,
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const json = (await res.json()) as BrasilApiCepResponse;
      if (json.city) {
        return {
          status: 200,
          data: {
            cep: formatCepMask(json.cep || digits),
            street: (json.street || '').trim(),
            complement: '',
            neighborhood: (json.neighborhood || '').trim(),
            city: (json.city || '').trim(),
            state: (json.state || '').trim().toUpperCase().slice(0, 2),
            provider: 'brasilapi',
          },
        };
      }
    } else if (res.status === 404) {
      return { status: 404, error: 'CEP não encontrado.' };
    }
  } catch {
    providerFailed = true;
  }

  return {
    status: providerFailed ? 502 : 404,
    error: providerFailed
      ? 'Serviço de busca de CEP temporariamente indisponível. Preencha o endereço manualmente.'
      : 'CEP não encontrado.',
  };
}

interface BrasilApiCnpjSecondaryCnae {
  codigo?: number | string;
  descricao?: string;
}

interface BrasilApiCnpjPartner {
  nome_socio?: string;
  qualificacao_socio?: string;
}

interface BrasilApiCnpjResponse {
  cnpj?: string;
  razao_social?: string;
  nome_fantasia?: string;
  descricao_situacao_cadastral?: string;
  data_inicio_atividade?: string;
  natureza_juridica?: string;
  porte?: string;
  capital_social?: number | string;
  descricao_identificador_matriz_filial?: string;
  ddd_telefone_1?: string;
  ddd_telefone_2?: string;
  email?: string | null;
  cep?: string;
  descricao_tipo_de_logradouro?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  municipio?: string;
  uf?: string;
  cnae_fiscal?: number | string;
  cnae_fiscal_descricao?: string;
  cnaes_secundarios?: BrasilApiCnpjSecondaryCnae[];
  qsa?: BrasilApiCnpjPartner[];
}

function formatBrPhoneFromDdd(raw?: string | null): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  return (raw || '').trim();
}

export async function lookupCnpjData(
  rawCnpj: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ status: number; data?: CnpjLookupResult; error?: string }> {
  const normalized = normalizeCnpjDigits(rawCnpj);
  if (!isValidCnpj(normalized)) {
    return {
      status: 400,
      error: 'CNPJ inválido. Verifique os 14 caracteres e os dígitos verificadores.',
    };
  }

  try {
    const res = await fetchImpl(
      `https://brasilapi.com.br/api/cnpj/v1/${encodeURIComponent(normalized)}`,
      {
        headers: EXTERNAL_LOOKUP_HEADERS,
        signal: AbortSignal.timeout(8000),
      }
    );

    if (res.status === 400) {
      return { status: 400, error: 'CNPJ inválido ou mal formatado na consulta à BrasilAPI.' };
    }
    if (res.status === 404) {
      return { status: 404, error: 'CNPJ não encontrado na base da Receita Federal.' };
    }
    if (res.status === 429) {
      return {
        status: 429,
        error:
          'Limite temporário de consultas na BrasilAPI atingido. Aguarde alguns segundos e tente novamente.',
      };
    }
    if (res.status === 503) {
      return {
        status: 503,
        error:
          'A BrasilAPI (Minha Receita) excedeu o tempo limite de resposta (503). Tente novamente em instantes ou preencha manualmente.',
      };
    }
    if (!res.ok) {
      return {
        status: 502,
        error: 'Serviço da BrasilAPI temporariamente indisponível. Preencha os dados manualmente.',
      };
    }

    const json = (await res.json()) as BrasilApiCnpjResponse;
    const legalName = (json.razao_social || '').trim();
    if (!legalName) {
      return { status: 404, error: 'CNPJ sem razão social disponível na base consultada.' };
    }

    const streetPrefix = (json.descricao_tipo_de_logradouro || '').trim();
    const streetName = (json.logradouro || '').trim();
    const fullStreet =
      streetPrefix && streetName && !streetName.toUpperCase().startsWith(streetPrefix.toUpperCase())
        ? `${streetPrefix} ${streetName}`.trim()
        : streetName;

    const cnaeCode = json.cnae_fiscal ? String(json.cnae_fiscal).trim() : '';
    const cnaeDesc = (json.cnae_fiscal_descricao || '').trim();
    const primaryCnae = cnaeCode && cnaeDesc ? `${cnaeCode} - ${cnaeDesc}` : cnaeDesc || cnaeCode;

    const secondaryCnaes = Array.isArray(json.cnaes_secundarios)
      ? json.cnaes_secundarios
          .map((item) => {
            const code = item.codigo ? String(item.codigo).trim() : '';
            const desc = (item.descricao || '').trim();
            return code && desc ? `${code} - ${desc}` : desc || code;
          })
          .filter(Boolean)
          .slice(0, 6)
      : [];

    const partners = Array.isArray(json.qsa)
      ? json.qsa
          .map((p) => ({
            name: (p.nome_socio || '').trim(),
            role: (p.qualificacao_socio || '').trim(),
          }))
          .filter((p) => p.name.length > 0)
          .slice(0, 8)
      : [];

    const rawPhone = (json.ddd_telefone_1 || json.ddd_telefone_2 || '').trim();
    const cepDigits = normalizeCepDigits(json.cep || '');
    const numericCapital =
      typeof json.capital_social === 'number'
        ? json.capital_social
        : typeof json.capital_social === 'string' && json.capital_social.trim()
        ? Number(json.capital_social)
        : undefined;

    return {
      status: 200,
      data: {
        cnpj: formatCnpjMask(json.cnpj || normalized),
        legalName,
        tradeName: (json.nome_fantasia || '').trim(),
        registrationStatus: (json.descricao_situacao_cadastral || '').trim(),
        phone: formatBrPhoneFromDdd(rawPhone),
        email: (json.email || '').trim().toLowerCase(),
        cep: cepDigits.length === 8 ? formatCepMask(cepDigits) : '',
        street: fullStreet,
        number: (json.numero || '').trim(),
        complement: (json.complemento || '').trim(),
        neighborhood: (json.bairro || '').trim(),
        city: (json.municipio || '').trim(),
        state: (json.uf || '').trim().toUpperCase().slice(0, 2),
        primaryCnae,
        openingDate: (json.data_inicio_atividade || '').trim(),
        legalNature: (json.natureza_juridica || '').trim(),
        companySize: (json.porte || '').trim(),
        shareCapital:
          typeof numericCapital === 'number' && Number.isFinite(numericCapital)
            ? numericCapital
            : undefined,
        branchType: (json.descricao_identificador_matriz_filial || '').trim(),
        secondaryCnaes,
        partners,
        provider: 'brasilapi',
      },
    };
  } catch {
    return {
      status: 502,
      error: 'Serviço da BrasilAPI temporariamente indisponível. Você pode preencher manualmente.',
    };
  }
}

function createSlidingWindowRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      res.status(429).json({
        error: 'Muitas consultas em sequência. Aguarde alguns segundos antes de tentar novamente.',
      });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 1000) {
      for (const [k, list] of hits.entries()) {
        if (list.every((ts) => ts <= cutoff)) hits.delete(k);
      }
    }
    next();
  };
}

export interface CreateApiAppOptions {
  cpfProviderService?: CpfProviderService;
  authMiddleware?: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void | Promise<void>;
  superAdminMiddleware?: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  fetchImpl?: typeof fetch;
}

export function createApiApp(options?: CreateApiAppOptions): Express {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));
  const lookupRateLimit = createSlidingWindowRateLimiter(45, 60_000);
  const authGuard = options?.authMiddleware ?? verifyFirebaseUser;
  const superAdminGuard = options?.superAdminMiddleware ?? requireSuperAdmin;
  const httpFetch = options?.fetchImpl ?? fetch;
  const cpfProviderService =
    options?.cpfProviderService ??
    new CpfProviderService(new EncryptedFileCpfProviderStore(), new CryptoService());

  app.get('/api/health', async (_req, res) => {
    const hasDbProvider = await cpfProviderService.hasActiveProvider();
    res.json({
      ok: true,
      infinitePayConfigured: Boolean((process.env.INFINITEPAY_API_KEY || '').trim()),
      infinitePayHandleConfigured: Boolean((process.env.INFINITEPAY_HANDLE || '').trim()),
      webhookTokenConfigured: Boolean((process.env.INFINITEPAY_WEBHOOK_TOKEN || '').trim()),
      cpfConsultationConfigured: Boolean(
        hasDbProvider ||
          process.env.CPF_CLOUD_FUNCTION_URL ||
          process.env.CPF_API_BASE_URL ||
          process.env.CPF_API_URL
      ),
      superadminConfigured: Boolean(SUPERADMIN_EMAIL),
    });
  });

  // CEP lookup API (ViaCEP + BrasilAPI fallback)
  app.get('/api/cep/:cep', lookupRateLimit, async (req, res) => {
    const result = await lookupCepAddress(req.params.cep || '');
    if (result.status === 200 && result.data) {
      res.json(result.data);
      return;
    }
    res.status(result.status).json({ error: result.error || 'CEP não encontrado.' });
  });

  // CNPJ lookup API (BrasilAPI v1 — Minha Receita)
  app.get('/api/cnpj/:cnpj', lookupRateLimit, async (req, res) => {
    const result = await lookupCnpjData(req.params.cnpj || '');
    if (result.status === 200 && result.data) {
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.json(result.data);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.status).json({ error: result.error || 'CNPJ não encontrado.' });
  });

  // CPF check-digit validation + configurable admin provider engine (or env fallback), LGPD compliant
  app.post('/api/cpf/lookup', lookupRateLimit, authGuard, async (req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body as {
      cpf?: unknown;
      birthDate?: unknown;
      lgpdConsent?: unknown;
      finalidade?: unknown;
    };

    const rawCpf = typeof body.cpf === 'string' ? body.cpf : '';
    const lgpdConsent = body.lgpdConsent === true;
    const finalidade =
      typeof body.finalidade === 'string' && body.finalidade.trim()
        ? body.finalidade.trim().slice(0, 120)
        : 'cadastro_cliente';

    if (!lgpdConsent) {
      res.status(400).json({
        error: 'Autorização do titular (LGPD) obrigatória para validar ou consultar CPF.',
      });
      return;
    }

    // Prefer active configurable provider from Admin Panel
    if (await cpfProviderService.hasActiveProvider()) {
      try {
        const consultation = await cpfProviderService.consultar(rawCpf, finalidade);
        if (!consultation.found || consultation.status === 404) {
          res.status(404).json({ error: 'CPF não localizado na base do provedor ativo.' });
          return;
        }
        const digits = normalizeCpfDigits(rawCpf);
        const d = consultation.dados;
        res.status(200).json({
          valid: true,
          configured: true,
          authorizedConsultationAvailable: true,
          cpf: formatCpfMask(digits),
          name: d.nome,
          birthDate: d.dataNascimento,
          phone: d.telefone,
          email: d.email,
          cep: d.cep,
          street: d.logradouro,
          number: d.numero,
          neighborhood: d.bairro,
          city: d.cidade,
          state: d.uf,
          message: d.nome
            ? `CPF validado e dados permitidos preenchidos via provedor ativo (${consultation.providerNome}).`
            : `CPF validado via provedor ativo (${consultation.providerNome}).`,
        });
        return;
      } catch (err) {
        if (err instanceof CpfInvalidoError) {
          res.status(err.statusCode).json({ error: err.message, code: err.code });
          return;
        }
        if (err instanceof CpfProvedorIndisponivelError || err instanceof CpfRespostaInvalidaError) {
          res.status(err.statusCode).json({ error: err.message, code: err.code });
          return;
        }
        res.status(502).json({ error: 'Falha ao consultar o provedor de CPF ativo.' });
        return;
      }
    }

    const result = await lookupAuthorizedCpf({
      cpf: rawCpf,
      birthDate: typeof body.birthDate === 'string' ? body.birthDate : undefined,
      lgpdConsent,
      requestedByUid: req.user?.uid,
    });

    if (result.status === 200 && result.data) {
      res.json(result.data);
      return;
    }
    res.status(result.status).json({ error: result.error || 'Erro ao validar CPF.' });
  });

  // Authoritative server-side check of whether the authenticated user matches configured SUPERADMIN_EMAILS
  app.post('/api/auth/session-context', verifyFirebaseUser, (req: AuthenticatedRequest, res) => {
    const email = (req.user?.email || '').trim().toLowerCase();
    res.json({
      uid: req.user?.uid,
      email,
      isConfiguredSuperAdmin: isServerSuperAdminEmail(email),
      serverTimeMs: Date.now(),
    });
  });

  // Register a new company tenant with server-calculated 7-day free trial
  app.post('/api/tenants/register', verifyFirebaseUser, async (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      companyName?: unknown;
      cnpj?: unknown;
      phone?: unknown;
      city?: unknown;
      state?: unknown;
      planId?: unknown;
      requestedRole?: unknown;
    };

    if (
      body.requestedRole !== undefined &&
      body.requestedRole !== 'COMPANY_OWNER'
    ) {
      res.status(403).json({
        error: 'Cadastro público não pode atribuir papéis administrativos.',
      });
      return;
    }

    const companyName = typeof body.companyName === 'string' ? body.companyName.trim() : '';
    if (companyName.length < 2 || companyName.length > 120) {
      res.status(400).json({ error: 'Nome da transportadora inválido (2 a 120 caracteres).' });
      return;
    }

    const planId = body.planId === 'profissional' ? 'profissional' : 'basico';
    const uid = req.user!.uid;
    const email = (req.user?.email || '').trim().toLowerCase();
    if (isServerSuperAdminEmail(email)) {
      res.status(403).json({ error: 'Conta SUPER_ADMIN não deve ser registrada como assinante.' });
      return;
    }

    const tenantId = `ten_${uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20)}`;
    const { trialStartMs, trialEndMs, trialEndsAtISO } = computeServerTrialDates();
    const cnpj = typeof body.cnpj === 'string' ? body.cnpj.trim().slice(0, 24) : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 32) : '';
    const city = typeof body.city === 'string' ? body.city.trim().slice(0, 80) : '';
    const state = typeof body.state === 'string' ? body.state.trim().toUpperCase().slice(0, 4) : '';
    const displayName = (req.user?.name || companyName).trim().slice(0, 100);

    if (adminDb) {
      try {
        const existingSnap = await adminDb.collection('tenants').doc(tenantId).get();
        if (existingSnap.exists) {
          const existingData = existingSnap.data() as {
            planId?: string;
            trialStartAt?: Timestamp;
            trialEndAt?: Timestamp;
            trialEndsAt?: string;
          };
          res.status(200).json({
            ok: true,
            mode: 'admin_sdk',
            alreadyExists: true,
            tenantId,
            role: 'COMPANY_OWNER',
            planId: existingData.planId || planId,
            trialStartMs: existingData.trialStartAt?.toMillis() ?? trialStartMs,
            trialEndMs: existingData.trialEndAt?.toMillis() ?? trialEndMs,
            trialEndsAtISO: existingData.trialEndsAt || trialEndsAtISO,
          });
          return;
        }

        const nowTs = Timestamp.fromMillis(trialStartMs);
        const endTs = Timestamp.fromMillis(trialEndMs);
        const batch = adminDb.batch();

        batch.set(adminDb.collection('tenants').doc(tenantId), {
          id: tenantId,
          ownerUid: uid,
          ownerEmail: email,
          companyName,
          cnpj,
          phone,
          city,
          state,
          planId,
          status: 'trial',
          trialStartAt: nowTs,
          trialEndAt: endTs,
          trialEndsAt: trialEndsAtISO,
          currentPeriodEnd: trialEndsAtISO,
          accessExpiresAt: endTs,
          blockedReason: '',
          infinitePayOrderNsu: '',
          infinitePaySlug: '',
          infinitePayStatus: '',
          createdAt: nowTs,
          updatedAt: nowTs,
        });

        batch.set(adminDb.collection('tenants').doc(tenantId).collection('members').doc(uid), {
          uid,
          tenantId,
          email,
          displayName,
          role: 'COMPANY_OWNER',
          permissions: {
            dashboard: true,
            clients: true,
            vehicles: true,
            freights: true,
            quotes: true,
            financial: true,
            reports: true,
            team: true,
            billing: true,
          },
          active: true,
          createdAt: nowTs,
          updatedAt: nowTs,
        });

        batch.set(adminDb.collection('users').doc(uid), {
          uid,
          email,
          displayName,
          phone,
          role: 'COMPANY_OWNER',
          tenantId,
          active: true,
          createdAt: nowTs,
          updatedAt: nowTs,
        });

        await batch.commit();
        res.status(201).json({
          ok: true,
          mode: 'admin_sdk',
          tenantId,
          role: 'COMPANY_OWNER',
          planId,
          trialStartMs,
          trialEndMs,
          trialEndsAtISO,
        });
        return;
      } catch {
        // Starter Tier projects deny server-side Admin Firestore writes (PERMISSION_DENIED).
        // Fall through to rules-enforced client batch using the server-calculated trial window.
      }
    }

    res.json({
      ok: true,
      mode: 'rules_enforced',
      tenantId,
      role: 'COMPANY_OWNER',
      planId,
      trialStartMs,
      trialEndMs,
      trialEndsAtISO,
    });
  });

  // --- InfinitePay Integrated Checkout (Server-side X-Api-Key + Authoritative /payment_check) ---
  app.post('/api/infinitepay/create-checkout', authGuard, async (req: AuthenticatedRequest, res) => {
    const apiKey = (process.env.INFINITEPAY_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({
        configured: false,
        error: 'Chave da InfinitePay não configurada no servidor (INFINITEPAY_API_KEY).',
      });
      return;
    }

    const { tenantId, planId, planName, priceMonthly } = req.body as {
      tenantId?: unknown;
      planId?: unknown;
      planName?: unknown;
      priceMonthly?: unknown;
    };

    if (!isValidId(tenantId)) {
      res.status(400).json({ error: 'tenantId inválido.' });
      return;
    }
    if (planId !== 'basico' && planId !== 'profissional') {
      res.status(400).json({ error: 'Plano inválido. Selecione Básico ou Profissional.' });
      return;
    }

    let numericPrice = Number(priceMonthly);
    let resolvedPlanName =
      typeof planName === 'string' && planName.trim().length > 0
        ? planName.trim().slice(0, 60)
        : planId === 'profissional'
        ? 'Profissional'
        : 'Básico';
    let resolvedHandle = (process.env.INFINITEPAY_HANDLE || '').trim().replace(/^\$/, '');

    // Prefer authoritative Firestore plan price and optional plan tag/handle when Admin Firestore is permitted
    if (adminDb) {
      try {
        const planSnap = await adminDb.collection('plans').doc(planId).get();
        if (planSnap.exists) {
          const planData = planSnap.data() as {
            priceMonthly?: number;
            name?: string;
            infinitePayPlanCode?: string;
          };
          if (typeof planData.priceMonthly === 'number' && planData.priceMonthly > 0) {
            numericPrice = planData.priceMonthly;
          }
          if (typeof planData.name === 'string' && planData.name.trim()) {
            resolvedPlanName = planData.name.trim().slice(0, 60);
          }
          if (!resolvedHandle && typeof planData.infinitePayPlanCode === 'string' && planData.infinitePayPlanCode.trim()) {
            resolvedHandle = planData.infinitePayPlanCode.trim().replace(/^\$/, '');
          }
        }
      } catch {
        // Fallback to validated request payload when Admin Firestore is unavailable on Starter Tier
      }
    }

    if (!Number.isFinite(numericPrice) || numericPrice <= 0 || numericPrice > 100000) {
      res.status(400).json({ error: 'Valor da mensalidade inválido.' });
      return;
    }

    const amountCents = Math.round(numericPrice * 100);
    const orderNsu = buildInfinitePayOrderNsu(tenantId, planId);
    const rawAppUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const normalizedAppUrl = rawAppUrl.replace(/\/$/, '');
    const payerEmail = (req.user?.email || '').trim();
    const payerName = typeof req.user?.name === 'string' ? req.user.name.trim().slice(0, 100) : '';

    const ipPayload: Record<string, unknown> = {
      order_nsu: orderNsu,
      items: [
        {
          quantity: 1,
          price: amountCents,
          description: `LIMA TRANSPORTES GESTÃO - Plano ${resolvedPlanName}`,
        },
      ],
      redirect_url: `${normalizedAppUrl}/assinatura?ip_return=1&order_nsu=${encodeURIComponent(orderNsu)}`,
    };

    if (resolvedHandle) {
      ipPayload.handle = resolvedHandle;
    }
    if (payerEmail || payerName) {
      ipPayload.customer = {
        ...(payerName ? { name: payerName } : {}),
        ...(payerEmail ? { email: payerEmail } : {}),
      };
    }
    if (normalizedAppUrl.startsWith('https://')) {
      const webhookToken = (process.env.INFINITEPAY_WEBHOOK_TOKEN || '').trim();
      ipPayload.webhook_url = webhookToken
        ? `${normalizedAppUrl}/api/infinitepay/webhook?token=${encodeURIComponent(webhookToken)}`
        : `${normalizedAppUrl}/api/infinitepay/webhook`;
    }

    try {
      const ipRes = await httpFetch(`${INFINITEPAY_API_BASE_URL}/links`, {
        method: 'POST',
        headers: {
          'X-Api-Key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(ipPayload),
        signal: AbortSignal.timeout(10_000),
      });

      const ipData = (await ipRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!ipRes.ok) {
        res.status(ipRes.status).json({
          error:
            typeof ipData.message === 'string'
              ? ipData.message
              : typeof ipData.error === 'string'
              ? ipData.error
              : 'Erro ao gerar link de pagamento na InfinitePay.',
        });
        return;
      }

      const rawUrl =
        typeof ipData.url === 'string'
          ? ipData.url
          : typeof ipData.checkout_url === 'string'
          ? ipData.checkout_url
          : typeof ipData.link === 'string'
          ? ipData.link
          : '';

      if (!rawUrl.startsWith('https://')) {
        res.status(502).json({
          error: 'A API da InfinitePay não retornou uma URL HTTPS válida de checkout.',
        });
        return;
      }

      const slug = typeof ipData.slug === 'string' ? ipData.slug : '';

      res.json({
        orderNsu,
        slug,
        checkoutUrl: rawUrl,
        amountCents,
      });
    } catch {
      res.status(502).json({ error: 'Falha de comunicação com a API da InfinitePay.' });
    }
  });

  app.post('/api/infinitepay/verify-payment', authGuard, async (req: AuthenticatedRequest, res) => {
    const apiKey = (process.env.INFINITEPAY_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({
        configured: false,
        error: 'Chave da InfinitePay não configurada no servidor (INFINITEPAY_API_KEY).',
      });
      return;
    }

    const { tenantId, orderNsu, transactionNsu, slug } = req.body as {
      tenantId?: unknown;
      orderNsu?: unknown;
      transactionNsu?: unknown;
      slug?: unknown;
    };

    if (!isValidId(tenantId)) {
      res.status(400).json({ error: 'tenantId inválido.' });
      return;
    }

    const parsedOrder = parseInfinitePayOrderNsu(orderNsu);
    if (!parsedOrder) {
      res.status(400).json({ error: 'Informe um identificador de pedido (orderNsu) válido.' });
      return;
    }
    if (parsedOrder.tenantId !== tenantId) {
      res.status(403).json({ error: 'Este pagamento não pertence à empresa autenticada.' });
      return;
    }

    const cleanSlug = typeof slug === 'string' ? slug.trim().slice(0, 160) : '';
    const cleanTxNsu = typeof transactionNsu === 'string' ? transactionNsu.trim().slice(0, 160) : '';

    const check = await verifyInfinitePayPaymentServerSide(
      {
        apiKey,
        orderNsu: String(orderNsu).trim(),
        handle: process.env.INFINITEPAY_HANDLE,
        transactionNsu: cleanTxNsu || undefined,
        slug: cleanSlug || undefined,
      },
      httpFetch
    );

    if (!check.ok) {
      res.status(check.httpStatus).json({
        error: check.error || 'Falha ao consultar status do pagamento na InfinitePay.',
      });
      return;
    }

    const mappedTenantStatus = mapInfinitePayStatusToTenantStatus(check.paymentStatus, check.paid);
    const syncResult = await trySyncTenantInFirestore(
      tenantId,
      parsedOrder.planId,
      String(orderNsu).trim(),
      cleanSlug,
      check.paymentStatus,
      check.paid
    );

    res.json({
      verifiedByServer: true,
      orderNsu: String(orderNsu).trim(),
      slug: cleanSlug,
      paymentStatus: check.paymentStatus,
      paid: check.paid,
      approved: mappedTenantStatus === 'active',
      captureMethod: check.captureMethod || null,
      mappedTenantStatus,
      syncedToFirestore: syncResult.synced,
      syncNote: syncResult.reason || null,
    });
  });

  app.post('/api/infinitepay/webhook', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const orderNsu = typeof body.order_nsu === 'string' ? body.order_nsu.trim() : '';
    const slug =
      typeof body.invoice_slug === 'string'
        ? body.invoice_slug.trim()
        : typeof body.slug === 'string'
        ? body.slug.trim()
        : '';
    const transactionNsu = typeof body.transaction_nsu === 'string' ? body.transaction_nsu.trim() : '';
    const eventType =
      typeof body.event === 'string'
        ? body.event.trim()
        : typeof body.status === 'string'
        ? body.status.trim()
        : 'payment_event';

    const webhookTokenConfigured = Boolean((process.env.INFINITEPAY_WEBHOOK_TOKEN || '').trim());
    if (webhookTokenConfigured && !verifyInfinitePayWebhookToken(req)) {
      pushWebhookLog({
        id: crypto.randomUUID(),
        receivedAt: new Date().toISOString(),
        eventType,
        resourceId: orderNsu || '-',
        tenantId: '-',
        planId: '-',
        paymentStatus: 'rejected_token',
        signatureValid: false,
        firestoreSynced: false,
        note: 'Token de autenticação do webhook InfinitePay ausente ou inválido.',
      });
      res.status(401).json({ error: 'Token de webhook InfinitePay inválido.' });
      return;
    }

    const parsedOrder = parseInfinitePayOrderNsu(orderNsu);
    if (!parsedOrder) {
      pushWebhookLog({
        id: crypto.randomUUID(),
        receivedAt: new Date().toISOString(),
        eventType,
        resourceId: orderNsu || '-',
        tenantId: '-',
        planId: '-',
        paymentStatus: 'rejected_order_nsu',
        signatureValid: false,
        firestoreSynced: false,
        note: 'Payload de webhook rejeitado: order_nsu ausente ou fora do padrão da plataforma.',
      });
      res.status(401).json({ error: 'Payload de webhook InfinitePay inválido ou não autorizado.' });
      return;
    }

    const apiKey = (process.env.INFINITEPAY_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({ error: 'INFINITEPAY_API_KEY não configurada no servidor.' });
      return;
    }

    // Never trust unauthenticated webhook payload fields directly:
    // always confirm payment status directly with InfinitePay's /payment_check API.
    const check = await verifyInfinitePayPaymentServerSide(
      {
        apiKey,
        orderNsu,
        handle: process.env.INFINITEPAY_HANDLE,
        transactionNsu: transactionNsu || undefined,
        slug: slug || undefined,
      },
      httpFetch
    );

    if (!check.ok) {
      pushWebhookLog({
        id: crypto.randomUUID(),
        receivedAt: new Date().toISOString(),
        eventType,
        resourceId: orderNsu,
        tenantId: parsedOrder.tenantId,
        planId: parsedOrder.planId,
        paymentStatus: check.paymentStatus,
        signatureValid: false,
        firestoreSynced: false,
        note: 'Falha ao confirmar transação na API /payment_check da InfinitePay.',
      });
      res.status(502).json({ error: 'Falha ao confirmar pagamento na API da InfinitePay.' });
      return;
    }

    const syncResult = await trySyncTenantInFirestore(
      parsedOrder.tenantId,
      parsedOrder.planId,
      orderNsu,
      slug,
      check.paymentStatus,
      check.paid
    );

    pushWebhookLog({
      id: crypto.randomUUID(),
      receivedAt: new Date().toISOString(),
      eventType,
      resourceId: orderNsu,
      tenantId: parsedOrder.tenantId,
      planId: parsedOrder.planId,
      paymentStatus: check.paymentStatus,
      signatureValid: true,
      firestoreSynced: syncResult.synced,
      note: syncResult.synced
        ? `Pagamento confirmado via InfinitePay (${check.captureMethod || 'checkout'}) e sincronizado no Firestore.`
        : syncResult.reason || 'Aguardando IAM/Superadmin.',
    });

    res.status(200).json({
      received: true,
      paid: check.paid,
      paymentStatus: check.paymentStatus,
      synced: syncResult.synced,
    });
  });

  app.get('/api/admin/webhook-events', authGuard, superAdminGuard, (_req, res) => {
    res.json({
      infinitePayConfigured: Boolean((process.env.INFINITEPAY_API_KEY || '').trim()),
      infinitePayHandleConfigured: Boolean((process.env.INFINITEPAY_HANDLE || '').trim()),
      webhookTokenConfigured: Boolean((process.env.INFINITEPAY_WEBHOOK_TOKEN || '').trim()),
      events: recentWebhookLogs,
    });
  });

  // --- Superadmin Configurable CPF Providers (AES-256-GCM encrypted, masked GET, POST-only) ---
  app.get('/api/admin/providers', authGuard, superAdminGuard, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const providers = await cpfProviderService.listProviders();
    const auditLogs = await cpfProviderService.listAuditLogs(30);
    res.json({
      providers,
      auditLogs,
      allowedFields: ALLOWED_INTERNAL_CPF_FIELDS,
      masterKeyConfigured: cpfProviderService.crypto.isMasterKeyConfigured,
      saltConfigured: cpfProviderService.crypto.isSaltConfigured,
    });
  });

  app.get('/api/admin/providers/audit-logs', authGuard, superAdminGuard, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
    const auditLogs = await cpfProviderService.listAuditLogs(limit);
    res.json({ auditLogs });
  });

  app.post('/api/admin/providers', authGuard, superAdminGuard, async (req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const body = req.body as Record<string, unknown>;
      const created = await cpfProviderService.createProvider(
        {
          nome: typeof body.nome === 'string' ? body.nome : '',
          baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : '',
          metodo: typeof body.metodo === 'string' ? body.metodo : 'POST',
          authTipo: (typeof body.authTipo === 'string' ? body.authTipo : 'bearer') as
            | 'bearer'
            | 'apikey'
            | 'mtls'
            | 'basic',
          authSegredo: typeof body.authSegredo === 'string' ? body.authSegredo : undefined,
          pathTemplate: typeof body.pathTemplate === 'string' ? body.pathTemplate : '/consulta',
          requestTemplate:
            body.requestTemplate && typeof body.requestTemplate === 'object'
              ? (body.requestTemplate as Record<string, unknown>)
              : undefined,
          responsePath: typeof body.responsePath === 'string' ? body.responsePath : '',
          fieldMap:
            body.fieldMap && typeof body.fieldMap === 'object'
              ? (body.fieldMap as Record<string, string>)
              : {},
          camposPermitidos: Array.isArray(body.camposPermitidos)
            ? body.camposPermitidos.filter((v): v is string => typeof v === 'string')
            : [],
          ativo: body.ativo === true,
        },
        req.user?.email || req.user?.uid || 'superadmin'
      );
      res.status(201).json({ provider: created });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Dados inválidos para cadastrar provedor.',
      });
    }
  });

  app.patch('/api/admin/providers/:id', authGuard, superAdminGuard, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = req.params.id || '';
    if (!isValidId(id)) {
      res.status(400).json({ error: 'ID de provedor inválido.' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown>;
      if (typeof body.metodo === 'string' && body.metodo.toUpperCase() !== 'POST') {
        res.status(400).json({ error: 'Método fixo em POST por conformidade LGPD (nunca GET).' });
        return;
      }
      const updated = await cpfProviderService.updateProvider(id, {
        nome: typeof body.nome === 'string' ? body.nome : undefined,
        baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
        authTipo:
          typeof body.authTipo === 'string'
            ? (body.authTipo as 'bearer' | 'apikey' | 'mtls' | 'basic')
            : undefined,
        authSegredo: typeof body.authSegredo === 'string' ? body.authSegredo : undefined,
        pathTemplate: typeof body.pathTemplate === 'string' ? body.pathTemplate : undefined,
        requestTemplate:
          body.requestTemplate && typeof body.requestTemplate === 'object'
            ? (body.requestTemplate as Record<string, unknown>)
            : undefined,
        responsePath: typeof body.responsePath === 'string' ? body.responsePath : undefined,
        fieldMap:
          body.fieldMap && typeof body.fieldMap === 'object'
            ? (body.fieldMap as Record<string, string>)
            : undefined,
        camposPermitidos: Array.isArray(body.camposPermitidos)
          ? body.camposPermitidos.filter((v): v is string => typeof v === 'string')
          : undefined,
        ativo: typeof body.ativo === 'boolean' ? body.ativo : undefined,
      });
      if (!updated) {
        res.status(404).json({ error: 'Provedor não encontrado.' });
        return;
      }
      res.json({ provider: updated });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Dados inválidos ao atualizar provedor.',
      });
    }
  });

  app.patch('/api/admin/providers/:id/ativar', authGuard, superAdminGuard, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = req.params.id || '';
    if (!isValidId(id)) {
      res.status(400).json({ error: 'ID de provedor inválido.' });
      return;
    }
    const body = req.body as { ativo?: unknown };
    const ativo = typeof body.ativo === 'boolean' ? body.ativo : true;
    const updated = await cpfProviderService.setProviderActive(id, ativo);
    if (!updated) {
      res.status(404).json({ error: 'Provedor não encontrado.' });
      return;
    }
    res.json({ provider: updated });
  });

  app.post('/api/admin/providers/:id/testar', authGuard, superAdminGuard, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = req.params.id || '';
    if (!isValidId(id)) {
      res.status(400).json({ ok: false, motivo: 'ID de provedor inválido.' });
      return;
    }
    const result = await cpfProviderService.testarProvider(id);
    res.status(200).json(result);
  });

  app.delete('/api/admin/providers/:id', authGuard, superAdminGuard, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = req.params.id || '';
    if (!isValidId(id)) {
      res.status(400).json({ error: 'ID de provedor inválido.' });
      return;
    }
    const deleted = await cpfProviderService.deleteProvider(id);
    if (!deleted) {
      res.status(404).json({ error: 'Provedor não encontrado.' });
      return;
    }
    res.json({ ok: true });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR !== 'true' ? { server: httpServer } : false,
        },
        appType: 'spa',
      })
    );

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`LIMA TRANSPORTES GESTÃO server running on port ${PORT}`);
  });
}

const isDirectEntry =
  !process.env.NODE_TEST_CONTEXT &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  void startServer();
}
