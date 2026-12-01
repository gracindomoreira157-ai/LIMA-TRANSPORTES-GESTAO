import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  CpfInvalidoError,
  CpfProvedorIndisponivelError,
  CpfProviderService,
  CpfRespostaInvalidaError,
  CryptoService,
  InMemoryCpfProviderStore,
  buildRequestBody,
  createApiApp,
  getByPath,
  maskBaseUrl,
} from '../server.ts';

test('CryptoService: AES-256-GCM cifra/decifra, detecta adulteração, mascara URL e gera cpfHash com salt', () => {
  const cryptoSvc = new CryptoService({
    masterKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    saltHash: 'salt_secreto_lgpd_test',
  });

  assert.equal(cryptoSvc.isMasterKeyConfigured, true);
  assert.equal(cryptoSvc.isSaltConfigured, true);

  const secretUrl = 'https://api.provedor-oficial.gov.br';
  const enc1 = cryptoSvc.encrypt(secretUrl);
  const enc2 = cryptoSvc.encrypt(secretUrl);
  assert.notEqual(enc1, enc2, 'IV aleatório deve produzir ciphertexts diferentes');
  assert.equal(enc1.includes('provedor-oficial'), false);
  assert.equal(cryptoSvc.decrypt(enc1), secretUrl);
  assert.equal(cryptoSvc.decrypt(enc2), secretUrl);

  // Tamper detection (GCM auth tag)
  const tamperedBuf = Buffer.from(enc1, 'base64');
  tamperedBuf[tamperedBuf.length - 1] ^= 0xff;
  assert.throws(() => cryptoSvc.decrypt(tamperedBuf.toString('base64')));

  // URL masking
  assert.equal(maskBaseUrl('https://api.serpro.gov.br/v1'), 'https://***.gov.br/***');
  assert.equal(maskBaseUrl('https://consulta.serasa.com/api'), 'https://***.com/***');

  // Salted SHA-256 CPF hash (non-reversible, deterministic with same salt)
  const hash1 = cryptoSvc.hashCpf('52998224725');
  const hash2 = cryptoSvc.hashCpf('52998224725');
  assert.equal(hash1, hash2);
  assert.equal(hash1.length, 64);
  assert.equal(hash1.includes('52998224725'), false);
});

test('getByPath e buildRequestBody: caminhos aninhados, proteção contra prototype pollution e substituição segura', () => {
  const sample = {
    a: {
      b: [
        {
          c: {
            nome: 'MARIA SILVA',
            nasc: '15/03/1992',
          },
        },
      ],
    },
    result: { customer: { fullName: 'CARLOS LIMA' } },
  };

  assert.deepEqual(getByPath(sample, 'a.b[0].c'), { nome: 'MARIA SILVA', nasc: '15/03/1992' });
  assert.equal(getByPath(sample, 'a.b[0].c.nome'), 'MARIA SILVA');
  assert.equal(getByPath(sample, 'result.customer.fullName'), 'CARLOS LIMA');
  assert.equal(getByPath(sample, 'a.b.0.c.nome'), 'MARIA SILVA');
  assert.equal(getByPath(sample, '__proto__.polluted'), undefined);
  assert.equal(getByPath(sample, 'constructor.prototype'), undefined);

  const built = buildRequestBody(
    { documento: { cpf: '{{cpf}}', tipo: 'PF' }, lista: ['{{cpf}}'] },
    '52998224725'
  );
  assert.deepEqual(built, {
    documento: { cpf: '52998224725', tipo: 'PF' },
    lista: ['52998224725'],
  });
});

