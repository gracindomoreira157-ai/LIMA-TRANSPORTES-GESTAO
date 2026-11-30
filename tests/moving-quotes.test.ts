import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildFreightPayloadFromMovingQuote,
  buildMovingQuoteWritePayload,
  calculateMovingQuoteSubtotal,
  calculateMovingQuoteTotal,
  computeMovingQuoteDashboardMetrics,
  createEmptyMovingAddress,
  createEmptyMovingDetails,
  createEmptyMovingPricing,
  diagnoseMovingQuoteAccess,
  filterMovingQuotes,
  findExistingClientMatch,
  formatMovingQuoteFirestoreError,
  parseBrazilianNumberInput,
  sanitizeMovingAddress,
  sanitizeMovingDetails,
  sanitizeMovingPricing,
} from '../src/lib/movingQuotes.ts';
import {
  DEFAULT_EMPLOYEE_PERMISSIONS,
  FULL_COMPANY_PERMISSIONS,
} from '../src/lib/rbac.ts';
import {
  buildMovingQuoteWhatsAppUrl,
  generateMovingQuotePdf,
} from '../src/lib/pdfAndWhatsApp.ts';
import {
  MOVING_QUOTE_STATUS_LABELS,
  type Client,
  type MovingQuote,
  type Tenant,
} from '../src/types/domain.ts';

function makeSampleTenant(): Tenant {
  return {
    id: 'ten_lima_demo',
    ownerUid: 'owner_123',
    ownerEmail: 'contato@limatransportes.com.br',
    companyName: 'Lima Transportes Ltda',
    cnpj: '12.345.678/0001-99',
    phone: '(11) 98888-7777',
    city: 'São Paulo',
    state: 'SP',
    planId: 'profissional',
    status: 'active',
    trialEndsAt: '2026-12-31',
    currentPeriodEnd: '2026-12-31',
  };
}

function makeSampleMovingQuote(overrides: Partial<MovingQuote> = {}): MovingQuote {
  const pricing = sanitizeMovingPricing({
    transport: 1800,
    helpers: 400,
    packing: 250,
    assemblyDisassembly: 300,
    stairsFee: 150,
    tolls: 80,
    otherCosts: 20,
    discount: 100,
  });

  return {
    id: 'mq_1',
    tenantId: 'ten_lima_demo',
    ownerUid: 'owner_123',
    code: 'MUD-2026-001',
    clientName: 'Carlos Eduardo Pereira',
    clientPhone: '(11) 97777-6666',
    clientCpf: '123.456.789-00',
    movingDate: '2026-12-10',
    originAddress: {
      cep: '01310-100',
      street: 'Av. Paulista',
      number: '1000',
      complement: 'Apto 82',
      neighborhood: 'Bela Vista',
      city: 'São Paulo',
      state: 'SP',
      propertyType: 'apartamento',
      floor: '8',
      hasElevator: true,
    },
    destinationAddress: {
      cep: '13015-000',
      street: 'Rua Barão de Jaguara',
      number: '450',
      complement: 'Casa',
      neighborhood: 'Centro',
      city: 'Campinas',
      state: 'SP',
      propertyType: 'casa',
      floor: 'Térreo',
      hasElevator: false,
    },
    details: {
      roomsCount: 3,
      boxesCount: 30,
      sofasCount: 2,
      bedsCount: 2,
      wardrobesCount: 2,
      fridgesCount: 1,
      washingMachinesCount: 1,
      tablesChairsCount: 6,
      otherFurniture: 'Rack de sala e escrivaninha',
      needsDisassembly: true,
      needsAssembly: true,
      needsPacking: true,
      helpersCount: 3,
      additionalNotes: 'Condomínio libera mudança das 08h às 17h.',
    },
    pricing,
    status: 'approved',
    ...overrides,
  };
}

