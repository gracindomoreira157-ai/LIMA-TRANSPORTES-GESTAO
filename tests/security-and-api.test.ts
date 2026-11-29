import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  computeServerTrialDates,
  createApiApp,
  mapMpStatusToTenantStatus,
  verifyMercadoPagoSignature,
} from '../server.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

function collectSourceFiles(dir: string): string[] {
  const abs = path.resolve(process.cwd(), dir);
  const out: string[] = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const full = path.join(abs, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(path.relative(process.cwd(), full)));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

test('Segurança Frontend: nenhuma chave secreta ou firebase-admin exposto em src/', () => {
  const srcFiles = collectSourceFiles('src');
  assert.ok(srcFiles.length > 5, 'Arquivos de frontend devem estar presentes em src/');

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf-8');
    assert.equal(content.includes('firebase-admin'), false, `firebase-admin importado no frontend: ${file}`);
    assert.equal(content.includes('APP_USR-'), false, `Possível token Mercado Pago hardcoded em ${file}`);
    assert.equal(content.includes('TEST-'), false, `Possível token de teste hardcoded em ${file}`);
    assert.equal(/process\.env\.MERCADOPAGO_/.test(content), false, `process.env.MERCADOPAGO_* no frontend: ${file}`);
    assert.equal(/import\.meta\.env\.VITE_MERCADOPAGO/.test(content), false, `Chave MP exposta em VITE_*: ${file}`);
    assert.equal(/import\.meta\.env\.VITE_SUPERADMIN/.test(content), false, `Chave admin exposta em VITE_*: ${file}`);
  }
});

test('Firestore Rules: proteção SUPER_ADMIN, bloqueio de finanças privadas para PLATFORM_ADMIN e trial 7 dias', () => {
  const rules = readProjectFile('firestore.rules');

  // 1. SUPER_ADMIN nunca pode ser criado por cadastro público
  assert.match(rules, /incoming\(\)\.role\s*!=\s*'SUPER_ADMIN'/);
  assert.match(rules, /match \/superadmins\/\{userId\}[\s\S]*?allow create, update:\s*if isSuperAdminEmail\(\)/);

  // 2. Trial de 7 dias validado pelo relógio do servidor (request.time)
  assert.match(rules, /incoming\(\)\.status\s*==\s*'trial'/);
  assert.match(rules, /incoming\(\)\.trialStartAt\s*==\s*request\.time/);
  assert.match(rules, /incoming\(\)\.trialEndAt\s*<=\s*request\.time\s*\+\s*duration\.value\(7,\s*'d'\)/);

  // 3. Bloqueio operacional após expiração do trial ou inadimplência (incluindo fallback legado sem trialEndAt)
  assert.match(
    rules,
    /function isTenantOperational\(tenantId\)[\s\S]*?'trialEndAt' in tenantDoc\(tenantId\)\.data[\s\S]*?trialEndAt > request\.time[\s\S]*?accessExpiresAt > request\.time/
  );
  assert.match(
    rules,
    /match \/tenants\/\{tenantId\}[\s\S]*?allow get:[\s\S]*?resource != null && existing\(\)\.ownerUid == request\.auth\.uid/
  );

  // 4. PLATFORM_ADMIN não possui acesso automático às subcoleções privadas da empresa
  const privateSubcollectionsSection = rules.slice(
    rules.indexOf('// --- Tenant Operational & Financial Subcollections'),
    rules.indexOf('// Subscription Invoices:')
  );
  assert.equal(privateSubcollectionsSection.includes('isPlatformAdmin'), false);
  assert.equal(privateSubcollectionsSection.includes('hasPlatformPerm'), false);
  assert.match(privateSubcollectionsSection, /hasTenantModulePerm\(tenantId, 'financial'\)/);
  assert.match(privateSubcollectionsSection, /hasTenantModulePerm\(tenantId, 'freights'\)/);
  assert.match(privateSubcollectionsSection, /hasTenantModulePerm\(tenantId, 'clients'\)/);
  assert.match(privateSubcollectionsSection, /hasTenantModulePerm\(tenantId, 'quotes'\)/);
});

test('Mercado Pago HMAC: validação de assinatura válida vs assinatura adulterada', () => {
  const secret = 'segredo_teste_webhook_123';
  const dataId = 'preapproval_998877';
  const reqId = 'req-abc-123';
  const ts = '1760000000';
  const manifest = `id:${dataId};request-id:${reqId};ts:${ts};`;
  const validV1 = crypto.createHmac('sha256', secret).update(manifest).digest('hex');

  const validReq = {
    header: (name: string) => {
      const lower = name.toLowerCase();
      if (lower === 'x-signature') return `ts=${ts},v1=${validV1}`;
      if (lower === 'x-request-id') return reqId;
      return undefined;
    },
  };
  assert.equal(verifyMercadoPagoSignature(validReq, dataId, secret), true);
  assert.equal(verifyMercadoPagoSignature(validReq, 'preapproval_outro', secret), false);

  const tamperedReq = {
    header: (name: string) => {
      const lower = name.toLowerCase();
      if (lower === 'x-signature') return `ts=${ts},v1=${'0'.repeat(64)}`;
      if (lower === 'x-request-id') return reqId;
      return undefined;
    },
  };
  assert.equal(verifyMercadoPagoSignature(tamperedReq, dataId, secret), false);

  // Status mapping
  assert.equal(mapMpStatusToTenantStatus('authorized'), 'active');
  assert.equal(mapMpStatusToTenantStatus('approved'), 'active');
  assert.equal(mapMpStatusToTenantStatus('paused'), 'past_due');
  assert.equal(mapMpStatusToTenantStatus('rejected'), 'cancelled');
});

test('Backend API: rotas protegidas bloqueiam acesso anônimo, webhooks sem HMAC e escalonamento', async () => {
  const app = createApiApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // Health
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as { ok: boolean; superadminConfigured: boolean };
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.superadminConfigured, true);

    // Cadastro sem token
    const regRes = await fetch(`${base}/api/tenants/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyName: 'Teste', planId: 'basico', requestedRole: 'SUPER_ADMIN' }),
    });
    assert.equal(regRes.status, 401);

    // Session context sem token
    const sessRes = await fetch(`${base}/api/auth/session-context`, { method: 'POST' });
    assert.equal(sessRes.status, 401);

    // Create subscription sem token
    const subRes = await fetch(`${base}/api/mercadopago/create-subscription`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: 'ten_1', planId: 'basico', priceMonthly: 99.9 }),
    });
    assert.equal(subRes.status, 401);

    // Verify payment sem token (nunca confia no navegador)
    const verifyRes = await fetch(`${base}/api/mercadopago/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: 'ten_1', preapprovalId: 'fake_123' }),
    });
    assert.equal(verifyRes.status, 401);

    // Webhook sem assinatura HMAC
    const hookRes = await fetch(`${base}/api/mercadopago/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'payment', data: { id: '999999' } }),
    });
    assert.equal(hookRes.status, 401);

    // Server trial computation check
    const trial = computeServerTrialDates(1_700_000_000_000);
    assert.equal(trial.trialEndMs - trial.trialStartMs, 7 * 24 * 60 * 60 * 1000);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
