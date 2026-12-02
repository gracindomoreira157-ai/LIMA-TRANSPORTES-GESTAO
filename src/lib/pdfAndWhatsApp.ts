import { jsPDF } from 'jspdf';
import autoTableImport from 'jspdf-autotable';
import {
  FREIGHT_EXPENSE_CATEGORY_LABELS,
  FREIGHT_PAYMENT_STATUS_LABELS,
  FREIGHT_STATUS_LABELS,
  MOVING_BUDGET_STATUS_LABELS,
  MOVING_PROPERTY_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  QUOTE_STATUS_LABELS,
  formatBRL,
  formatDateBR,
  type Freight,
  type FreightExpense,
  type MovingBudget,
  type Quote,
  type Tenant,
} from '../types/domain';
import {
  calculateMovingBudgetTotals,
  formatMovingAddressFull,
} from './movingBudgets';
import {
  computeFittedLogoRect,
  extractImageDimensionsFromDataUrl,
  getCompanyLogoFormat,
} from './companyLogo';

const autoTable =
  typeof autoTableImport === 'function'
    ? autoTableImport
    : typeof (autoTableImport as unknown as { default?: typeof autoTableImport })?.default === 'function'
    ? (autoTableImport as unknown as { default: typeof autoTableImport }).default
    : (autoTableImport as unknown as { autoTable: typeof autoTableImport }).autoTable;

function drawLimaTransportesLogo(doc: jsPDF, x: number, y: number) {
  // Emerald rounded square emblem
  doc.setFillColor(22, 163, 74);
  doc.roundedRect(x, y, 12, 12, 2, 2, 'F');

  // Minimalist white geometric truck silhouette inside emblem
  doc.setFillColor(255, 255, 255);
  doc.rect(x + 2, y + 3.5, 5.2, 4, 'F');
  doc.rect(x + 7.5, y + 4.8, 2.5, 2.7, 'F');
  doc.circle(x + 3.6, y + 8.6, 1, 'F');
  doc.circle(x + 8.6, y + 8.6, 1, 'F');
}

function drawCompanyLogoOrFallback(doc: jsPDF, tenant: Tenant): number {
  const logoDataUrl = tenant.logoDataUrl;
  const format = logoDataUrl ? getCompanyLogoFormat(logoDataUrl) : null;

  if (logoDataUrl && format) {
    try {
      const dims = extractImageDimensionsFromDataUrl(logoDataUrl);
      const maxImgW = 24;
      const maxImgH = 18;
      const fitted = computeFittedLogoRect(dims, maxImgW, maxImgH);

      const padX = 2;
      const padY = 2;
      const boxW = Math.max(14, fitted.width + padX * 2);
      const boxH = Math.max(14, fitted.height + padY * 2);
      const boxX = 14;
      const boxY = (34 - boxH) / 2;

      // Crisp white rounded badge so both dark and transparent logos stay sharp on jet-black header
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(boxX, boxY, boxW, boxH, 2, 2, 'F');

      const imgX = boxX + (boxW - fitted.width) / 2;
      const imgY = boxY + (boxH - fitted.height) / 2;
      doc.addImage(logoDataUrl, format, imgX, imgY, fitted.width, fitted.height, undefined, 'FAST');
      return boxX + boxW + 4;
    } catch {
      // Fallback cleanly to default emblem if image bytes fail to decode
    }
  }

  drawLimaTransportesLogo(doc, 14, 11);
  return 30;
}

