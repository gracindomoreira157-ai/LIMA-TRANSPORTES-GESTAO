import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildFreightPayloadFromMovingBudget,
  buildMovingBudgetWritePayload,
  calculateMovingBudgetTotals,
  computeMovingBudgetDashboardMetrics,
  createDefaultMovingBudgetForm,
  filterMovingBudgets,
  generateNextMovingBudgetCode,
  parseCurrencyNumber,
} from '../src/lib/movingBudgets.ts';
import {
  buildMovingBudgetWhatsAppUrl,
  generateMovingBudgetPdf,
} from '../src/lib/pdfAndWhatsApp.ts';
import {
  MOVING_BUDGET_STATUS_LABELS,
  type MovingBudget,
  type Tenant,
} from '../src/types/domain.ts';

function makeTenant(): Tenant {
  return {
    id: 'ten_demo',
    ownerUid: 'uid_owner_1',
    ownerEmail: 'contato@limatransportes.com.br',
    companyName: 'Lima Transportes Mudanças LTDA',
    cnpj: '11.222.333/0001-81',
    phone: '(11) 99999-8888',
    city: 'São Paulo',
    state: 'SP',
    planId: 'profissional',
    status: 'active',
    trialEndsAt: '2026-12-10',
    currentPeriodEnd: '2027-01-10',
  };
}

function makeSampleBudget(overrides: Partial<MovingBudget> = {}): MovingBudget {
  return {
    id: 'mb_1',
    tenantId: 'ten_demo',
    ownerUid: 'uid_owner_1',
    code: 'MUD-2026-001',
    clientId: '',
    clientName: 'Ana Paula Ferreira',
    clientPhone: '(11) 98765-4321',
    clientDocument: '529.982.247-25',
    movingDate: '2026-12-15',
    validUntil: '2026-12-22',
    paymentMethod: 'pix',
    status: 'approved',
    originCep: '01310-100',
    originAddress: 'Av. Paulista, 1000 - Bela Vista',
    originCity: 'São Paulo',
    originState: 'SP',
    originPropertyType: 'apartamento',
    originFloor: '8º',
    originHasElevator: true,
    destinationCep: '13015-000',
    destinationAddress: 'Rua Barão de Jaguara, 250 - Centro',
    destinationCity: 'Campinas',
    destinationState: 'SP',
    destinationPropertyType: 'casa',
    destinationFloor: 'Térreo',
    destinationHasElevator: false,
    roomsCount: 3,
    boxesCount: 35,
    helpersCount: 3,
    needsDisassembly: true,
    needsAssembly: true,
    needsPacking: true,
    inventorySummary: '1 sofá 3 lugares, 2 camas, 2 guarda-roupas, 1 geladeira',
    notes: 'Agendar entrada na portaria até 17h.',
    transportValue: 1800,
    helpersValue: 600,
    packingValue: 450,
    assemblyValue: 350,
    stairsValue: 100,
    tollsValue: 80,
    otherCostsValue: 20,
    discountValue: 150,
    totalValue: 3250,
    ...overrides,
  };
}

test('Orçamentos de Mudanças: cálculo automático e parsing de valores BR', () => {
  assert.equal(parseCurrencyNumber('1.850,50'), 1850.5);
  assert.equal(parseCurrencyNumber('450,25'), 450.25);
  assert.equal(parseCurrencyNumber(-50), 0);
  assert.equal(parseCurrencyNumber(''), 0);

  const totals = calculateMovingBudgetTotals({
    transportValue: '1.800,00',
    helpersValue: '600',
    packingValue: '450,50',
    assemblyValue: 350,
    stairsValue: 100,
    tollsValue: 80,
    otherCostsValue: 20,
    discountValue: '150,50',
  });
  assert.equal(totals.subtotal, 3400.5);
  assert.equal(totals.discountValue, 150.5);
  assert.equal(totals.totalValue, 3250);

  // Discount larger than subtotal never produces negative total
  const clamped = calculateMovingBudgetTotals({
    transportValue: 500,
    helpersValue: 0,
    packingValue: 0,
    assemblyValue: 0,
    stairsValue: 0,
    tollsValue: 0,
    otherCostsValue: 0,
    discountValue: 900,
  });
  assert.equal(clamped.totalValue, 0);
});

test('Orçamentos de Mudanças: buildMovingBudgetWritePayload gera contrato 100% plano e compatível com firestore.rules', () => {
  const form = createDefaultMovingBudgetForm(0);
  form.clientName = 'Carlos Eduardo Lima';
  form.clientPhone = '(11) 98123-4567';
  form.originCity = 'São Paulo';
  form.originState = 'sp';
  form.destinationCity = 'Santos';
  form.destinationState = 'sp';
  form.transportValue = '2.100,00';
  form.helpersValue = '400,00';
  form.discountValue = '100,00';

  const payload = buildMovingBudgetWritePayload(form);
  assert.equal(payload.code, generateNextMovingBudgetCode(0));
  assert.equal(payload.originState, 'SP');
  assert.equal(payload.destinationState, 'SP');
  assert.equal(payload.totalValue, 2400);

  // Verify every value is primitive (flat schema, zero nested maps)
  for (const [k, v] of Object.entries(payload)) {
    assert.notEqual(v, undefined, `Campo ${k} não pode ser undefined`);
    assert.notEqual(typeof v, 'object', `Campo ${k} deve ser primitivo (esquema plano)`);
  }

  // Required fields validation
  assert.throws(() => buildMovingBudgetWritePayload({ ...form, clientName: '' }), /cliente/i);
  assert.throws(
    () => buildMovingBudgetWritePayload({ ...form, originCity: '', originAddress: '' }),
    /origem/i
  );
  assert.throws(
    () => buildMovingBudgetWritePayload({ ...form, destinationCity: '', destinationAddress: '' }),
    /destino/i
  );
});