test('Orçamentos de Mudanças: precificação automática e sanitização de valores', () => {
  const base = {
    transport: 1500,
    helpers: 350,
    packing: 200,
    assemblyDisassembly: 250,
    stairsFee: 100,
    tolls: 65.5,
    otherCosts: 34.5,
    discount: 100,
  };

  assert.equal(calculateMovingQuoteSubtotal(base), 2500);
  assert.equal(calculateMovingQuoteTotal(base), 2400);

  // Desconto maior que o subtotal nunca gera valor negativo
  assert.equal(
    calculateMovingQuoteTotal({ ...base, discount: 9999 }),
    0
  );

  // Sanitização limpa strings longas, negativos e recalcula total
  const sanitized = sanitizeMovingPricing({ ...base, transport: -50 });
  assert.equal(sanitized.transport, 0);
  assert.equal(sanitized.totalValue, 900);

  const addr = sanitizeMovingAddress({
    ...createEmptyMovingAddress(),
    city: ' Campinas ',
    state: 'sp',
    propertyType: 'apartamento',
    hasElevator: true,
  });
  assert.equal(addr.city, 'Campinas');
  assert.equal(addr.state, 'SP');

  const details = sanitizeMovingDetails({
    ...createEmptyMovingDetails(),
    roomsCount: -2,
    boxesCount: 15.9,
  });
  assert.equal(details.roomsCount, 0);
  assert.equal(details.boxesCount, 15);
});

test('Orçamentos de Mudanças: todos os 6 status exigidos possuem rótulo em português', () => {
  assert.equal(MOVING_QUOTE_STATUS_LABELS.draft, 'Em elaboração');
  assert.equal(MOVING_QUOTE_STATUS_LABELS.sent, 'Enviado ao cliente');
  assert.equal(MOVING_QUOTE_STATUS_LABELS.awaiting_approval, 'Aguardando aprovação');
  assert.equal(MOVING_QUOTE_STATUS_LABELS.approved, 'Aprovado');
  assert.equal(MOVING_QUOTE_STATUS_LABELS.rejected, 'Recusado');
  assert.equal(MOVING_QUOTE_STATUS_LABELS.converted, 'Convertido em frete');
});

test('Orçamentos de Mudanças: pesquisa por nome/telefone e filtros por data e status', () => {
  const q1 = makeSampleMovingQuote({
    id: 'mq_1',
    code: 'MUD-2026-001',
    clientName: 'Ana Paula Costa',
    clientPhone: '(11) 99988-1122',
    movingDate: '2026-12-05',
    status: 'sent',
  });
  const q2 = makeSampleMovingQuote({
    id: 'mq_2',
    code: 'MUD-2026-002',
    clientName: 'Bruno Henrique Silva',
    clientPhone: '(19) 98123-4567',
    movingDate: '2026-12-18',
    status: 'approved',
  });
  const q3 = makeSampleMovingQuote({
    id: 'mq_3',
    code: 'MUD-2026-003',
    clientName: 'Mariana Souza',
    clientPhone: '(21) 97777-0000',
    movingDate: '2026-12-25',
    status: 'rejected',
  });

  const all = [q1, q2, q3];

  assert.equal(filterMovingQuotes(all, { search: 'ana paula' }).length, 1);
  assert.equal(filterMovingQuotes(all, { search: 'ana paula' })[0].id, 'mq_1');
  assert.equal(filterMovingQuotes(all, { search: '981234567' })[0].id, 'mq_2');
  assert.equal(filterMovingQuotes(all, { status: 'approved' })[0].id, 'mq_2');
  assert.equal(
    filterMovingQuotes(all, { dateFrom: '2026-12-10', dateTo: '2026-12-20' })[0].id,
    'mq_2'
  );
  assert.equal(filterMovingQuotes(all, { status: 'all' }).length, 3);
});

test('Orçamentos de Mudanças: geração de PDF profissional e link do WhatsApp', () => {
  const tenant = makeSampleTenant();
  const quote = makeSampleMovingQuote();

  const pdfDoc = generateMovingQuotePdf(quote, tenant, { save: false });
  const pdfBuffer = Buffer.from(pdfDoc.output('arraybuffer'));
  assert.ok(pdfBuffer.length > 1000, 'PDF gerado deve ter conteúdo válido');
  assert.equal(pdfBuffer.subarray(0, 5).toString('utf-8'), '%PDF-');

  const waUrl = buildMovingQuoteWhatsAppUrl(quote, tenant);
  assert.ok(waUrl.startsWith('https://wa.me/5511977776666?text='));
  const decodedText = decodeURIComponent(waUrl.split('?text=')[1]);
  assert.match(decodedText, /LIMA TRANSPORTES LTDA/);
  assert.match(decodedText, /MUD-2026-001/);
  assert.match(decodedText, /Carlos Eduardo Pereira/);
  assert.match(decodedText, /Campinas\/SP/);
});