function addPdfHeader(doc: jsPDF, tenant: Tenant, docTitle: string, code: string) {
  // Black corporate header bar
  doc.setFillColor(10, 12, 13);
  doc.rect(0, 0, 210, 34, 'F');

  // Green accent rule under header
  doc.setFillColor(22, 163, 74);
  doc.rect(0, 34, 210, 2, 'F');

  const textX = drawCompanyLogoOrFallback(doc, tenant);
  const maxTitleWidth = Math.max(60, 132 - textX);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  const companyTitle = (tenant.companyName || 'LIMA TRANSPORTES').toUpperCase();
  const titleLines = doc.splitTextToSize(companyTitle, maxTitleWidth) as string[];
  doc.text(titleLines[0] || companyTitle, textX, 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  const metaParts = [
    tenant.cnpj ? `CNPJ: ${tenant.cnpj}` : null,
    tenant.phone ? `Tel: ${tenant.phone}` : null,
    tenant.city ? `${tenant.city}${tenant.state ? '/' + tenant.state : ''}` : null,
  ].filter(Boolean);

  const companyMeta =
    metaParts.length > 0 ? metaParts.join('  ·  ') : 'LIMA TRANSPORTES GESTÃO';

  doc.setTextColor(200, 210, 205);
  const metaLines = doc.splitTextToSize(companyMeta, maxTitleWidth + 14) as string[];
  doc.text(metaLines[0] || companyMeta, textX, 21.5);

  doc.setTextColor(34, 197, 94);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(docTitle, 196, 15, { align: 'right' });

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10);
  doc.text(code, 196, 22, { align: 'right' });
}