test('Orçamentos de Mudanças: filtros, KPIs de dashboard e conversão em frete', () => {
  assert.equal(MOVING_BUDGET_STATUS_LABELS.approved, 'Aprovado');
  assert.equal(MOVING_BUDGET_STATUS_LABELS.converted, 'Convertido em frete');

  const b1 = makeSampleBudget({ id: '1', status: 'draft', totalValue: 1000, movingDate: '2026-12-05' });
  const b2 = makeSampleBudget({
    id: '2',
    code: 'MUD-2026-002',
    clientName: 'Roberto Silva',
    clientPhone: '(11) 91111-2222',
    status: 'approved',
    totalValue: 3000,
    movingDate: '2026-12-15',
  });
  const b3 = makeSampleBudget({
    id: '3',
    code: 'MUD-2026-003',
    status: 'converted',
    totalValue: 4500,
    movingDate: '2026-12-25',
  });

  const all = [b1, b2, b3];
  assert.equal(filterMovingBudgets(all, { search: 'roberto' }).length, 1);
  assert.equal(filterMovingBudgets(all, { search: '911112222' })[0].id, '2');
  assert.equal(filterMovingBudgets(all, { status: 'approved' })[0].id, '2');
  assert.equal(filterMovingBudgets(all, { dateFrom: '2026-12-10', dateTo: '2026-12-20' })[0].id, '2');

  const metrics = computeMovingBudgetDashboardMetrics(all);
  assert.equal(metrics.totalCount, 3);
  assert.equal(metrics.approvedCount, 1);
  assert.equal(metrics.convertedCount, 1);
  assert.equal(metrics.totalProposedValue, 8500);
  assert.equal(metrics.totalConvertedValue, 4500);

  const converted = buildFreightPayloadFromMovingBudget({
    budget: b2,
    tenantId: 'ten_demo',
    ownerUid: 'uid_owner_1',
    nextFreightNumber: 7,
    year: 2026,
  });
  assert.equal(converted.freightCode, 'FRT-2026-007');
  assert.equal(converted.freightData.freightValue, 3000);
  assert.equal(converted.freightData.netProfit, 3000);
  assert.equal(converted.freightData.origin, 'São Paulo/SP');
  assert.equal(converted.freightData.destination, 'Campinas/SP');

  assert.throws(
    () =>
      buildFreightPayloadFromMovingBudget({
        budget: b3,
        tenantId: 'ten_demo',
        ownerUid: 'uid_owner_1',
        nextFreightNumber: 8,
      }),
    /já foi convertido/i
  );
});

test('Orçamentos de Mudanças: geração de PDF profissional e link de WhatsApp', () => {
  const tenant = makeTenant();
  const budget = makeSampleBudget();

  const pdfDoc = generateMovingBudgetPdf(budget, tenant, { save: false });
  const pdfOutput = pdfDoc.output('arraybuffer');
  const header = new TextDecoder('ascii').decode(new Uint8Array(pdfOutput).slice(0, 5));
  assert.equal(header, '%PDF-');
  assert.ok(pdfOutput.byteLength > 1500, 'PDF gerado deve conter conteúdo completo');

  const waUrl = buildMovingBudgetWhatsAppUrl(budget, tenant);
  assert.match(waUrl, /^https:\/\/wa\.me\/5511987654321\?text=/);
  assert.ok(decodeURIComponent(waUrl).includes('MUD-2026-001'));
  assert.ok(decodeURIComponent(waUrl).includes('Ana Paula Ferreira'));
});

test('Firestore Rules e Blueprint: movingQuotes removido e movingBudgets protegido por isolamento multiempresa', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
  const blueprint = fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf-8');

  assert.equal(rules.includes('movingQuotes'), false, 'Coleção antiga movingQuotes deve ser removida');
  assert.equal(rules.includes('isValidMovingQuote'), false, 'Validador antigo isValidMovingQuote deve ser removido');
  assert.match(rules, /function isValidMovingBudget\(data\)/);
  assert.match(rules, /match \/movingBudgets\/\{budgetId\}/);

  const section = rules.slice(rules.indexOf('match /movingBudgets/{budgetId}'));
  assert.match(section, /isValidMovingBudget\(incoming\(\)\)/);
  assert.match(section, /canOperateTenantModule\(tenantId, 'quotes'\)/);
  assert.match(section, /incoming\(\)\.tenantId == tenantId/);

  assert.equal(blueprint.includes('movingQuotes'), false);
  assert.ok(blueprint.includes('/tenants/{tenantId}/movingBudgets/{budgetId}'));
});
