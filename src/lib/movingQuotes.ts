import {
  MOVING_PROPERTY_TYPE_LABELS,
  MOVING_QUOTE_STATUS_LABELS,
  todayISO,
  type Client,
  type FreightPaymentStatus,
  type FreightStatus,
  type MovingAddress,
  type MovingDetails,
  type MovingPricing,
  type MovingQuote,
  type PaymentMethod,
} from '../types/domain';

export function createEmptyMovingAddress(): MovingAddress {
  return {
    cep: '',
    street: '',
    number: '',
    complement: '',
    neighborhood: '',
    city: '',
    state: '',
    propertyType: 'casa',
    floor: '',
    hasElevator: false,
  };
}

export function createEmptyMovingDetails(): MovingDetails {
  return {
    roomsCount: 1,
    boxesCount: 0,
    sofasCount: 0,
    bedsCount: 0,
    wardrobesCount: 0,
    fridgesCount: 0,
    washingMachinesCount: 0,
    tablesChairsCount: 0,
    otherFurniture: '',
    needsDisassembly: false,
    needsAssembly: false,
    needsPacking: false,
    helpersCount: 2,
    additionalNotes: '',
  };
}

export function createEmptyMovingPricing(): MovingPricing {
  return {
    transport: 0,
    helpers: 0,
    packing: 0,
    assemblyDisassembly: 0,
    stairsFee: 0,
    tolls: 0,
    otherCosts: 0,
    discount: 0,
    totalValue: 0,
  };
}

function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function safePositiveNumber(value: unknown, max = 100_000_000): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(max, roundCurrency(num));
}

function safePositiveInt(value: unknown, max = 100_000): number {
  const num = Math.floor(Number(value));
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(max, num);
}

export function calculateMovingQuoteSubtotal(
  pricing: Omit<MovingPricing, 'totalValue'>
): number {
  const sum =
    safePositiveNumber(pricing.transport) +
    safePositiveNumber(pricing.helpers) +
    safePositiveNumber(pricing.packing) +
    safePositiveNumber(pricing.assemblyDisassembly) +
    safePositiveNumber(pricing.stairsFee) +
    safePositiveNumber(pricing.tolls) +
    safePositiveNumber(pricing.otherCosts);
  return roundCurrency(sum);
}

export function calculateMovingQuoteTotal(
  pricing: Omit<MovingPricing, 'totalValue'>
): number {
  const subtotal = calculateMovingQuoteSubtotal(pricing);
  const discount = safePositiveNumber(pricing.discount);
  return Math.max(0, roundCurrency(subtotal - discount));
}

export function normalizeDigits(value?: string): string {
  return (value || '').replace(/\D/g, '');
}