test('CpfProviderService: sucesso com responsePath aninhado, fieldMap parcial, minimização LGPD e auditoria sem PII', async () => {
  const store = new InMemoryCpfProviderStore();
  const cryptoSvc = new CryptoService({
    masterKey: 'test_master_key_32_bytes_secret!',
    saltHash: 'test_salt_lgpd',
  });

  let capturedMethod = '';
  let capturedUrl = '';
  let capturedAuth = '';
  let capturedBody = '';
  const logs: string[] = [];

  const service = new CpfProviderService(store, cryptoSvc, {
    maxRetries: 2,
    baseBackoffMs: 1,
    sleepImpl: async () => {},
    logger: (m) => logs.push(m),
    fetchImpl: async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = String(init?.method || '');
      capturedAuth = ((init?.headers as Record<string, string>) || {}).Authorization || '';
      capturedBody = String(init?.body || '');
      return new Response(
        JSON.stringify({
          a: {
            b: [
              {
                c: {
                  NOME: 'JOANA PEREIRA',
                  NASC: '10/04/1989',
                  RG: '99887766',
                  RENDA: '7500,00',
                  TITULO_ELEITOR: '123456789012',
                  NOME_MAE: 'MAE SECRETA',
                  EMAIL: 'joana@exemplo.com',
                },
              },
            ],
          },
          parentes: [{ NOME_VINCULO: 'PARENTE X', VINCULO: 'CONJUGE' }],
        }),
        { status: 200 }
      );
    },
  });

  const created = await service.createProvider(
    {
      nome: 'SERPRO Teste',
      baseUrl: 'https://api.serpro-exemplo.gov.br',
      authTipo: 'bearer',
      authSegredo: 'segredo_super_confidencial_999',
      pathTemplate: '/v1/consulta',
      requestTemplate: { ni: '{{cpf}}', origem: 'lima' },
      responsePath: 'a.b[0].c',
      fieldMap: {
        nome: 'NOME',
        dataNascimento: 'NASC',
        email: 'EMAIL', // mapped, NOT in camposPermitidos -> MUST be stripped!
      },
      camposPermitidos: ['nome', 'dataNascimento'],
      ativo: true,
    },
    'admin@empresa.com'
  );

  // Public DTO never exposes raw URL or token
  assert.equal(created.baseUrlMascarada, 'https://***.gov.br/***');
  assert.equal(created.tokenDefinido, true);
  assert.equal(JSON.stringify(created).includes('serpro-exemplo'), false);
  assert.equal(JSON.stringify(created).includes('segredo_super_confidencial_999'), false);

  const result = await service.consultar('529.982.247-25', 'cadastro_cliente');
  assert.equal(capturedMethod, 'POST', 'Consulta de CPF deve ser exclusivamente POST');
  assert.equal(capturedUrl, 'https://api.serpro-exemplo.gov.br/v1/consulta');
  assert.equal(capturedAuth, 'Bearer segredo_super_confidencial_999');
  assert.deepEqual(JSON.parse(capturedBody), { ni: '52998224725', origem: 'lima' });

  // Only whitelisted fields returned (email, RG, RENDA, TITULO_ELEITOR, NOME_MAE, parentes discarded)
  assert.equal(result.found, true);
  assert.deepEqual(result.dados, {
    nome: 'JOANA PEREIRA',
    dataNascimento: '1989-04-10',
  });
  const serializedRes = JSON.stringify(result);
  for (const forbidden of ['joana@exemplo.com', '99887766', '7500,00', 'MAE SECRETA', 'PARENTE X']) {
    assert.equal(serializedRes.includes(forbidden), false);
  }

  // Audit log recorded WITHOUT PII
  const auditLogs = await service.listAuditLogs(10);
  assert.equal(auditLogs.length, 1);
  assert.equal(auditLogs[0].providerId, created.id);
  assert.equal(auditLogs[0].finalidade, 'cadastro_cliente');
  assert.equal(auditLogs[0].status, 200);
  assert.equal(auditLogs[0].cpfHash, cryptoSvc.hashCpf('52998224725'));
  assert.equal(JSON.stringify(auditLogs[0]).includes('52998224725'), false);
  assert.equal(JSON.stringify(auditLogs[0]).includes('JOANA'), false);
});