test('Converter em Frete: transfere dados, evita duplicação de clientes e bloqueia reconversão', () => {
  const approvedQuote = makeSampleMovingQuote({ status: 'approved' });
  const existingClients: Client[] = [
    {
      id: 'cli_existing_1',
      tenantId: 'ten_lima_demo',
      ownerUid: 'owner_123',
      name: 'Carlos Eduardo Pereira',
      document: '12345678900',
      phone: '11977776666',
      active: true,
    },
  ];

  // 1) Quando cliente já existe (CPF igual), reaproveita cli_existing_1 e não cria novo
  const matched = findExistingClientMatch(existingClients, {
    cpf: approvedQuote.clientCpf,
    name: approvedQuote.clientName,
    phone: approvedQuote.clientPhone,
  });
  assert.equal(matched?.id, 'cli_existing_1');

  const resWithExisting = buildFreightPayloadFromMovingQuote({
    quote: approvedQuote,
    tenantId: 'ten_lima_demo',
    ownerUid: 'owner_123',
    freightCode: 'FRT-2026-010',
    existingClients,
    resolvedClientIdIfNew: 'cli_new_unused',
    canCreateClient: true,
  });

  assert.equal(resWithExisting.newClientData, null);
  assert.equal(resWithExisting.freightData.clientId, 'cli_existing_1');
  assert.equal(resWithExisting.freightData.origin, 'São Paulo - SP');
  assert.equal(resWithExisting.freightData.destination, 'Campinas - SP');
  assert.equal(resWithExisting.freightData.departureDate, '2026-12-10');
  assert.equal(resWithExisting.freightData.freightValue, 2900);
  assert.equal(resWithExisting.freightData.netProfit, 2900);
  assert.match(resWithExisting.freightData.cargoDescription, /MUD-2026-001/);

  // 2) Quando cliente NÃO existe, prepara novo registro de cliente
  const resWithNew = buildFreightPayloadFromMovingQuote({
    quote: makeSampleMovingQuote({
      clientName: 'Fernanda Lima',
      clientCpf: '',
      clientPhone: '(11) 91111-2222',
      status: 'approved',
    }),
    tenantId: 'ten_lima_demo',
    ownerUid: 'owner_123',
    freightCode: 'FRT-2026-011',
    existingClients,
    resolvedClientIdIfNew: 'cli_new_123',
    canCreateClient: true,
  });

  assert.ok(resWithNew.newClientData !== null);
  assert.equal(resWithNew.freightData.clientId, 'cli_new_123');
  assert.equal(resWithNew.newClientData?.name, 'Fernanda Lima');

  // 3) Impede duplicação se já foi convertido ou não está aprovado
  assert.throws(() =>
    buildFreightPayloadFromMovingQuote({
      quote: makeSampleMovingQuote({ status: 'converted', convertedFreightId: 'frt_1' }),
      tenantId: 'ten_lima_demo',
      ownerUid: 'owner_123',
      freightCode: 'FRT-2026-012',
      existingClients,
      resolvedClientIdIfNew: 'cli_x',
      canCreateClient: true,
    })
  );

  assert.throws(() =>
    buildFreightPayloadFromMovingQuote({
      quote: makeSampleMovingQuote({ status: 'sent' }),
      tenantId: 'ten_lima_demo',
      ownerUid: 'owner_123',
      freightCode: 'FRT-2026-013',
      existingClients,
      resolvedClientIdIfNew: 'cli_x',
      canCreateClient: true,
    })
  );
});