export function generateQuotePdf(
  quote: Quote,
  tenant: Tenant,
  options: { save?: boolean } = { save: true }
): jsPDF {
  const doc = new jsPDF();
  addPdfHeader(doc, tenant, 'ORÇAMENTO DE FRETE', quote.code);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('Dados do Cliente e Rota', 14, 46);

  autoTable(doc, {
    startY: 50,
    theme: 'grid',
    headStyles: { fillColor: [15, 18, 20], textColor: [255, 255, 255] },
    styles: { fontSize: 9, cellPadding: 3 },
    body: [
      ['Cliente', quote.clientName, 'Telefone', quote.clientPhone || '-'],
      ['Origem', quote.origin, 'Destino', quote.destination],
      ['Distância Estimada', quote.distanceKm ? `${quote.distanceKm} km` : '-', 'Peso da Carga', quote.weightKg ? `${quote.weightKg} kg` : '-'],
      ['Descrição da Carga', quote.cargoDescription || '-', 'Validade', formatDateBR(quote.validUntil)],
      ['Forma de Pagamento', PAYMENT_METHOD_LABELS[quote.paymentMethod], 'Status', QUOTE_STATUS_LABELS[quote.status]],
    ],
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 110;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.rect(14, finalY + 8, 182, 24, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text('VALOR TOTAL DO FRETE ORÇADO', 20, finalY + 17);

  doc.setFontSize(16);
  doc.setTextColor(22, 163, 74);
  doc.text(formatBRL(quote.freightPrice), 20, finalY + 26);

  if (quote.notes) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('Observações:', 14, finalY + 44);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const splitNotes = doc.splitTextToSize(quote.notes, 180);
    doc.text(splitNotes, 14, finalY + 50);
  }

  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `${(tenant.companyName || 'LIMA TRANSPORTES GESTÃO').toUpperCase()} · Emitido em ${new Date().toLocaleDateString('pt-BR')}`,
    14,
    285
  );

  if (options.save !== false) {
    doc.save(`Orcamento_${quote.code}_${quote.clientName.replace(/\s+/g, '_')}.pdf`);
  }
  return doc;
}

export function generateMovingBudgetPdf(
  budget: MovingBudget,
  tenant: Tenant,
  options: { save?: boolean } = { save: true }
): jsPDF {
  const doc = new jsPDF();
  const safeCode = budget.code || 'MUD-001';
  const safeClientName = budget.clientName || 'Cliente';

  addPdfHeader(doc, tenant, 'ORÇAMENTO DE MUDANÇA', safeCode);

  const getLastY = (fallback: number) =>
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || fallback;

  // 1. Dados do Cliente e Condições
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('1. Dados do Cliente e Condições', 14, 44);

  autoTable(doc, {
    startY: 47,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    body: [
      ['Cliente', safeClientName, 'Telefone / WhatsApp', budget.clientPhone || '-'],
      ['CPF / CNPJ', budget.clientDocument || 'Não informado', 'Data da Mudança', formatDateBR(budget.movingDate)],
      [
        'Forma de Pagamento',
        PAYMENT_METHOD_LABELS[budget.paymentMethod] || 'Pix',
        'Validade da Proposta',
        formatDateBR(budget.validUntil),
      ],
      [
        'Status',
        MOVING_BUDGET_STATUS_LABELS[budget.status] || budget.status,
        'Código',
        safeCode,
      ],
    ],
  });

  // 2. Endereços de Origem e Destino
  const y1 = getLastY(84);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Endereços de Origem e Destino', 14, y1 + 8);

  const originText = formatMovingAddressFull({
    address: budget.originAddress || '',
    city: budget.originCity || '',
    state: budget.originState || '',
    cep: budget.originCep || '',
    propertyType: budget.originPropertyType || 'casa',
    floor: budget.originFloor || '',
    hasElevator: Boolean(budget.originHasElevator),
  });

  const destText = formatMovingAddressFull({
    address: budget.destinationAddress || '',
    city: budget.destinationCity || '',
    state: budget.destinationState || '',
    cep: budget.destinationCep || '',
    propertyType: budget.destinationPropertyType || 'casa',
    floor: budget.destinationFloor || '',
    hasElevator: Boolean(budget.destinationHasElevator),
  });

  autoTable(doc, {
    startY: y1 + 11,
    theme: 'grid',
    headStyles: { fillColor: [15, 18, 20], textColor: [255, 255, 255] },
    styles: { fontSize: 8.5, cellPadding: 3 },
    head: [['Endereço de Origem', 'Endereço de Destino']],
    body: [[originText, destText]],
  });

  // 3. Serviços e Inventário
  const y2 = getLastY(125);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('3. Serviços Contratados e Inventário', 14, y2 + 8);

  autoTable(doc, {
    startY: y2 + 11,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.3 },
    body: [
      [
        'Quartos',
        String(budget.roomsCount || 0),
        'Caixas estimadas',
        String(budget.boxesCount || 0),
        'Ajudantes',
        String(budget.helpersCount || 0),
      ],
      [
        'Desmontagem',
        budget.needsDisassembly ? 'Sim' : 'Não',
        'Montagem',
        budget.needsAssembly ? 'Sim' : 'Não',
        'Embalagem',
        budget.needsPacking ? 'Sim' : 'Não',
      ],
    ],
  });

  let y3 = getLastY(155);
  if (budget.inventorySummary) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Móveis / Inventário:', 14, y3 + 6);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const invLines = doc.splitTextToSize(budget.inventorySummary, 180);
    doc.text(invLines, 14, y3 + 11);
    y3 += 10 + invLines.length * 4.2;
  }

  // 4. Composição de Preços
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('4. Composição de Valores', 14, y3 + 8);

  const totals = calculateMovingBudgetTotals(budget);
  autoTable(doc, {
    startY: y3 + 11,
    theme: 'striped',
    headStyles: { fillColor: [15, 18, 20], textColor: [255, 255, 255] },
    styles: { fontSize: 8.5, cellPadding: 2.4 },
    head: [['Item', 'Valor', 'Item', 'Valor']],
    body: [
      ['Transporte / Caminhão', formatBRL(budget.transportValue || 0), 'Taxa de Escadas', formatBRL(budget.stairsValue || 0)],
      ['Equipe / Ajudantes', formatBRL(budget.helpersValue || 0), 'Pedágios', formatBRL(budget.tollsValue || 0)],
      ['Embalagem e Materiais', formatBRL(budget.packingValue || 0), 'Outros Custos', formatBRL(budget.otherCostsValue || 0)],
      ['Montagem e Desmontagem', formatBRL(budget.assemblyValue || 0), 'Desconto', `- ${formatBRL(budget.discountValue || 0)}`],
    ],
  });

  const y4 = getLastY(220);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(22, 163, 74);
  doc.rect(14, y4 + 6, 182, 22, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Subtotal: ${formatBRL(totals.subtotal)}  ·  Desconto: ${formatBRL(totals.discountValue)}`,
    18,
    y4 + 13
  );
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('VALOR TOTAL DO ORÇAMENTO DE MUDANÇA', 18, y4 + 22);

  doc.setFontSize(16);
  doc.setTextColor(22, 163, 74);
  doc.text(formatBRL(budget.totalValue ?? totals.totalValue), 192, y4 + 21, { align: 'right' });

  if (budget.notes) {
    const notesY = y4 + 34;
    if (notesY < 268) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text('Observações e Condições:', 14, notesY);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      const splitNotes = doc.splitTextToSize(budget.notes, 180);
      doc.text(splitNotes, 14, notesY + 5);
    }
  }

  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `${(tenant.companyName || 'LIMA TRANSPORTES GESTÃO').toUpperCase()} · Emitido em ${new Date().toLocaleDateString('pt-BR')}`,
    14,
    287
  );

  if (options.save !== false) {
    const fileCode = safeCode.replace(/[^a-zA-Z0-9_-]/g, '_');
    const fileClient = safeClientName.replace(/[^a-zA-Z0-9_-]/g, '_');
    doc.save(`Orcamento_Mudanca_${fileCode}_${fileClient}.pdf`);
  }
  return doc;
}

export function generateFreightPdf(freight: Freight, expenses: FreightExpense[], tenant: Tenant) {
  const doc = new jsPDF();
  addPdfHeader(doc, tenant, 'DEMONSTRATIVO DE FRETE', freight.code);

  autoTable(doc, {
    startY: 44,
    theme: 'grid',
    headStyles: { fillColor: [15, 18, 20], textColor: [255, 255, 255] },
    styles: { fontSize: 9, cellPadding: 3 },
    body: [
      ['Cliente', freight.clientName, 'Status Operacional', FREIGHT_STATUS_LABELS[freight.status]],
      ['Veículo / Placa', freight.vehiclePlate || '-', 'Motorista', freight.driverName || '-'],
      ['Origem', freight.origin, 'Destino', freight.destination],
      ['Saída', formatDateBR(freight.departureDate), 'Entrega', formatDateBR(freight.deliveryDate)],
      ['Forma de Pagamento', PAYMENT_METHOD_LABELS[freight.paymentMethod], 'Situação Financeira', FREIGHT_PAYMENT_STATUS_LABELS[freight.paymentStatus]],
    ],
  });

  const y1 = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 100;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Resumo Financeiro do Frete', 14, y1 + 10);

  autoTable(doc, {
    startY: y1 + 14,
    theme: 'striped',
    headStyles: { fillColor: [22, 163, 74], textColor: [255, 255, 255] },
    styles: { fontSize: 9, cellPadding: 3 },
    head: [['Valor Bruto do Frete', 'Despesas Vinculadas', 'Lucro Líquido Calculado']],
    body: [[
      formatBRL(freight.freightValue),
      formatBRL(freight.totalExpenses),
      formatBRL(freight.netProfit),
    ]],
  });

  const y2 = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 145;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Despesas Individuais do Frete', 14, y2 + 10);

  if (expenses.length > 0) {
    autoTable(doc, {
      startY: y2 + 14,
      theme: 'grid',
      headStyles: { fillColor: [15, 18, 20], textColor: [255, 255, 255] },
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      head: [['Data', 'Categoria', 'Descrição', 'Pagamento', 'Valor']],
      body: expenses.map((e) => [
        formatDateBR(e.date),
        FREIGHT_EXPENSE_CATEGORY_LABELS[e.category],
        e.description,
        PAYMENT_METHOD_LABELS[e.paymentMethod],
        formatBRL(e.amount),
      ]),
    });
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('Nenhuma despesa individual registrada para este frete.', 14, y2 + 18);
  }

  doc.save(`Frete_${freight.code}.pdf`);
}

export function buildQuoteWhatsAppUrl(quote: Quote, tenant: Tenant): string {
  const digits = (quote.clientPhone || '').replace(/\D/g, '');
  const phonePrefix = digits.length >= 10 ? (digits.startsWith('55') ? digits : `55${digits}`) : '';
  const text = [
    `*${tenant.companyName.toUpperCase()}*`,
    `Orçamento: *${quote.code}*`,
    `Cliente: ${quote.clientName}`,
    `Rota: ${quote.origin} -> ${quote.destination}`,
    quote.cargoDescription ? `Carga: ${quote.cargoDescription}` : null,
    quote.weightKg ? `Peso: ${quote.weightKg} kg` : null,
    `Valor do Frete: *${formatBRL(quote.freightPrice)}*`,
    `Pagamento: ${PAYMENT_METHOD_LABELS[quote.paymentMethod]}`,
    `Validade: ${formatDateBR(quote.validUntil)}`,
    quote.notes ? `Obs: ${quote.notes}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const encoded = encodeURIComponent(text);
  return phonePrefix ? `https://wa.me/${phonePrefix}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildMovingBudgetWhatsAppUrl(budget: MovingBudget, tenant: Tenant): string {
  const digits = (budget.clientPhone || '').replace(/\D/g, '');
  const phonePrefix = digits.length >= 10 ? (digits.startsWith('55') ? digits : `55${digits}`) : '';

  const services = [
    budget.needsDisassembly ? 'Desmontagem' : null,
    budget.needsAssembly ? 'Montagem' : null,
    budget.needsPacking ? 'Embalagem' : null,
    budget.helpersCount > 0 ? `${budget.helpersCount} ajudante(s)` : null,
  ].filter(Boolean);

  const originDesc = [
    budget.originAddress,
    [budget.originCity, budget.originState].filter(Boolean).join('/'),
  ]
    .filter(Boolean)
    .join(' - ');

  const destDesc = [
    budget.destinationAddress,
    [budget.destinationCity, budget.destinationState].filter(Boolean).join('/'),
  ]
    .filter(Boolean)
    .join(' - ');

  const text = [
    `*${(tenant.companyName || 'LIMA TRANSPORTES').toUpperCase()}*`,
    `Orçamento de Mudança: *${budget.code}*`,
    `Cliente: ${budget.clientName}`,
    `Data prevista: ${formatDateBR(budget.movingDate)}`,
    `Validade: ${formatDateBR(budget.validUntil)}`,
    `Origem: ${originDesc || '-'} (${MOVING_PROPERTY_TYPE_LABELS[budget.originPropertyType] || 'Casa'}, Elevador: ${budget.originHasElevator ? 'Sim' : 'Não'})`,
    `Destino: ${destDesc || '-'} (${MOVING_PROPERTY_TYPE_LABELS[budget.destinationPropertyType] || 'Casa'}, Elevador: ${budget.destinationHasElevator ? 'Sim' : 'Não'})`,
    `Detalhes: ${budget.roomsCount} quarto(s), ${budget.boxesCount} caixa(s)`,
    services.length > 0 ? `Serviços: ${services.join(', ')}` : null,
    `Pagamento: ${PAYMENT_METHOD_LABELS[budget.paymentMethod] || 'Pix'}`,
    `Valor Total: *${formatBRL(budget.totalValue)}*`,
    `Status: ${MOVING_BUDGET_STATUS_LABELS[budget.status] || budget.status}`,
    budget.notes ? `Obs: ${budget.notes}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const encoded = encodeURIComponent(text);
  return phonePrefix ? `https://wa.me/${phonePrefix}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildFreightWhatsAppUrl(freight: Freight, tenant: Tenant, phone?: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  const phonePrefix = digits.length >= 10 ? (digits.startsWith('55') ? digits : `55${digits}`) : '';
  const text = [
    `*${tenant.companyName.toUpperCase()}*`,
    `Resumo do Frete: *${freight.code}*`,
    `Cliente: ${freight.clientName}`,
    `Rota: ${freight.origin} -> ${freight.destination}`,
    freight.vehiclePlate ? `Veículo: ${freight.vehiclePlate}${freight.driverName ? ' (' + freight.driverName + ')' : ''}` : null,
    `Saída: ${formatDateBR(freight.departureDate)}`,
    `Status: ${FREIGHT_STATUS_LABELS[freight.status]}`,
    `Valor: *${formatBRL(freight.freightValue)}* (${PAYMENT_METHOD_LABELS[freight.paymentMethod]})`,
  ]
    .filter(Boolean)
    .join('\n');

  const encoded = encodeURIComponent(text);
  return phonePrefix ? `https://wa.me/${phonePrefix}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
