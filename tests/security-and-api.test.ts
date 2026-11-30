import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  computeServerTrialDates,
  createApiApp,
  isSafeHttpsEndpoint,
  lookupAuthorizedCpf,
  lookupCepAddress,
  lookupCnpjData,
  mapMpStatusToTenantStatus,
  verifyMercadoPagoSignature,
} from '../server.ts';
import { formatCepMask, normalizeCepDigits } from '../src/lib/cep.ts';
import {
  formatCnpjMask,
  formatCpfMask,
  formatCpfOrCnpjMask,
  isValidCnpj,
  isValidCpf,
  validateCpfOrCnpj,
} from '../src/lib/brDocuments.ts';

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
    assert.equal(/process\.env\.CPF_/.test(content), false, `process.env.CPF_* no frontend: ${file}`);
    assert.equal(/import\.meta\.env\.VITE_MERCADOPAGO/.test(content), false, `Chave MP exposta em VITE_*: ${file}`);
    assert.equal(/import\.meta\.env\.VITE_CPF/.test(content), false, `Chave CPF exposta em VITE_*: ${file}`);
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

    // CEP API: rejeita CEP inválido com 400
    const badCepRes = await fetch(`${base}/api/cep/123`);
    assert.equal(badCepRes.status, 400);

    // CNPJ API: rejeita CNPJ inválido com 400
    const badCnpjRes = await fetch(`${base}/api/cnpj/123456`);
    assert.equal(badCnpjRes.status, 400);

    // CPF API: bloqueia chamada sem autenticação (401)
    const unauthCpfRes = await fetch(`${base}/api/cpf/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cpf: '52998224725', lgpdConsent: true }),
    });
    assert.equal(unauthCpfRes.status, 401);

    // Server trial computation check
    const trial = computeServerTrialDates(1_700_000_000_000);
    assert.equal(trial.trialEndMs - trial.trialStartMs, 7 * 24 * 60 * 60 * 1000);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('API Buscador de CEP: máscara, consulta ViaCEP, not found 404 e fallback BrasilAPI', async () => {
  assert.equal(normalizeCepDigits('01310-100'), '01310100');
  assert.equal(formatCepMask('01310100'), '01310-100');

  const invalidRes = await lookupCepAddress('1234');
  assert.equal(invalidRes.status, 400);

  // ViaCEP success
  const viacepOk = await lookupCepAddress('01310-100', async () =>
    new Response(
      JSON.stringify({
        cep: '01310-100',
        logradouro: 'Avenida Paulista',
        complemento: 'lado ímpar',
        bairro: 'Bela Vista',
        localidade: 'São Paulo',
        uf: 'SP',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  );
  assert.equal(viacepOk.status, 200);
  assert.equal(viacepOk.data?.street, 'Avenida Paulista');
  assert.equal(viacepOk.data?.city, 'São Paulo');
  assert.equal(viacepOk.data?.state, 'SP');
  assert.equal(viacepOk.data?.provider, 'viacep');

  // ViaCEP not found
  const viacepNotFound = await lookupCepAddress('99999999', async () =>
    new Response(JSON.stringify({ erro: true }), { status: 200 })
  );
  assert.equal(viacepNotFound.status, 404);

  // Fallback to BrasilAPI when ViaCEP fails
  const fallbackOk = await lookupCepAddress('13015000', async (input) => {
    const url = String(input);
    if (url.includes('viacep.com.br')) {
      throw new Error('ViaCEP timeout');
    }
    return new Response(
      JSON.stringify({
        cep: '13015000',
        street: 'Rua Barão de Jaguara',
        neighborhood: 'Centro',
        city: 'Campinas',
        state: 'SP',
      }),
      { status: 200 }
    );
  });
  assert.equal(fallbackOk.status, 200);
  assert.equal(fallbackOk.data?.city, 'Campinas');
  assert.equal(fallbackOk.data?.cep, '13015-000');
  assert.equal(fallbackOk.data?.provider, 'brasilapi');
});

test('Validação e máscaras de CPF e CNPJ (Módulo 11)', () => {
  assert.equal(formatCpfMask('52998224725'), '529.982.247-25');
  assert.equal(formatCnpjMask('11222333000181'), '11.222.333/0001-81');
  assert.equal(formatCpfOrCnpjMask('52998224725'), '529.982.247-25');
  assert.equal(formatCpfOrCnpjMask('11222333000181'), '11.222.333/0001-81');

  assert.equal(isValidCpf('52998224725'), true);
  assert.equal(isValidCpf('11111111111'), false);
  assert.equal(isValidCpf('52998224720'), false);

  assert.equal(isValidCnpj('11222333000181'), true);
  assert.equal(isValidCnpj('00000000000000'), false);
  assert.equal(isValidCnpj('11222333000189'), false);

  assert.equal(validateCpfOrCnpj('').valid, true);
  assert.equal(validateCpfOrCnpj('529.982.247-25').valid, true);
  assert.equal(validateCpfOrCnpj('12345').valid, false);
});

test('API Consulta de CNPJ (BrasilAPI): mapeamento completo e tratamento de erros', async () => {
  const invalid = await lookupCnpjData('11.222.333/0001-00');
  assert.equal(invalid.status, 400);

  const ok = await lookupCnpjData('11222333000181', async () =>
    new Response(
      JSON.stringify({
        cnpj: '11222333000181',
        razao_social: 'LIMA TRANSPORTES E LOGISTICA LTDA',
        nome_fantasia: 'LIMA EXPRESS',
        descricao_situacao_cadastral: 'ATIVA',
        ddd_telefone_1: '11999998888',
        email: 'contato@limatransportes.com.br',
        cep: '01310100',
        descricao_tipo_de_logradouro: 'AVENIDA',
        logradouro: 'PAULISTA',
        numero: '1500',
        complemento: 'SALA 402',
        bairro: 'BELA VISTA',
        municipio: 'SAO PAULO',
        uf: 'SP',
        cnae_fiscal: 4930202,
        cnae_fiscal_descricao: 'Transporte rodoviário de carga, exceto produtos perigosos e mudanças, intermunicipal, interestadual e internacional',
      }),
      { status: 200 }
    )
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.data?.cnpj, '11.222.333/0001-81');
  assert.equal(ok.data?.legalName, 'LIMA TRANSPORTES E LOGISTICA LTDA');
  assert.equal(ok.data?.tradeName, 'LIMA EXPRESS');
  assert.equal(ok.data?.registrationStatus, 'ATIVA');
  assert.equal(ok.data?.phone, '(11) 99999-8888');
  assert.equal(ok.data?.email, 'contato@limatransportes.com.br');
  assert.equal(ok.data?.cep, '01310-100');
  assert.equal(ok.data?.street, 'AVENIDA PAULISTA');
  assert.equal(ok.data?.number, '1500');
  assert.equal(ok.data?.complement, 'SALA 402');
  assert.equal(ok.data?.neighborhood, 'BELA VISTA');
  assert.equal(ok.data?.city, 'SAO PAULO');
  assert.equal(ok.data?.state, 'SP');
  assert.match(ok.data?.primaryCnae || '', /^4930202 - Transporte rodoviário/);

  const notFound = await lookupCnpjData('11222333000181', async () =>
    new Response(JSON.stringify({ message: 'Not found' }), { status: 404 })
  );
  assert.equal(notFound.status, 404);

  const rateLimited = await lookupCnpjData('11222333000181', async () =>
    new Response(JSON.stringify({ message: 'Too many requests' }), { status: 429 })
  );
  assert.equal(rateLimited.status, 429);

  const down = await lookupCnpjData('11222333000181', async () => {
    throw new Error('Network error');
  });
  assert.equal(down.status, 502);
});

test('API Consulta de CPF (LGPD + Cloud Function/Backend): validação, consentimento, SSRF e dados autorizados', async () => {
  // 1. Rejeita CPF inválido
  const invalid = await lookupAuthorizedCpf({
    cpf: '11111111111',
    lgpdConsent: true,
  });
  assert.equal(invalid.status, 400);

  // 2. Exige consentimento LGPD
  const noConsent = await lookupAuthorizedCpf({
    cpf: '52998224725',
    lgpdConsent: false,
  });
  assert.equal(noConsent.status, 400);

  // 3. Sem API configurada: valida matematicamente sem inventar nome ou nascimento
  const unconfigured = await lookupAuthorizedCpf(
    { cpf: '52998224725', lgpdConsent: true },
    fetch,
    { cloudFunctionUrl: '', apiUrl: '' }
  );
  assert.equal(unconfigured.status, 200);
  assert.equal(unconfigured.data?.valid, true);
  assert.equal(unconfigured.data?.configured, false);
  assert.equal(unconfigured.data?.name, undefined);
  assert.equal(unconfigured.data?.birthDate, undefined);

  // 4. Proteção SSRF contra URLs internas / não HTTPS
  assert.equal(isSafeHttpsEndpoint('http://api.exemplo.com/cpf'), false);
  assert.equal(isSafeHttpsEndpoint('https://127.0.0.1/cpf'), false);
  assert.equal(isSafeHttpsEndpoint('https://169.254.169.254/latest'), false);
  assert.equal(isSafeHttpsEndpoint('https://us-east1-meuprojeto.cloudfunctions.net/consultarCpf'), true);

  // 5. Quando configurado com Cloud Function HTTPS segura, envia Bearer token no servidor e retorna nome/nascimento
  let capturedAuth = '';
  const authorized = await lookupAuthorizedCpf(
    {
      cpf: '52998224725',
      birthDate: '1990-05-12',
      lgpdConsent: true,
      requestedByUid: 'uid_test',
    },
    async (_input, init) => {
      const headers = init?.headers as Record<string, string>;
      capturedAuth = headers.Authorization || '';
      return new Response(
        JSON.stringify({ name: 'MARIA OLIVEIRA SANTOS', birthDate: '1990-05-12' }),
        { status: 200 }
      );
    },
    {
      cloudFunctionUrl: 'https://us-east1-meuprojeto.cloudfunctions.net/consultarCpf',
      cloudFunctionSecret: 'segredo_cf_servidor',
    }
  );
  assert.equal(capturedAuth, 'Bearer segredo_cf_servidor');
  assert.equal(authorized.status, 200);
  assert.equal(authorized.data?.configured, true);
  assert.equal(authorized.data?.authorizedConsultationAvailable, true);
  assert.equal(authorized.data?.name, 'MARIA OLIVEIRA SANTOS');
  assert.equal(authorized.data?.birthDate, '1990-05-12');
});