test('Dashboard: indicadores de Orçamentos de Mudanças calculados corretamente', () => {
  const quotes: MovingQuote[] = [
    makeSampleMovingQuote({ id: '1', status: 'draft', pricing: { ...createEmptyMovingPricing(), totalValue: 1000 } }),
    makeSampleMovingQuote({ id: '2', status: 'sent', pricing: { ...createEmptyMovingPricing(), totalValue: 2000 } }),
    makeSampleMovingQuote({ id: '3', status: 'approved', pricing: { ...createEmptyMovingPricing(), totalValue: 3000 } }),
    makeSampleMovingQuote({ id: '4', status: 'rejected', pricing: { ...createEmptyMovingPricing(), totalValue: 1500 } }),
    makeSampleMovingQuote({ id: '5', status: 'converted', pricing: { ...createEmptyMovingPricing(), totalValue: 4500 } }),
  ];

  const metrics = computeMovingQuoteDashboardMetrics(quotes);
  assert.equal(metrics.totalCount, 5);
  assert.equal(metrics.sentCount, 1);
  assert.equal(metrics.approvedCount, 1);
  assert.equal(metrics.rejectedCount, 1);
  assert.equal(metrics.totalProposedValue, 12000);
  assert.equal(metrics.totalConvertedValue, 4500);
});

test('Isolamento multiempresa e Firestore Rules: movingQuotes protegido por tenantId e permissão quotes', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
  assert.match(rules, /match \/movingQuotes\/\{movingQuoteId\}/);
  assert.match(rules, /isValidMovingQuote\(incoming\(\)\)/);
  assert.match(rules, /memberDoc\(tenantId\)\.data\.permissions is map/);

  const movingBlock = rules.slice(
    rules.indexOf('match /movingQuotes/{movingQuoteId}'),
    rules.indexOf('match /revenues/{revenueId}')
  );
  assert.match(movingBlock, /allow get:/);
  assert.match(movingBlock, /allow list:/);
  assert.match(movingBlock, /allow create:/);
  assert.match(movingBlock, /allow update:/);
  assert.match(movingBlock, /allow delete:[\s\S]*existing\(\)\.tenantId == tenantId/);
  assert.match(movingBlock, /existing\(\)\.tenantId == tenantId/);
  assert.match(movingBlock, /incoming\(\)\.tenantId == tenantId/);
  assert.match(movingBlock, /isTenantOperational\(tenantId\)/);
  assert.match(movingBlock, /hasTenantModulePerm\(tenantId, 'quotes'\)/);
  assert.equal(movingBlock.includes('isPlatformAdmin'), false);
  assert.equal(rules.includes('allow read, write: if true'), false);
});

test('Payload de criação de MovingQuote e PDF funcionam com campos mínimos sem violar Firestore Rules', () => {
  const tenant = makeSampleTenant();
  const originAddress = sanitizeMovingAddress({
    ...createEmptyMovingAddress(),
    city: 'São Paulo',
  });
  const destinationAddress = sanitizeMovingAddress({
    ...createEmptyMovingAddress(),
    city: 'Osasco',
  });
  const details = sanitizeMovingDetails(createEmptyMovingDetails());
  const pricing = sanitizeMovingPricing(createEmptyMovingPricing());

  const payload = {
    tenantId: 'ten_Fj9cKrzLi0P8KxjqM6D6',
    ownerUid: 'Fj9cKrzLi0P8KxjqM6D6Sh7aDLE2',
    code: 'MUD-2026-001',
    clientName: 'Cliente Teste',
    clientPhone: '',
    clientCpf: '',
    movingDate: '2026-11-30',
    originAddress,
    destinationAddress,
    details,
    pricing,
    status: 'draft' as const,
  };

  assert.deepEqual(Object.keys(originAddress).sort(), [
    'cep',
    'city',
    'complement',
    'floor',
    'hasElevator',
    'neighborhood',
    'number',
    'propertyType',
    'state',
    'street',
  ]);
  assert.deepEqual(Object.keys(details).sort(), [
    'additionalNotes',
    'bedsCount',
    'boxesCount',
    'fridgesCount',
    'helpersCount',
    'needsAssembly',
    'needsDisassembly',
    'needsPacking',
    'otherFurniture',
    'roomsCount',
    'sofasCount',
    'tablesChairsCount',
    'wardrobesCount',
    'washingMachinesCount',
  ]);
  assert.deepEqual(Object.keys(pricing).sort(), [
    'assemblyDisassembly',
    'discount',
    'helpers',
    'otherCosts',
    'packing',
    'stairsFee',
    'tolls',
    'totalValue',
    'transport',
  ]);
  assert.ok(payload.code.length >= 2 && payload.code.length <= 32);
  assert.ok(payload.clientName.length >= 2 && payload.clientName.length <= 120);
  assert.ok(payload.originAddress.city.length >= 1 && payload.destinationAddress.city.length >= 1);

  const minimalPdf = generateMovingQuotePdf({ id: 'draft', ...payload }, tenant, { save: false });
  const buf = Buffer.from(minimalPdf.output('arraybuffer'));
  assert.equal(buf.subarray(0, 5).toString('utf-8'), '%PDF-');
});