export function normalizeText(value?: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

export function sanitizeMovingAddress(addr: MovingAddress): MovingAddress {
  return {
    cep: (addr.cep || '').trim().slice(0, 16),
    street: (addr.street || '').trim().slice(0, 160),
    number: (addr.number || '').trim().slice(0, 24),
    complement: (addr.complement || '').trim().slice(0, 100),
    neighborhood: (addr.neighborhood || '').trim().slice(0, 100),
    city: (addr.city || '').trim().slice(0, 80),
    state: (addr.state || '').trim().toUpperCase().slice(0, 4),
    propertyType: addr.propertyType,
    floor: (addr.floor || '').trim().slice(0, 24),
    hasElevator: Boolean(addr.hasElevator),
  };
}

export function sanitizeMovingDetails(details: MovingDetails): MovingDetails {
  return {
    roomsCount: safePositiveInt(details.roomsCount, 1000),
    boxesCount: safePositiveInt(details.boxesCount, 100000),
    sofasCount: safePositiveInt(details.sofasCount, 1000),
    bedsCount: safePositiveInt(details.bedsCount, 1000),
    wardrobesCount: safePositiveInt(details.wardrobesCount, 1000),
    fridgesCount: safePositiveInt(details.fridgesCount, 1000),
    washingMachinesCount: safePositiveInt(details.washingMachinesCount, 1000),
    tablesChairsCount: safePositiveInt(details.tablesChairsCount, 1000),
    otherFurniture: (details.otherFurniture || '').trim().slice(0, 500),
    needsDisassembly: Boolean(details.needsDisassembly),
    needsAssembly: Boolean(details.needsAssembly),
    needsPacking: Boolean(details.needsPacking),
    helpersCount: safePositiveInt(details.helpersCount, 100),
    additionalNotes: (details.additionalNotes || '').trim().slice(0, 1000),
  };
}

export function sanitizeMovingPricing(
  pricing: Omit<MovingPricing, 'totalValue'>
): MovingPricing {
  const sanitizedBase = {
    transport: safePositiveNumber(pricing.transport),
    helpers: safePositiveNumber(pricing.helpers),
    packing: safePositiveNumber(pricing.packing),
    assemblyDisassembly: safePositiveNumber(pricing.assemblyDisassembly),
    stairsFee: safePositiveNumber(pricing.stairsFee),
    tolls: safePositiveNumber(pricing.tolls),
    otherCosts: safePositiveNumber(pricing.otherCosts),
    discount: safePositiveNumber(pricing.discount),
  };
  return {
    ...sanitizedBase,
    totalValue: calculateMovingQuoteTotal(sanitizedBase),
  };
}

export function formatMovingAddressShort(addr: MovingAddress): string {
  const cityState = [addr.city?.trim(), addr.state?.trim().toUpperCase()]
    .filter(Boolean)
    .join(' - ');
  if (cityState) return cityState.slice(0, 120);
  const streetPart = [addr.street?.trim(), addr.number?.trim()].filter(Boolean).join(', ');
  return (streetPart || 'Endereço não informado').slice(0, 120);
}

export function formatMovingAddressFull(addr: MovingAddress): string {
  const line1 = [
    addr.street?.trim(),
    addr.number?.trim() ? `nº ${addr.number.trim()}` : '',
    addr.complement?.trim(),
  ]
    .filter(Boolean)
    .join(', ');
  const line2 = [
    addr.neighborhood?.trim(),
    [addr.city?.trim(), addr.state?.trim().toUpperCase()].filter(Boolean).join('/'),
    addr.cep?.trim() ? `CEP ${addr.cep.trim()}` : '',
  ]
    .filter(Boolean)
    .join(' - ');
  const propertyMeta = [
    MOVING_PROPERTY_TYPE_LABELS[addr.propertyType] || addr.propertyType,
    addr.floor?.trim() ? `${addr.floor.trim()}º andar` : null,
    `Elevador: ${addr.hasElevator ? 'Sim' : 'Não'}`,
  ]
    .filter(Boolean)
    .join(' · ');

  return [line1, line2, propertyMeta].filter(Boolean).join(' | ');
}

export function findExistingClientMatch(
  clients: Client[],
  candidate: { cpf?: string; name: string; phone?: string }
): Client | undefined {
  const candidateCpf = normalizeDigits(candidate.cpf);
  const candidatePhone = normalizeDigits(candidate.phone);
  const candidateName = normalizeText(candidate.name);

  if (candidateCpf.length >= 11) {
    const byDoc = clients.find((c) => normalizeDigits(c.document) === candidateCpf);
    if (byDoc) return byDoc;
  }

  if (candidateName) {
    const byNameAndPhone = clients.find((c) => {
      if (normalizeText(c.name) !== candidateName) return false;
      const existingPhone = normalizeDigits(c.phone);
      if (!candidatePhone || !existingPhone) return true;
      return existingPhone === candidatePhone;
    });
    if (byNameAndPhone) return byNameAndPhone;
  }

  if (candidatePhone.length >= 10 && candidateName) {
    const firstWord = candidateName.split(' ')[0];
    const byPhoneAndFirstName = clients.find((c) => {
      const existingPhone = normalizeDigits(c.phone);
      const existingFirstWord = normalizeText(c.name).split(' ')[0];
      return existingPhone === candidatePhone && existingFirstWord === firstWord;
    });
    if (byPhoneAndFirstName) return byPhoneAndFirstName;
  }

  return undefined;
}

export function buildMovingSummaryForFreight(quote: MovingQuote): {
  cargoDescription: string;
  notes: string;
} {
  const d = quote.details;
  const itemParts = [
    d.roomsCount ? `${d.roomsCount} quarto(s)` : null,
    d.boxesCount ? `${d.boxesCount} caixa(s)` : null,
    d.sofasCount ? `${d.sofasCount} sofá(s)` : null,
    d.bedsCount ? `${d.bedsCount} cama(s)` : null,
    d.wardrobesCount ? `${d.wardrobesCount} guarda-roupa(s)` : null,
    d.fridgesCount ? `${d.fridgesCount} geladeira(s)` : null,
    d.washingMachinesCount ? `${d.washingMachinesCount} máq. lavar` : null,
    d.tablesChairsCount ? `${d.tablesChairsCount} mesa/cadeiras` : null,
  ].filter(Boolean);

  const services = [
    d.needsDisassembly ? 'Desmontagem' : null,
    d.needsAssembly ? 'Montagem' : null,
    d.needsPacking ? 'Embalagem' : null,
    d.helpersCount > 0 ? `${d.helpersCount} ajudante(s)` : null,
  ].filter(Boolean);

  const cargoDescription = `Mudança (${quote.code}): ${
    [...itemParts.slice(0, 4), ...services].join(', ') || 'Mudança residencial/comercial'
  }`.slice(0, 200);

  const notes = [
    `Convertido do orçamento de mudança ${quote.code} (${MOVING_QUOTE_STATUS_LABELS[quote.status]}).`,
    `Origem: ${formatMovingAddressFull(quote.originAddress)}`,
    `Destino: ${formatMovingAddressFull(quote.destinationAddress)}`,
    services.length > 0 ? `Serviços: ${services.join(', ')}.` : null,
    d.otherFurniture ? `Outros móveis: ${d.otherFurniture}.` : null,
    d.additionalNotes ? `Obs: ${d.additionalNotes}` : null,
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 600);

  return { cargoDescription, notes };
}

export interface MovingToFreightPayload {
  freightData: {
    tenantId: string;
    ownerUid: string;
    code: string;
    clientId: string;
    clientName: string;
    vehicleId: string;
    vehiclePlate: string;
    driverName: string;
    origin: string;
    destination: string;
    distanceKm: number;
    cargoDescription: string;
    weightKg: number;
    freightValue: number;
    totalExpenses: number;
    netProfit: number;
    paymentMethod: PaymentMethod;
    paymentStatus: FreightPaymentStatus;
    status: FreightStatus;
    departureDate: string;
    deliveryDate: string;
    notes: string;
  };
  newClientData: {
    tenantId: string;
    ownerUid: string;
    name: string;
    document: string;
    phone: string;
    email: string;
    city: string;
    state: string;
    address: string;
    notes: string;
    active: boolean;
  } | null;
  matchedClient: Client | null;
}

export function buildFreightPayloadFromMovingQuote(params: {
  quote: MovingQuote;
  tenantId: string;
  ownerUid: string;
  freightCode: string;
  existingClients: Client[];
  resolvedClientIdIfNew: string;
  canCreateClient: boolean;
}): MovingToFreightPayload {
  const {
    quote,
    tenantId,
    ownerUid,
    freightCode,
    existingClients,
    resolvedClientIdIfNew,
    canCreateClient,
  } = params;

  if (quote.status === 'converted' || quote.convertedFreightId) {
    throw new Error('Este orçamento já foi convertido em frete.');
  }
  if (quote.status !== 'approved') {
    throw new Error('Apenas orçamentos aprovados podem ser convertidos em frete.');
  }

  const matchedClient =
    findExistingClientMatch(existingClients, {
      cpf: quote.clientCpf,
      name: quote.clientName,
      phone: quote.clientPhone,
    }) || null;

  const clientId = matchedClient
    ? matchedClient.id
    : canCreateClient
    ? resolvedClientIdIfNew
    : '';

  const { cargoDescription, notes } = buildMovingSummaryForFreight(quote);
  const totalValue = safePositiveNumber(quote.pricing.totalValue);

  const originStreetAddress = [
    quote.originAddress.street,
    quote.originAddress.number,
    quote.originAddress.neighborhood,
  ]
    .filter(Boolean)
    .join(', ')
    .slice(0, 200);

  const newClientData =
    !matchedClient && canCreateClient
      ? {
          tenantId,
          ownerUid,
          name: quote.clientName.trim().slice(0, 120),
          document: (quote.clientCpf || '').trim().slice(0, 24),
          phone: (quote.clientPhone || '').trim().slice(0, 32),
          email: '',
          city: (quote.originAddress.city || '').trim().slice(0, 80),
          state: (quote.originAddress.state || '').trim().toUpperCase().slice(0, 4),
          address: originStreetAddress,
          notes: `Cadastrado automaticamente a partir do orçamento de mudança ${quote.code}.`.slice(0, 500),
          active: true,
        }
      : null;

  return {
    freightData: {
      tenantId,
      ownerUid,
      code: freightCode.slice(0, 32),
      clientId,
      clientName: (matchedClient?.name || quote.clientName).trim().slice(0, 120),
      vehicleId: '',
      vehiclePlate: '',
      driverName: '',
      origin: formatMovingAddressShort(quote.originAddress),
      destination: formatMovingAddressShort(quote.destinationAddress),
      distanceKm: 0,
      cargoDescription,
      weightKg: 0,
      freightValue: totalValue,
      totalExpenses: 0,
      netProfit: totalValue,
      paymentMethod: 'pix',
      paymentStatus: 'pending',
      status: 'scheduled',
      departureDate: quote.movingDate || todayISO(),
      deliveryDate: '',
      notes,
    },
    newClientData,
    matchedClient,
  };
}

export function filterMovingQuotes(
  quotes: MovingQuote[],
  filters: {
    search?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
  }
): MovingQuote[] {
  const searchRaw = (filters.search || '').trim();
  const searchNorm = normalizeText(searchRaw);
  const searchDigits = normalizeDigits(searchRaw);
  const statusFilter = filters.status || 'all';
  const dateFrom = (filters.dateFrom || '').trim();
  const dateTo = (filters.dateTo || '').trim();

  return quotes.filter((q) => {
    if (statusFilter !== 'all' && q.status !== statusFilter) {
      return false;
    }

    if (dateFrom && (!q.movingDate || q.movingDate < dateFrom)) {
      return false;
    }

    if (dateTo && (!q.movingDate || q.movingDate > dateTo)) {
      return false;
    }

    if (searchNorm || searchDigits) {
      const nameMatches = searchNorm ? normalizeText(q.clientName).includes(searchNorm) : false;
      const codeMatches = searchNorm ? normalizeText(q.code).includes(searchNorm) : false;
      const phoneMatches =
        (searchNorm && normalizeText(q.clientPhone).includes(searchNorm)) ||
        (searchDigits.length > 0 && normalizeDigits(q.clientPhone).includes(searchDigits));
      if (!nameMatches && !codeMatches && !phoneMatches) {
        return false;
      }
    }

    return true;
  });
}

export interface MovingQuoteDashboardMetrics {
  totalCount: number;
  sentCount: number;
  approvedCount: number;
  rejectedCount: number;
  totalProposedValue: number;
  totalConvertedValue: number;
}

export function computeMovingQuoteDashboardMetrics(
  movingQuotes: MovingQuote[]
): MovingQuoteDashboardMetrics {
  let sentCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let totalProposedValue = 0;
  let totalConvertedValue = 0;

  for (const quote of movingQuotes) {
    const val = safePositiveNumber(quote.pricing?.totalValue);
    totalProposedValue += val;

    if (quote.status === 'sent') sentCount += 1;
    if (quote.status === 'approved') approvedCount += 1;
    if (quote.status === 'rejected') rejectedCount += 1;
    if (quote.status === 'converted') totalConvertedValue += val;
  }

  return {
    totalCount: movingQuotes.length,
    sentCount,
    approvedCount,
    rejectedCount,
    totalProposedValue: roundCurrency(totalProposedValue),
    totalConvertedValue: roundCurrency(totalConvertedValue),
  };
}