test('CpfProviderService: erros de domínio (CPF inválido, 404, 500, timeout, JSON inválido) e logs sem PII/credenciais', async () => {
  const cryptoSvc = new CryptoService({
    masterKey: 'test_master_key_errors_32_bytes!',
    saltHash: 'test_salt_errors',
  });

  const createServiceWithFetch = async (fetchImpl: typeof fetch, logs: string[]) => {
    const store = new InMemoryCpfProviderStore();
    const svc = new CpfProviderService(store, cryptoSvc, {
      maxRetries: 2,
      baseBackoffMs: 1,
      sleepImpl: async () => {},
      logger: (m) => logs.push(m),
      fetchImpl,
    });
    await svc.createProvider(
      {
        nome: 'Provedor Erros',
        baseUrl: 'https://api.secreta-exemplo.com',
        authTipo: 'apikey',
        authSegredo: 'chave_ultra_secreta_777',
        pathTemplate: '/consulta',
        requestTemplate: { cpf: '{{cpf}}' },
        responsePath: 'dados[0]',
        fieldMap: { nome: 'NOME' },
        camposPermitidos: ['nome'],
        ativo: true,
      },
      'admin@empresa.com'
    );
    return svc;
  };

  // 1. CPF inválido: rejeita com CpfInvalidoError SEM chamar rede
  let invalidCalls = 0;
  const svcInvalid = await createServiceWithFetch(async () => {
    invalidCalls += 1;
    return new Response('{}', { status: 200 });
  }, []);
  await assert.rejects(() => svcInvalid.consultar('111.111.111-11', 'cadastro'), CpfInvalidoError);
  assert.equal(invalidCalls, 0);

  // 2. HTTP 404: sem retry, retorna found: false
  let calls404 = 0;
  const svc404 = await createServiceWithFetch(async () => {
    calls404 += 1;
    return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
  }, []);
  const res404 = await svc404.consultar('52998224725', 'cadastro');
  assert.equal(calls404, 1);
  assert.equal(res404.found, false);
  assert.equal(res404.status, 404);

  // 3. HTTP 500: faz 3 tentativas, lança CpfProvedorIndisponivelError e logs mascaram tudo
  let calls500 = 0;
  const logs500: string[] = [];
  const svc500 = await createServiceWithFetch(async () => {
    calls500 += 1;
    return new Response('Internal server error with PII JOAO', { status: 500 });
  }, logs500);
  await assert.rejects(() => svc500.consultar('52998224725', 'cadastro'), CpfProvedorIndisponivelError);
  assert.equal(calls500, 3);
  assert.equal(logs500.length, 2);
  for (const line of logs500) {
    assert.equal(line.includes('***.***.***-**'), true);
    assert.equal(line.includes('52998224725'), false);
    assert.equal(line.includes('secreta-exemplo.com'), false);
    assert.equal(line.includes('chave_ultra_secreta_777'), false);
    assert.equal(line.includes('JOAO'), false);
  }

  // 4. Timeout: faz 3 tentativas, lança CpfProvedorIndisponivelError (status 504)
  let callsTimeout = 0;
  const logsTimeout: string[] = [];
  const svcTimeout = await createServiceWithFetch(async () => {
    callsTimeout += 1;
    const err = new Error('timeout');
    err.name = 'TimeoutError';
    throw err;
  }, logsTimeout);
  await assert.rejects(
    () => svcTimeout.consultar('52998224725', 'cadastro'),
    (err: unknown) => err instanceof CpfProvedorIndisponivelError && err.statusCode === 504
  );
  assert.equal(callsTimeout, 3);
  assert.equal(logsTimeout.some((l) => l.includes('52998224725')), false);

  // 5. JSON inválido: lança CpfRespostaInvalidaError
  const svcBadJson = await createServiceWithFetch(
    async () => new Response('<html>not json</html>', { status: 200 }),
    []
  );
  await assert.rejects(() => svcBadJson.consultar('52998224725', 'cadastro'), CpfRespostaInvalidaError);
});

