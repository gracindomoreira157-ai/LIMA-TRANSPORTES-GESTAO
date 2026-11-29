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

export const SUPERADMIN_EMAIL =
  (process.env.SUPERADMIN_EMAIL || 'gracindomoreira157@gmail.com').trim().toLowerCase();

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
  mpStatus: string;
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
  if (!req.user || email !== SUPERADMIN_EMAIL || !req.user.email_verified) {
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

export function verifyMercadoPagoSignature(
  req: { header: (name: string) => string | undefined },
  dataId: string,
  secretOverride?: string
): boolean {
  const secret = secretOverride ?? process.env.MERCADOPAGO_WEBHOOK_SECRET;
  if (!secret || !dataId) return false;

  const xSignature = req.header('x-signature') || '';
  const xRequestId = req.header('x-request-id') || '';
  if (!xSignature || !xRequestId) return false;

  let ts = '';
  let v1 = '';
  for (const part of xSignature.split(',')) {
    const [k, v] = part.split('=').map((s) => s.trim());
    if (k === 'ts') ts = v || '';
    if (k === 'v1') v1 = v || '';
  }
  if (!ts || !v1) return false;

  const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
  const computed = crypto.createHmac('sha256', secret).update(manifest).digest('hex');

  const computedBuf = Buffer.from(computed, 'hex');
  const v1Buf = Buffer.from(v1, 'hex');
  if (computedBuf.length !== v1Buf.length || computedBuf.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(computedBuf, v1Buf);
}

export function mapMpStatusToTenantStatus(mpStatus: string): 'active' | 'past_due' | 'cancelled' | 'trial' {
  switch (mpStatus) {
    case 'authorized':
    case 'approved':
      return 'active';
    case 'paused':
    case 'pending':
    case 'in_process':
      return 'past_due';
    case 'cancelled':
    case 'rejected':
    case 'refunded':
    case 'charged_back':
      return 'cancelled';
    default:
      return 'past_due';
  }
}

async function trySyncTenantInFirestore(
  tenantId: string,
  planId: string,
  mpPreapprovalId: string,
  mpStatus: string
): Promise<{ synced: boolean; reason?: string }> {
  if (!adminDb || !isValidId(tenantId)) {
    return { synced: false, reason: 'Admin Firestore indisponível' };
  }
  const mappedStatus = mapMpStatusToTenantStatus(mpStatus);
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000);
  const nextMonthIso = nextMonth.toISOString().slice(0, 10);

  const updatePayload: Record<string, unknown> = {
    mpPreapprovalId,
    mpStatus,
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
    updatePayload.blockedReason = `Assinatura Mercado Pago com status: ${mpStatus}`;
  }

  try {
    await adminDb.collection('tenants').doc(tenantId).update(updatePayload);
    return { synced: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { synced: false, reason: msg };
  }
}

export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mercadopagoConfigured: Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN),
      webhookSecretConfigured: Boolean(process.env.MERCADOPAGO_WEBHOOK_SECRET),
      superadminConfigured: Boolean(SUPERADMIN_EMAIL),
    });
  });

  // Authoritative server-side check of whether the authenticated user matches SUPERADMIN_EMAIL
  app.post('/api/auth/session-context', verifyFirebaseUser, (req: AuthenticatedRequest, res) => {
    const email = (req.user?.email || '').trim().toLowerCase();
    res.json({
      uid: req.user?.uid,
      email,
      isConfiguredSuperAdmin: email === SUPERADMIN_EMAIL,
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
    if (email === SUPERADMIN_EMAIL) {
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
          mpPreapprovalId: '',
          mpStatus: '',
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

  app.post('/api/mercadopago/create-subscription', verifyFirebaseUser, async (req: AuthenticatedRequest, res) => {
    const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
    if (!accessToken) {
      res.status(503).json({
        configured: false,
        error: 'Credenciais do Mercado Pago não configuradas no servidor (MERCADOPAGO_ACCESS_TOKEN).',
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

    // Prefer authoritative Firestore plan price when Admin Firestore is permitted
    if (adminDb) {
      try {
        const planSnap = await adminDb.collection('plans').doc(planId).get();
        if (planSnap.exists) {
          const planData = planSnap.data() as { priceMonthly?: number; name?: string };
          if (typeof planData.priceMonthly === 'number' && planData.priceMonthly > 0) {
            numericPrice = planData.priceMonthly;
          }
          if (typeof planData.name === 'string' && planData.name.trim()) {
            resolvedPlanName = planData.name.trim().slice(0, 60);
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

    const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const payerEmail = req.user?.email || '';

    const mpPayload: Record<string, unknown> = {
      reason: `LIMA TRANSPORTES GESTÃO - Plano ${resolvedPlanName}`,
      external_reference: `${tenantId}:${planId}`,
      payer_email: payerEmail,
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: Number(numericPrice.toFixed(2)),
        currency_id: 'BRL',
      },
      back_url: `${appUrl.replace(/\/$/, '')}/assinatura?mp_return=1`,
    };

    if (appUrl.startsWith('https://')) {
      mpPayload.notification_url = `${appUrl.replace(/\/$/, '')}/api/mercadopago/webhook`;
    }

    try {
      const mpRes = await fetch('https://api.mercadopago.com/preapproval', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(mpPayload),
      });

      const mpData = (await mpRes.json()) as Record<string, unknown>;
      if (!mpRes.ok) {
        res.status(mpRes.status).json({
          error: typeof mpData.message === 'string' ? mpData.message : 'Erro ao criar assinatura no Mercado Pago.',
        });
        return;
      }

      res.json({
        id: mpData.id,
        initPoint: mpData.init_point,
        status: mpData.status,
      });
    } catch {
      res.status(502).json({ error: 'Falha de comunicação com a API do Mercado Pago.' });
    }
  });

  async function handleVerifyMercadoPagoResource(req: AuthenticatedRequest, res: Response) {
    const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
    if (!accessToken) {
      res.status(503).json({
        configured: false,
        error: 'Credenciais do Mercado Pago não configuradas no servidor (MERCADOPAGO_ACCESS_TOKEN).',
      });
      return;
    }

    const { tenantId, preapprovalId, paymentId } = req.body as {
      tenantId?: unknown;
      preapprovalId?: unknown;
      paymentId?: unknown;
    };

    if (!isValidId(tenantId)) {
      res.status(400).json({ error: 'tenantId inválido.' });
      return;
    }

    const isPaymentLookup = isValidId(paymentId);
    const resourceId = isPaymentLookup ? paymentId : preapprovalId;
    if (!isValidId(resourceId)) {
      res.status(400).json({ error: 'Informe preapprovalId ou paymentId válido para verificação.' });
      return;
    }

    const mpUrl = isPaymentLookup
      ? `https://api.mercadopago.com/v1/payments/${encodeURIComponent(resourceId)}`
      : `https://api.mercadopago.com/preapproval/${encodeURIComponent(resourceId)}`;

    try {
      const mpRes = await fetch(mpUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const mpData = (await mpRes.json()) as Record<string, unknown>;
      if (!mpRes.ok) {
        res.status(mpRes.status).json({
          error: typeof mpData.message === 'string' ? mpData.message : 'Cobrança não encontrada no Mercado Pago.',
        });
        return;
      }

      const extRef = typeof mpData.external_reference === 'string' ? mpData.external_reference : '';
      const [refTenantId, refPlanId] = extRef.split(':');
      if (refTenantId !== tenantId) {
        res.status(403).json({ error: 'Pagamento/assinatura não pertence à empresa autenticada.' });
        return;
      }

      const mpStatus = typeof mpData.status === 'string' ? mpData.status : 'unknown';
      const mappedTenantStatus = mapMpStatusToTenantStatus(mpStatus);
      const syncResult = await trySyncTenantInFirestore(tenantId, refPlanId || '', resourceId, mpStatus);

      res.json({
        verifiedByServer: true,
        resourceId,
        mpStatus,
        approved: mappedTenantStatus === 'active',
        mappedTenantStatus,
        syncedToFirestore: syncResult.synced,
        syncNote: syncResult.reason || null,
      });
    } catch {
      res.status(502).json({ error: 'Falha ao consultar status real no Mercado Pago.' });
    }
  }

  app.post('/api/mercadopago/sync-status', verifyFirebaseUser, handleVerifyMercadoPagoResource);
  app.post('/api/mercadopago/verify-payment', verifyFirebaseUser, handleVerifyMercadoPagoResource);

  app.post('/api/mercadopago/webhook', async (req, res) => {
    const dataId = String(req.query['data.id'] || req.body?.data?.id || '');
    const eventType = String(req.query.type || req.body?.type || req.body?.topic || 'unknown');

    if (!verifyMercadoPagoSignature(req, dataId)) {
      pushWebhookLog({
        id: crypto.randomUUID(),
        receivedAt: new Date().toISOString(),
        eventType,
        resourceId: dataId || '-',
        tenantId: '-',
        planId: '-',
        mpStatus: 'rejected_signature',
        signatureValid: false,
        firestoreSynced: false,
        note: 'Assinatura HMAC x-signature inválida ou ausente.',
      });
      res.status(401).json({ error: 'Assinatura de webhook inválida.' });
      return;
    }

    const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
    if (!accessToken) {
      res.status(503).json({ error: 'MERCADOPAGO_ACCESS_TOKEN não configurado.' });
      return;
    }

    try {
      const isPreapproval = eventType.includes('preapproval') || eventType.includes('subscription');
      const endpoint = isPreapproval
        ? `https://api.mercadopago.com/preapproval/${encodeURIComponent(dataId)}`
        : `https://api.mercadopago.com/v1/payments/${encodeURIComponent(dataId)}`;

      const mpRes = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const mpData = (await mpRes.json()) as Record<string, unknown>;

      if (!mpRes.ok) {
        pushWebhookLog({
          id: crypto.randomUUID(),
          receivedAt: new Date().toISOString(),
          eventType,
          resourceId: dataId,
          tenantId: '-',
          planId: '-',
          mpStatus: `api_error_${mpRes.status}`,
          signatureValid: true,
          firestoreSynced: false,
          note: 'Falha ao validar recurso na API do Mercado Pago.',
        });
        res.status(502).json({ error: 'Falha ao consultar recurso no Mercado Pago.' });
        return;
      }

      const extRef = typeof mpData.external_reference === 'string' ? mpData.external_reference : '';
      const [tenantId = '', planId = ''] = extRef.split(':');
      const mpStatus = typeof mpData.status === 'string' ? mpData.status : 'unknown';

      const syncResult = await trySyncTenantInFirestore(tenantId, planId, dataId, mpStatus);

      pushWebhookLog({
        id: crypto.randomUUID(),
        receivedAt: new Date().toISOString(),
        eventType,
        resourceId: dataId,
        tenantId: tenantId || '-',
        planId: planId || '-',
        mpStatus,
        signatureValid: true,
        firestoreSynced: syncResult.synced,
        note: syncResult.synced
          ? 'Assinatura sincronizada no Firestore.'
          : syncResult.reason || 'Aguardando IAM/Superadmin.',
      });

      res.status(200).json({ received: true, mpStatus, synced: syncResult.synced });
    } catch {
      res.status(500).json({ error: 'Erro interno ao processar webhook.' });
    }
  });

  app.get('/api/admin/webhook-events', verifyFirebaseUser, requireSuperAdmin, (_req, res) => {
    res.json({
      mercadopagoConfigured: Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN),
      webhookSecretConfigured: Boolean(process.env.MERCADOPAGO_WEBHOOK_SECRET),
      events: recentWebhookLogs,
    });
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
