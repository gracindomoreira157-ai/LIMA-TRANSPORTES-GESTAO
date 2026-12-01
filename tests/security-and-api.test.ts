import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  buildInfinitePayOrderNsu,
  computeServerTrialDates,
  createApiApp,
  isSafeHttpsEndpoint,
  lookupAuthorizedCpf,
  lookupCepAddress,
  lookupCnpjData,
  mapInfinitePayStatusToTenantStatus,
  maskCpfForLogs,
  normalizeBrazilianDate,
  parseCpfProviderResponse,
  parseInfinitePayOrderNsu,
  resolveCpfApiConfig,
  verifyInfinitePayPaymentServerSide,
  verifyInfinitePayWebhookToken,
} from '../server.ts';
import { formatCepMask, normalizeCepDigits } from '../src/lib/cep.ts';
import {
  formatBrazilianPhoneMask,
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

test('Segurança Frontend e Servidor: nenhuma chave secreta ou firebase-admin exposto em código-fonte', () => {
  const srcFiles = collectSourceFiles('src');
  assert.ok(srcFiles.length > 5, 'Arquivos de frontend devem estar presentes em src/');
  const infinitePayKeyPrefix = ['inchk', '_'].join('');

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf-8');
    assert.equal(content.includes('firebase-admin'), false, `firebase-admin importado no frontend: ${file}`);
    assert.equal(content.includes('APP_USR-'), false, `Possível token legado hardcoded em ${file}`);
    assert.equal(content.includes('TEST-'), false, `Possível token de teste hardcoded em ${file}`);
    assert.equal(content.includes(infinitePayKeyPrefix), false, `Chave InfinitePay hardcoded em ${file}`);
    assert.equal(/process\.env\.INFINITEPAY_/.test(content), false, `process.env.INFINITEPAY_* no frontend: ${file}`);
    assert.equal(/process\.env\.MERCADOPAGO_/.test(content), false, `process.env.MERCADOPAGO_* no frontend: ${file}`);
    assert.equal(/process\.env\.CPF_/.test(content), false, `process.env.CPF_* no frontend: ${file}`);
    assert.equal(/import\.meta\.env\.VITE_INFINITEPAY/.test(content), false, `Chave InfinitePay exposta em VITE_*: ${file}`);
    assert.equal(/import\.meta\.env\.VITE_MERCADOPAGO/.test(content), false, `Chave MP exposta em VITE_*: ${file}`);
    assert.equal(/import\.meta\.env\.VITE_CPF/.test(content), false, `Chave CPF exposta em VITE_*: ${file}`);
    assert.equal(/import\.meta\.env\.VITE_SUPERADMIN/.test(content), false, `Chave admin exposta em VITE_*: ${file}`);
  }

  const serverSource = readProjectFile('server.ts');
  assert.equal(
    serverSource.includes(infinitePayKeyPrefix),
    false,
    'Chave InfinitePay nunca deve ser hardcoded em server.ts (usar process.env.INFINITEPAY_API_KEY)'
  );
  const envExample = readProjectFile('.env.example');
  assert.equal(
    envExample.includes(infinitePayKeyPrefix),
    false,
    'Chave real da InfinitePay nunca deve aparecer em .env.example'
  );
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

  // 3. Bloqueio operacional após expiração do trial ou inadimplência (leitura única do tenant sem estourar limite de 10 get/exists)
  assert.match(
    rules,
    /function tenantDataIsOperational\(t\)[\s\S]*?'trialEndAt' in t[\s\S]*?t\.trialEndAt > request\.time[\s\S]*?t\.accessExpiresAt > request\.time/
  );
  assert.match(
    rules,
    /function tenantDataAllowsModule\(t, tenantId, moduleKey\)[\s\S]*?tenantDataIsOperational\(t\)[\s\S]*?memberDataHasModulePerm/
  );
  assert.match(
    rules,
    /function canOperateTenantModule\(tenantId, moduleKey\)[\s\S]*?tenantDataAllowsModule\(tenantDoc\(tenantId\)\.data, tenantId, moduleKey\)/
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
  assert.match(privateSubcollectionsSection, /canOperateTenantModule\(tenantId, 'financial'\)/);
  assert.match(privateSubcollectionsSection, /canOperateTenantModule\(tenantId, 'freights'\)/);
  assert.match(privateSubcollectionsSection, /canOperateTenantModule\(tenantId, 'clients'\)/);
  assert.match(privateSubcollectionsSection, /canOperateTenantModule\(tenantId, 'quotes'\)/);
  assert.match(privateSubcollectionsSection, /match \/movingBudgets\/\{budgetId\}/);
});

test('InfinitePay Checkout: order_nsu, token de webhook, mapeamento de status e /payment_check server-side', async () => {
  // 1. Order NSU generation & parsing
  const orderNsu = buildInfinitePayOrderNsu('ten_abc123', 'profissional', 1760000000123);
  assert.equal(orderNsu, 'ten_abc123__profissional__1760000000123');
  assert.deepEqual(parseInfinitePayOrderNsu(orderNsu), {
    tenantId: 'ten_abc123',
    planId: 'profissional',
  });
  assert.equal(parseInfinitePayOrderNsu('fake_123'), null);
  assert.equal(parseInfinitePayOrderNsu('ten_abc123__invalido__123'), null);
  assert.equal(parseInfinitePayOrderNsu('../hack__basico__123'), null);

  // 2. Webhook token timing-safe validation (header e query)
  const expectedToken = 'tok_webhook_seguro_123';
  const validHeaderReq = {
    header: (name: string) => (name.toLowerCase() === 'x-webhook-token' ? expectedToken : undefined),
    query: {},
  };
  const validQueryReq = {
    header: () => undefined,
    query: { token: expectedToken },
  };
  const invalidReq = {
    header: () => 'tok_errado',
    query: {},
  };
  assert.equal(verifyInfinitePayWebhookToken(validHeaderReq, expectedToken), true);
  assert.equal(verifyInfinitePayWebhookToken(validQueryReq, expectedToken), true);
  assert.equal(verifyInfinitePayWebhookToken(invalidReq, expectedToken), false);
  assert.equal(verifyInfinitePayWebhookToken(validHeaderReq, ''), false);

  // 3. Status mapping
  assert.equal(mapInfinitePayStatusToTenantStatus('paid'), 'active');
  assert.equal(mapInfinitePayStatusToTenantStatus('settled'), 'active');
  assert.equal(mapInfinitePayStatusToTenantStatus('pending', true), 'active');
  assert.equal(mapInfinitePayStatusToTenantStatus('created'), 'past_due');
  assert.equal(mapInfinitePayStatusToTenantStatus('canceled'), 'cancelled');
  assert.equal(mapInfinitePayStatusToTenantStatus('refunded'), 'cancelled');
  assert.equal(mapInfinitePayStatusToTenantStatus('payment_failed'), 'cancelled');

  // 4. Authoritative /payment_check sends X-Api-Key header and parses paid=true
  let capturedUrl = '';
  let capturedApiKey = '';
  let capturedBody: Record<string, unknown> = {};
  const checkOk = await verifyInfinitePayPaymentServerSide(
    {
      apiKey: 'test_server_api_key_value',
      orderNsu,
      handle: '$minhaloja',
      slug: 'slg_001',
      transactionNsu: 'tx_999',
    },
    async (input, init) => {
      capturedUrl = String(input);
      const hdrs = (init?.headers as Record<string, string>) || {};
      capturedApiKey = hdrs['X-Api-Key'] || '';
      capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          success: true,
          paid: true,
          amount: 19990,
          paid_amount: 19990,
          installments: 1,
          capture_method: 'pix',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
  );
  assert.equal(capturedUrl, 'https://api.checkout.infinitepay.io/payment_check');
  assert.equal(capturedApiKey, 'test_server_api_key_value');
  assert.equal(capturedBody.handle, 'minhaloja');
  assert.equal(capturedBody.order_nsu, orderNsu);
  assert.equal(capturedBody.slug, 'slg_001');
  assert.equal(capturedBody.transaction_nsu, 'tx_999');
  assert.equal(checkOk.ok, true);
  assert.equal(checkOk.paid, true);
  assert.equal(checkOk.paymentStatus, 'paid');
  assert.equal(checkOk.captureMethod, 'pix');
});

test('Backend API: rotas protegidas bloqueiam acesso anônimo, webhooks inválidos e acesso cross-tenant', async () => {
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
    const healthBody = (await healthRes.json()) as {
      ok: boolean;
      infinitePayConfigured: boolean;
      superadminConfigured: boolean;
    };
    assert.equal(healthBody.ok, true);
    assert.equal(typeof healthBody.infinitePayConfigured, 'boolean');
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

    // Create InfinitePay checkout sem token
    const subRes = await fetch(`${base}/api/infinitepay/create-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: 'ten_1', planId: 'basico', priceMonthly: 99.9 }),
    });
    assert.equal(subRes.status, 401);

    // Verify InfinitePay payment sem token (nunca confia no navegador)
    const verifyRes = await fetch(`${base}/api/infinitepay/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: 'ten_1', orderNsu: 'ten_1__basico__1760000000' }),
    });
    assert.equal(verifyRes.status, 401);

    // Webhook InfinitePay com payload inválido/não autorizado
    const hookRes = await fetch(`${base}/api/infinitepay/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'paid', order_nsu: 'fake_123' }),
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

test('InfinitePay API autenticada: gera checkout em centavos com X-Api-Key e bloqueia verificação cross-tenant (403)', async () => {
  const previousApiKey = process.env.INFINITEPAY_API_KEY;
  process.env.INFINITEPAY_API_KEY = 'test_runtime_key_only';

  let sentPayload: Record<string, unknown> = {};
  let sentApiKey = '';
  const app = createApiApp({
    authMiddleware: (req, _res, next) => {
      (req as { user?: { uid: string; email: string; email_verified: boolean; name: string } }).user = {
        uid: 'uid_empresa_a',
        email: 'dono@transportadora.com.br',
        email_verified: true,
        name: 'Transportadora A',
      };
      next();
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      const hdrs = (init?.headers as Record<string, string>) || {};
      sentApiKey = hdrs['X-Api-Key'] || '';
      sentPayload = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      if (url.endsWith('/links')) {
        return new Response(
          JSON.stringify({
            url: 'https://checkout.infinitepay.io/test-link-123',
            slug: 'test-link-123',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ success: true, paid: true, capture_method: 'pix' }), {
        status: 200,
      });
    },
  });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // 1. Create checkout converts R$ 99.90 -> 9990 cents and sends X-Api-Key
    const createRes = await fetch(`${base}/api/infinitepay/create-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantId: 'ten_empresa_a',
        planId: 'basico',
        planName: 'Básico',
        priceMonthly: 99.9,
      }),
    });
    assert.equal(createRes.status, 200);
    const created = (await createRes.json()) as {
      orderNsu: string;
      slug: string;
      checkoutUrl: string;
      amountCents: number;
    };
    assert.equal(sentApiKey, 'test_runtime_key_only');
    assert.equal(created.amountCents, 9990);
    assert.equal(created.checkoutUrl, 'https://checkout.infinitepay.io/test-link-123');
    assert.equal(created.slug, 'test-link-123');
    assert.ok(created.orderNsu.startsWith('ten_empresa_a__basico__'));
    const sentItems = sentPayload.items as Array<{ price: number; quantity: number }>;
    assert.equal(sentItems[0].price, 9990);
    assert.equal(sentItems[0].quantity, 1);

    // 2. Cross-tenant verification must be blocked with 403
    const crossTenantRes = await fetch(`${base}/api/infinitepay/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantId: 'ten_empresa_b',
        orderNsu: created.orderNsu,
      }),
    });
    assert.equal(crossTenantRes.status, 403);
  } finally {
    if (previousApiKey === undefined) {
      delete process.env.INFINITEPAY_API_KEY;
    } else {
      process.env.INFINITEPAY_API_KEY = previousApiKey;
    }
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

test('Validação e máscaras de CPF e CNPJ (Módulo 11 numérico e alfanumérico)', () => {
  assert.equal(formatCpfMask('52998224725'), '529.982.247-25');
  assert.equal(formatCnpjMask('11222333000181'), '11.222.333/0001-81');
  assert.equal(formatCnpjMask('12abc34501de35'), '12.ABC.345/01DE-35');
  assert.equal(formatCpfOrCnpjMask('52998224725'), '529.982.247-25');
  assert.equal(formatCpfOrCnpjMask('11222333000181'), '11.222.333/0001-81');
  assert.equal(formatCpfOrCnpjMask('12ABC34501DE35'), '12.ABC.345/01DE-35');

  assert.equal(isValidCpf('52998224725'), true);
  assert.equal(isValidCpf('11111111111'), false);
  assert.equal(isValidCpf('52998224720'), false);

  assert.equal(isValidCnpj('11222333000181'), true);
  assert.equal(isValidCnpj('19131243000197'), true);
  assert.equal(isValidCnpj('12ABC34501DE35'), true);
  assert.equal(isValidCnpj('00000000000000'), false);
  assert.equal(isValidCnpj('11222333000189'), false);
  assert.equal(isValidCnpj('12ABC34501DE39'), false);

  assert.equal(validateCpfOrCnpj('').valid, true);
  assert.equal(validateCpfOrCnpj('529.982.247-25').valid, true);
  assert.equal(validateCpfOrCnpj('12.ABC.345/01DE-35').valid, true);
  assert.equal(validateCpfOrCnpj('12345').valid, false);

  // Máscara de celular / telefone brasileiro
  assert.equal(formatBrazilianPhoneMask('11987654321'), '(11) 98765-4321');
  assert.equal(formatBrazilianPhoneMask('+55 (11) 98765-4321'), '(11) 98765-4321');
  assert.equal(formatBrazilianPhoneMask('1133334444'), '(11) 3333-4444');
  assert.equal(formatBrazilianPhoneMask('11987654'), '(11) 98765-4');
  assert.equal(formatBrazilianPhoneMask('11'), '(11');
  assert.equal(formatBrazilianPhoneMask(''), '');
});

test('API Consulta de CNPJ (BrasilAPI v1): User-Agent, mapeamento completo, alfanumérico e tratamento 400/404/429/503', async () => {
  const invalid = await lookupCnpjData('11.222.333/0001-00');
  assert.equal(invalid.status, 400);

  let capturedUserAgent = '';
  const ok = await lookupCnpjData('11222333000181', async (_url, init) => {
    const hdrs = init?.headers as Record<string, string> | undefined;
    capturedUserAgent = hdrs?.['User-Agent'] || '';
    return new Response(
      JSON.stringify({
        cnpj: '11222333000181',
        razao_social: 'LIMA TRANSPORTES E LOGISTICA LTDA',
        nome_fantasia: 'LIMA EXPRESS',
        descricao_situacao_cadastral: 'ATIVA',
        data_inicio_atividade: '2018-04-12',
        natureza_juridica: 'Sociedade Empresária Limitada',
        porte: 'EMPRESA DE PEQUENO PORTE',
        capital_social: 250000,
        descricao_identificador_matriz_filial: 'MATRIZ',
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
        cnae_fiscal_descricao:
          'Transporte rodoviário de carga, exceto produtos perigosos e mudanças, intermunicipal, interestadual e internacional',
        cnaes_secundarios: [
          { codigo: 4930204, descricao: 'Transporte rodoviário de mudanças' },
        ],
        qsa: [
          { nome_socio: 'JOAO LIMA', qualificacao_socio: 'Sócio-Administrador' },
        ],
      }),
      { status: 200 }
    );
  });
  assert.match(capturedUserAgent, /LimaTransportesGestao/);
  assert.equal(ok.status, 200);
  assert.equal(ok.data?.cnpj, '11.222.333/0001-81');
  assert.equal(ok.data?.legalName, 'LIMA TRANSPORTES E LOGISTICA LTDA');
  assert.equal(ok.data?.tradeName, 'LIMA EXPRESS');
  assert.equal(ok.data?.registrationStatus, 'ATIVA');
  assert.equal(ok.data?.openingDate, '2018-04-12');
  assert.equal(ok.data?.legalNature, 'Sociedade Empresária Limitada');
  assert.equal(ok.data?.companySize, 'EMPRESA DE PEQUENO PORTE');
  assert.equal(ok.data?.shareCapital, 250000);
  assert.equal(ok.data?.branchType, 'MATRIZ');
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
  assert.equal(ok.data?.secondaryCnaes?.length, 1);
  assert.equal(ok.data?.partners?.[0]?.name, 'JOAO LIMA');

  const notFound = await lookupCnpjData('11222333000181', async () =>
    new Response(JSON.stringify({ message: 'Not found' }), { status: 404 })
  );
  assert.equal(notFound.status, 404);

  const rateLimited = await lookupCnpjData('11222333000181', async () =>
    new Response(JSON.stringify({ message: 'Too many requests' }), { status: 429 })
  );
  assert.equal(rateLimited.status, 429);

  const timeout503 = await lookupCnpjData('11222333000181', async () =>
    new Response(JSON.stringify({ message: 'Service Unavailable' }), { status: 503 })
  );
  assert.equal(timeout503.status, 503);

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

test('API Consulta de CPF: validação prévia sem chamar rede, Bearer/X-API-Key em headers e contrato dados/parentes com minimização LGPD', async () => {
  // 1. Entrada inválida (pontuação, tamanho errado, DV inválido) rejeitada sem chamar fetch
  let fetchCalls = 0;
  const countingFetch: typeof fetch = async () => {
    fetchCalls += 1;
    return new Response('{}', { status: 200 });
  };

  for (const badCpf of ['123.456.789', '111.111.111-11', '529.982.247-20', 'abc']) {
    const res = await lookupAuthorizedCpf(
      { cpf: badCpf, lgpdConsent: true },
      countingFetch,
      { baseUrl: 'https://api.provedor-autorizado.com.br', route: '/consulta', apiToken: 'tok_sec' }
    );
    assert.equal(res.status, 400);
  }
  assert.equal(fetchCalls, 0, 'CPF inválido não deve disparar requisição HTTP');

  // 2. Normalização de datas brasileiras e rejeição de placeholders / datas inexistentes
  assert.equal(normalizeBrazilianDate('15/03/1992'), '1992-03-15');
  assert.equal(normalizeBrazilianDate('1992-03-15'), '1992-03-15');
  assert.equal(normalizeBrazilianDate('00/00/0000'), undefined);
  assert.equal(normalizeBrazilianDate('31/02/1990'), undefined);
  assert.equal(normalizeBrazilianDate(''), undefined);

  // 3. Configuração flexível via CPF_API_BASE_URL + CPF_API_ROUTE + Bearer vs X-API-Key
  const bearerCfg = resolveCpfApiConfig({
    cloudFunctionUrl: '',
    baseUrl: 'https://api.provedor-autorizado.com.br/',
    route: 'v1/consulta',
    method: 'POST',
    authType: 'bearer',
    apiToken: 'token_bearer_123',
  });
  assert.deepEqual(bearerCfg, {
    endpointUrl: 'https://api.provedor-autorizado.com.br/v1/consulta',
    method: 'POST',
    authType: 'bearer',
    credential: 'token_bearer_123',
  });

  const apiKeyCfg = resolveCpfApiConfig({
    cloudFunctionUrl: '',
    baseUrl: 'https://api.provedor-autorizado.com.br',
    route: '/consulta',
    method: 'GET',
    authType: 'api_key',
    apiKey: 'chave_api_456',
  });
  assert.deepEqual(apiKeyCfg, {
    endpointUrl: 'https://api.provedor-autorizado.com.br/consulta',
    method: 'GET',
    authType: 'api_key',
    credential: 'chave_api_456',
  });

  // 4. Contrato { dados: [...], parentes: [...], status: 200 } com GET + X-API-Key em header (nunca na query)
  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  const contractPayload = {
    dados: [
      {
        CPF: '52998224725',
        NASC: '15/03/1992',
        NOME: 'NOME EXEMPLO',
        NOME_MAE: 'NOME DA MAE EXEMPLO',
        NOME_PAI: '',
        ORGAO_EMISSOR: 'SSP',
        RENDA: '3500,00',
        RG: '123456789',
        SEXO: 'MASCULINO',
        SO: 'False',
        TITULO_ELEITOR: '000000000000',
        UF_EMISSAO: 'SP',
      },
    ],
    parentes: [
      { CPF_VINCULO: null, NOME_VINCULO: 'NOME EXEMPLO', VINCULO: 'MAE' },
      { CPF_VINCULO: 0, NOME_VINCULO: 'NOME EXEMPLO', VINCULO: 'CONJUGE' },
      { CPF_VINCULO: 'BAIXISSIMO RISCO', NOME_VINCULO: '949', VINCULO: 'BAIXISSIMO RISCO' },
    ],
    status: 200,
  };

  const parsedDirect = parseCpfProviderResponse(contractPayload);
  assert.equal(parsedDirect.name, 'NOME EXEMPLO');
  assert.equal(parsedDirect.birthDate, '1992-03-15');
  assert.equal(parsedDirect.hasRecord, true);

  const apiKeyRes = await lookupAuthorizedCpf(
    { cpf: '529.982.247-25', lgpdConsent: true },
    async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers as Record<string, string>) || {};
      return new Response(JSON.stringify(contractPayload), { status: 200 });
    },
    {
      cloudFunctionUrl: '',
      baseUrl: 'https://api.provedor-autorizado.com.br',
      route: '/consulta',
      method: 'GET',
      authType: 'api_key',
      apiKey: 'chave_secreta_servidor',
    }
  );

  assert.equal(apiKeyRes.status, 200);
  assert.equal(capturedHeaders['X-API-Key'], 'chave_secreta_servidor');
  assert.equal(capturedHeaders.Authorization, undefined);
  assert.equal(capturedUrl.includes('chave_secreta_servidor'), false, 'Credencial não pode ir na query string');
  assert.equal(capturedUrl, 'https://api.provedor-autorizado.com.br/consulta?cpf=52998224725');

  // Verifica minimização LGPD: apenas campos essenciais retornados, sem RG/RENDA/TITULO_ELEITOR/parentes/NOME_MAE
  assert.equal(apiKeyRes.data?.cpf, '529.982.247-25');
  assert.equal(apiKeyRes.data?.name, 'NOME EXEMPLO');
  assert.equal(apiKeyRes.data?.birthDate, '1992-03-15');
  const serialized = JSON.stringify(apiKeyRes.data);
  for (const forbidden of ['RG', 'RENDA', 'TITULO_ELEITOR', 'NOME_MAE', 'NOME_PAI', 'parentes', '123456789', '3500,00']) {
    assert.equal(serialized.includes(forbidden), false, `Dado sensível não essencial não deve vazar: ${forbidden}`);
  }

  // Placeholder "00/00/0000" resulta em birthDate undefined
  const placeholderParsed = parseCpfProviderResponse({
    dados: [{ CPF: '52998224725', NASC: '00/00/0000', NOME: 'NOME EXEMPLO' }],
    status: 200,
  });
  assert.equal(placeholderParsed.name, 'NOME EXEMPLO');
  assert.equal(placeholderParsed.birthDate, undefined);
});

test('API Consulta de CPF: retry com backoff exponencial em 5xx/rede/timeout, sem retry em 4xx e logs mascarados', async () => {
  assert.equal(maskCpfForLogs('52998224725'), '***.***.***-**');

  const cfg = {
    cloudFunctionUrl: '',
    baseUrl: 'https://api.provedor-autorizado.com.br',
    route: '/consulta',
    method: 'POST',
    authType: 'bearer',
    apiToken: 'token_retry_test',
  };

  // 1. Retry em 503 até 2 vezes (3 tentativas totais) com backoff exponencial [10, 20] e sucesso na 3ª
  let attempts503 = 0;
  const delays503: number[] = [];
  const logs503: string[] = [];

  const recovered = await lookupAuthorizedCpf(
    { cpf: '529.982.247-25', lgpdConsent: true },
    async () => {
      attempts503 += 1;
      if (attempts503 < 3) {
        return new Response(JSON.stringify({ error: 'temporary' }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          dados: [{ CPF: '52998224725', NOME: 'TITULAR RECUPERADO', NASC: '20/08/1988' }],
          status: 200,
        }),
        { status: 200 }
      );
    },
    cfg,
    {
      maxRetries: 2,
      baseBackoffMs: 10,
      sleepImpl: async (ms) => {
        delays503.push(ms);
      },
      logger: (msg) => logs503.push(msg),
    }
  );

  assert.equal(recovered.status, 200);
  assert.equal(recovered.data?.name, 'TITULAR RECUPERADO');
  assert.equal(recovered.data?.birthDate, '1988-08-20');
  assert.equal(attempts503, 3);
  assert.deepEqual(delays503, [10, 20]);
  assert.equal(logs503.length, 2);
  for (const line of logs503) {
    assert.equal(line.includes('***.***.***-**'), true);
    assert.equal(line.includes('52998224725'), false, 'Log nunca pode conter CPF em claro');
    assert.equal(line.includes('529.982'), false, 'Log nunca pode conter prefixo do CPF');
  }

  // 2. Timeout persistente faz 3 tentativas e retorna 504
  let timeoutAttempts = 0;
  const timeoutDelays: number[] = [];
  const timeoutRes = await lookupAuthorizedCpf(
    { cpf: '52998224725', lgpdConsent: true },
    async () => {
      timeoutAttempts += 1;
      const err = new Error('The operation timed out');
      err.name = 'TimeoutError';
      throw err;
    },
    cfg,
    {
      maxRetries: 2,
      baseBackoffMs: 5,
      sleepImpl: async (ms) => {
        timeoutDelays.push(ms);
      },
    }
  );
  assert.equal(timeoutRes.status, 504);
  assert.equal(timeoutAttempts, 3);
  assert.deepEqual(timeoutDelays, [5, 10]);

  // 3. Falha de rede persistente faz 3 tentativas e retorna 502
  let netAttempts = 0;
  const netRes = await lookupAuthorizedCpf(
    { cpf: '52998224725', lgpdConsent: true },
    async () => {
      netAttempts += 1;
      throw new TypeError('fetch failed');
    },
    cfg,
    { maxRetries: 2, baseBackoffMs: 1, sleepImpl: async () => {} }
  );
  assert.equal(netRes.status, 502);
  assert.equal(netAttempts, 3);

  // 4. Erros 4xx (400, 401, 404, 429) NÃO disparam retry (exatamente 1 tentativa)
  for (const [upstreamStatus, expectedStatus] of [
    [400, 400],
    [401, 502],
    [404, 404],
    [429, 429],
  ] as const) {
    let calls4xx = 0;
    const res4xx = await lookupAuthorizedCpf(
      { cpf: '52998224725', lgpdConsent: true },
      async () => {
        calls4xx += 1;
        return new Response(JSON.stringify({ message: 'client error' }), { status: upstreamStatus });
      },
      cfg,
      { maxRetries: 2, baseBackoffMs: 1, sleepImpl: async () => {} }
    );
    assert.equal(calls4xx, 1, `Status ${upstreamStatus} não pode disparar retry`);
    assert.equal(res4xx.status, expectedStatus);
  }
});