test('Orçamentos de Mudanças: buildMovingQuoteWritePayload aceita formato BR e valida campos obrigatórios', () => {
  assert.equal(parseBrazilianNumberInput('1.500,75'), 1500.75);
  assert.equal(parseBrazilianNumberInput('250,5'), 250.5);
  assert.equal(parseBrazilianNumberInput('R$ 3.200,00'), 3200);
  assert.equal(parseBrazilianNumberInput(''), 0);

  const valid = buildMovingQuoteWritePayload({
    code: ' MUD-2026-099 ',
    clientName: ' Maria Silva ',
    clientPhone: '',
    clientCpf: '',
    movingDate: '',
    originAddress: { ...createEmptyMovingAddress(), city: 'São Paulo', state: 'sp' },
    destinationAddress: { ...createEmptyMovingAddress(), city: 'Santos', state: 'SP' },
    details: createEmptyMovingDetails(),
    pricing: {
      ...createEmptyMovingPricing(),
      transport: parseBrazilianNumberInput('1.800,50'),
      helpers: parseBrazilianNumberInput('350,00'),
      discount: parseBrazilianNumberInput('50,50'),
    },
    status: 'draft',
  });

  assert.equal(valid.code, 'MUD-2026-099');
  assert.equal(valid.clientName, 'Maria Silva');
  assert.equal(valid.originAddress.street, '');
  assert.equal(valid.originAddress.state, 'SP');
  assert.equal(valid.pricing.totalValue, 2100);
  assert.match(valid.movingDate, /^\d{4}-\d{2}-\d{2}$/);

  assert.throws(
    () =>
      buildMovingQuoteWritePayload({
        code: 'M',
        clientName: 'Maria Silva',
        originAddress: { ...createEmptyMovingAddress(), city: 'São Paulo' },
        destinationAddress: { ...createEmptyMovingAddress(), city: 'Santos' },
        details: createEmptyMovingDetails(),
        pricing: createEmptyMovingPricing(),
        status: 'draft',
      }),
    /código válido/i
  );

  assert.throws(
    () =>
      buildMovingQuoteWritePayload({
        code: 'MUD-01',
        clientName: 'Maria Silva',
        originAddress: createEmptyMovingAddress(),
        destinationAddress: { ...createEmptyMovingAddress(), city: 'Santos' },
        details: createEmptyMovingDetails(),
        pricing: createEmptyMovingPricing(),
        status: 'draft',
      }),
    /endereço de origem/i
  );

  assert.match(
    formatMovingQuoteFirestoreError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }),
    /Sem permissão no Firebase/i
  );
  assert.match(
    formatMovingQuoteFirestoreError({ code: 'unavailable', message: 'Client is offline' }),
    /Sem conexão/i
  );
});