test('Endpoints Admin /api/admin/providers: bloqueio 401, mascaramento no GET, PATCH preservando segredo, /testar sem vazar resposta e /api/cpf/lookup integrado', async () => {
  // 1. Sem auth real, /api/admin/providers bloqueia com 401
  const lockedApp = createApiApp();
  const lockedServer = await new Promise<import('node:http').Server>((resolve) => {
    const s = lockedApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const port = (lockedServer.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/admin/providers`);
    assert.equal(res.status, 401);
  } finally {
    await new Promise<void>((resolve) => lockedServer.close(() => resolve()));
  }

  // 2. Fluxo completo autenticado como SUPER_ADMIN + consulta em /api/cpf/lookup
  const store = new InMemoryCpfProviderStore();
  const cryptoSvc = new CryptoService({
    masterKey: 'admin_test_master_key_32_bytes!!',
    saltHash: 'admin_test_salt',
  });
  let lastUpstreamApiKey = '';
  let lastUpstreamUrl = '';

  const svc = new CpfProviderService(store, cryptoSvc, {
    maxRetries: 0,
    fetchImpl: async (input, init) => {
      lastUpstreamUrl = String(input);
      lastUpstreamApiKey = ((init?.headers as Record<string, string>) || {})['X-API-Key'] || '';
      return new Response(
        JSON.stringify({
          dados: [{ NOME: 'ROBERTO SOUZA', NASC: '22/11/1985', RG: 'SEGREDO_RG' }],
        }),
        { status: 200 }
      );
    },
  });

  const adminApp = createApiApp({
    cpfProviderService: svc,
    authMiddleware: (req, _res, next) => {
      req.user = {
        uid: 'uid_superadmin',
        email: 'gracindomoreira157@gmail.com',
        email_verified: true,
      } as NonNullable<typeof req.user>;
      next();
    },
    superAdminMiddleware: (_req, _res, next) => next(),
  });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = adminApp.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // POST cria provedor cifrado
    const createRes = await fetch(`${base}/api/admin/providers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nome: 'Serasa',
        baseUrl: 'https://api.serasa-confidencial.com',
        authTipo: 'apikey',
        authSegredo: 'chave_secreta_original',
        pathTemplate: '/cpf/v1',
        requestTemplate: { cpf: '{{cpf}}' },
        responsePath: 'dados[0]',
        fieldMap: { nome: 'NOME', dataNascimento: 'NASC' },
        camposPermitidos: ['nome', 'dataNascimento'],
        ativo: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as {
      provider: { id: string; baseUrlMascarada: string; tokenDefinido: boolean };
    };
    const id = createdBody.provider.id;
    assert.equal(createdBody.provider.baseUrlMascarada, 'https://***.com/***');
    assert.equal(createdBody.provider.tokenDefinido, true);

    // GET nunca devolve URL nem segredo
    const listRes = await fetch(`${base}/api/admin/providers`);
    assert.equal(listRes.status, 200);
    const listText = await listRes.text();
    assert.equal(listText.includes('serasa-confidencial'), false);
    assert.equal(listText.includes('chave_secreta_original'), false);

    // PATCH com baseUrl e authSegredo vazios mantém os valores cifrados originais
    const patchRes = await fetch(`${base}/api/admin/providers/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nome: 'Serasa Produção',
        baseUrl: '',
        authSegredo: '',
      }),
    });
    assert.equal(patchRes.status, 200);

    // POST /testar retorna apenas { ok: true, status }, nunca corpo/dados/segredo
    const testRes = await fetch(`${base}/api/admin/providers/${id}/testar`, {
      method: 'POST',
    });
    assert.equal(testRes.status, 200);
    const testText = await testRes.text();
    const testJson = JSON.parse(testText) as { ok: boolean };
    assert.equal(testJson.ok, true);
    assert.equal(testText.includes('ROBERTO SOUZA'), false);
    assert.equal(testText.includes('SEGREDO_RG'), false);
    assert.equal(lastUpstreamUrl, 'https://api.serasa-confidencial.com/cpf/v1');
    assert.equal(lastUpstreamApiKey, 'chave_secreta_original');

    // /api/cpf/lookup usa o provedor ativo do Admin e devolve apenas campos permitidos
    const lookupRes = await fetch(`${base}/api/cpf/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cpf: '529.982.247-25', lgpdConsent: true }),
    });
    assert.equal(lookupRes.status, 200);
    const lookupData = (await lookupRes.json()) as { name?: string; birthDate?: string; valid?: boolean };
    assert.equal(lookupData.valid, true);
    assert.equal(lookupData.name, 'ROBERTO SOUZA');
    assert.equal(lookupData.birthDate, '1985-11-22');
    assert.equal(JSON.stringify(lookupData).includes('SEGREDO_RG'), false);

    // PATCH /ativar desativa e DELETE remove
    const deactRes = await fetch(`${base}/api/admin/providers/${id}/ativar`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ativo: false }),
    });
    assert.equal(deactRes.status, 200);

    const delRes = await fetch(`${base}/api/admin/providers/${id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