test('Diagnóstico de acesso e mensagens específicas de erro para Orçamentos de Mudanças', () => {
  const nowMs = Date.UTC(2026, 10, 20, 12, 0, 0);
  const futureTs = {
    toMillis: () => nowMs + 10 * 24 * 60 * 60 * 1000,
    toDate: () => new Date(nowMs + 10 * 24 * 60 * 60 * 1000),
  } as unknown as NonNullable<Tenant['accessExpiresAt']>;
  const pastTs = {
    toMillis: () => nowMs - 24 * 60 * 60 * 1000,
    toDate: () => new Date(nowMs - 24 * 60 * 60 * 1000),
  } as unknown as NonNullable<Tenant['trialEndAt']>;

  const operationalTrialTenant: Tenant = {
    ...makeSampleTenant(),
    status: 'trial',
    trialEndAt: pastTs,
    accessExpiresAt: futureTs,
  };

  // 1. Não autenticado
  const unauth = diagnoseMovingQuoteAccess({
    isAuthenticated: false,
    emailVerified: false,
    uid: null,
    role: 'COMPANY_OWNER',
    userTenantId: 'ten_lima_demo',
    tenant: operationalTrialTenant,
    member: null,
    nowMs,
  });
  assert.equal(unauth.allowed, false);
  assert.equal(unauth.category, 'auth');

  // 2. E-mail não verificado
  const unverified = diagnoseMovingQuoteAccess({
    isAuthenticated: true,
    emailVerified: false,
    uid: 'owner_123',
    role: 'COMPANY_OWNER',
    userTenantId: 'ten_lima_demo',
    tenant: operationalTrialTenant,
    member: null,
    nowMs,
  });
  assert.equal(unverified.allowed, false);
  assert.equal(unverified.category, 'auth');

  // 3. Usuário pertence a outra empresa (isolamento multiempresa)
  const crossTenant = diagnoseMovingQuoteAccess({
    isAuthenticated: true,
    emailVerified: true,
    uid: 'other_user',
    role: 'COMPANY_OWNER',
    userTenantId: 'ten_other',
    tenant: operationalTrialTenant,
    member: null,
    nowMs,
  });
  assert.equal(crossTenant.allowed, false);
  assert.equal(crossTenant.category, 'tenant');

  // 4. Empresa sem timestamps no servidor (ex: documento antigo sem accessExpiresAt/trialEndAt)
  const missingServerTs = diagnoseMovingQuoteAccess({
    isAuthenticated: true,
    emailVerified: true,
    uid: 'owner_123',
    role: 'COMPANY_OWNER',
    userTenantId: 'ten_lima_demo',
    tenant: makeSampleTenant(),
    member: null,
    nowMs,
  });
  assert.equal(missingServerTs.allowed, false);
  assert.equal(missingServerTs.category, 'subscription');

  // 5. Colaborador sem permissão no módulo quotes
  const empNoQuotes = diagnoseMovingQuoteAccess({
    isAuthenticated: true,
    emailVerified: true,
    uid: 'emp_1',
    role: 'EMPLOYEE',
    userTenantId: 'ten_lima_demo',
    tenant: operationalTrialTenant,
    member: {
      uid: 'emp_1',
      tenantId: 'ten_lima_demo',
      email: 'emp@lima.com',
      displayName: 'Operador',
      role: 'EMPLOYEE',
      permissions: { ...DEFAULT_EMPLOYEE_PERMISSIONS, quotes: false },
      active: true,
    },
    nowMs,
  });
  assert.equal(empNoQuotes.allowed, false);
  assert.equal(empNoQuotes.category, 'permission');

  // 6. Proprietário em período de teste prorrogado via accessExpiresAt passa
  const ownerOk = diagnoseMovingQuoteAccess({
    isAuthenticated: true,
    emailVerified: true,
    uid: 'owner_123',
    role: 'COMPANY_OWNER',
    userTenantId: 'ten_lima_demo',
    tenant: operationalTrialTenant,
    member: {
      uid: 'owner_123',
      tenantId: 'ten_lima_demo',
      email: 'contato@limatransportes.com.br',
      displayName: 'Proprietário',
      role: 'COMPANY_OWNER',
      permissions: { ...FULL_COMPANY_PERMISSIONS },
      active: true,
    },
    nowMs,
  });
  assert.equal(ownerOk.allowed, true);

  // Mensagens contextuais do formatMovingQuoteFirestoreError
  assert.match(
    formatMovingQuoteFirestoreError(
      { code: 'unauthenticated', message: 'Request had invalid authentication credentials' }
    ),
    /sessão de login expirou/i
  );
  assert.match(
    formatMovingQuoteFirestoreError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { subscriptionBlocked: true, subscriptionReason: 'Plano vencido' }
    ),
    /Assinatura ou período de teste inativo/i
  );
  assert.match(
    formatMovingQuoteFirestoreError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { hasServerTimestamps: false }
    ),
    /não possui data de validade válida no servidor/i
  );
  assert.match(
    formatMovingQuoteFirestoreError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { hasModuleAccess: false }
    ),
    /módulo de Orçamentos/i
  );
  assert.match(
    formatMovingQuoteFirestoreError({ code: 'not-found', message: 'No document to update' }),
    /não foi encontrado/i
  );
  assert.match(
    formatMovingQuoteFirestoreError({ code: 'invalid-argument', message: 'Invalid field value' }),
    /formato ou tamanho inválido/i
  );
});
