import { jsPDF } from 'jspdf';
import autoTableImport from 'jspdf-autotable';
import {
  FREIGHT_EXPENSE_CATEGORY_LABELS,
  FREIGHT_PAYMENT_STATUS_LABELS,
  FREIGHT_STATUS_LABELS,
  MOVING_PROPERTY_TYPE_LABELS,
  MOVING_QUOTE_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  QUOTE_STATUS_LABELS,
  formatBRL,
  formatDateBR,
  type Freight,
  type FreightExpense,
  type MovingQuote,
  type Quote,
  type Tenant,
} from '../types/domain';
import {
  calculateMovingQuoteSubtotal,
  createEmptyMovingAddress,
  createEmptyMovingDetails,
  createEmptyMovingPricing,
} from './movingQuotes';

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

function addPdfHeader(doc: jsPDF, tenant: Tenant, docTitle: string, code: string) {
  // Black corporate header bar
  doc.setFillColor(10, 12, 13);
  doc.rect(0, 0, 210, 34, 'F');

  // Green accent rule under header
  doc.setFillColor(22, 163, 74);
  doc.rect(0, 34, 210, 2, 'F');

  drawLimaTransportesLogo(doc, 14, 11);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text((tenant.companyName || 'LIMA TRANSPORTES').toUpperCase(), 30, 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const companyMeta = [
    'LIMA TRANSPORTES GESTÃO',
    tenant.cnpj ? `CNPJ: ${tenant.cnpj}` : null,
    tenant.phone ? `Tel: ${tenant.phone}` : null,
    tenant.city ? `${tenant.city}${tenant.state ? '/' + tenant.state : ''}` : null,
  ]
    .filter(Boolean)
    .join('  ·  ');
  doc.setTextColor(200, 210, 205);
  doc.text(companyMeta, 30, 21.5);

  doc.setTextColor(34, 197, 94);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(docTitle, 196, 15, { align: 'right' });

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10);
  doc.text(code, 196, 22, { align: 'right' });
}

export function generateQuotePdf(quote: Quote, tenant: Tenant) {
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
    `Documento emitido via LIMA TRANSPORTES GESTÃO em ${new Date().toLocaleDateString('pt-BR')}`,
    14,
    285
  );

  doc.save(`Orcamento_${quote.code}_${quote.clientName.replace(/\s+/g, '_')}.pdf`);
}

export function generateMovingQuotePdf(
  quote: MovingQuote,
  tenant: Tenant,
  options: { save?: boolean } = { save: true }
): jsPDF {
  const doc = new jsPDF();
  const safeCode = quote.code || 'MUD-001';
  const safeClientName = quote.clientName || 'Cliente';
  const origin = { ...createEmptyMovingAddress(), ...(quote.originAddress || {}) };
  const destination = { ...createEmptyMovingAddress(), ...(quote.destinationAddress || {}) };
  const d = { ...createEmptyMovingDetails(), ...(quote.details || {}) };
  const p = { ...createEmptyMovingPricing(), ...(quote.pricing || {}) };

  addPdfHeader(doc, tenant, 'ORÇAMENTO DE MUDANÇA', safeCode);

  const getLastY = (fallback: number) =>
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || fallback;

  // 1. Dados do Cliente
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('1. Dados do Cliente e Previsão', 14, 44);

  autoTable(doc, {
    startY: 47,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    body: [
      ['Cliente', safeClientName, 'Telefone / WhatsApp', quote.clientPhone || '-'],
      ['CPF', quote.clientCpf || 'Não informado', 'Data Prevista', formatDateBR(quote.movingDate)],
      [
        'Status do Orçamento',
        MOVING_QUOTE_STATUS_LABELS[quote.status] || quote.status || 'Em elaboração',
        'Código',
        safeCode,
      ],
    ],
  });

  // 2. Endereços de Origem e Destino
  const y1 = getLastY(80);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Endereços de Origem e Destino', 14, y1 + 8);

  const formatAddrCell = (addr: MovingQuote['originAddress']) => {
    const line1 = `${addr.street || '-'}, ${addr.number || 'S/N'}${addr.complement ? ' - ' + addr.complement : ''}`;
    const line2 = `${addr.neighborhood || '-'} · ${addr.city || '-'}/${addr.state || '-'} · CEP ${addr.cep || '-'}`;
    const propLabel = MOVING_PROPERTY_TYPE_LABELS[addr.propertyType] || 'Casa';
    const line3 = `Imóvel: ${propLabel} · Andar: ${addr.floor || 'Térreo'} · Elevador: ${addr.hasElevator ? 'Sim' : 'Não'}`;
    return `${line1}\n${line2}\n${line3}`;
  };

  autoTable(doc, {
    startY: y1 + 11,
    theme: 'grid',
    headStyles: { fillColor: [15, 18, 20], textColor: [255, 255, 255] },
    styles: { fontSize: 8.5, cellPadding: 3 },
    head: [['Endereço de Origem', 'Endereço de Destino']],
    body: [[formatAddrCell(origin), formatAddrCell(destination)]],
  });

  // 3. Detalhes da Mudança
  const y2 = getLastY(125);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('3. Inventário e Serviços Contratados', 14, y2 + 8);

  autoTable(doc, {
    startY: y2 + 11,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2.2 },
    body: [
      ['Quartos', String(d.roomsCount), 'Caixas', String(d.boxesCount), 'Ajudantes', String(d.helpersCount)],
      ['Sofás', String(d.sofasCount), 'Camas', String(d.bedsCount), 'Guarda-roupas', String(d.wardrobesCount)],
      ['Geladeiras', String(d.fridgesCount), 'Máq. de lavar', String(d.washingMachinesCount), 'Mesas e cadeiras', String(d.tablesChairsCount)],
      [
        'Desmontagem',
        d.needsDisassembly ? 'Sim' : 'Não',
        'Montagem',
        d.needsAssembly ? 'Sim' : 'Não',
        'Embalagem',
        d.needsPacking ? 'Sim' : 'Não',
      ],
    ],
  });

  let y3 = getLastY(170);
  if (d.otherFurniture) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Outros móveis:', 14, y3 + 6);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const otherLines = doc.splitTextToSize(d.otherFurniture, 155);
    doc.text(otherLines, 42, y3 + 6);
    y3 += 5 + otherLines.length * 4;
  }

  // 4. Precificação
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('4. Composição de Preços', 14, y3 + 8);

  const subtotal = calculateMovingQuoteSubtotal(p);
  autoTable(doc, {
    startY: y3 + 11,
    theme: 'striped',
    headStyles: { fillColor: [15, 18, 20], textColor: [255, 255, 255] },
    styles: { fontSize: 8.5, cellPadding: 2.3 },
    head: [['Item de Custo', 'Valor', 'Item de Custo', 'Valor']],
    body: [
      ['Transporte', formatBRL(p.transport), 'Taxa de escadas', formatBRL(p.stairsFee)],
      ['Ajudantes', formatBRL(p.helpers), 'Pedágios', formatBRL(p.tolls)],
      ['Embalagem', formatBRL(p.packing), 'Outros custos', formatBRL(p.otherCosts)],
      ['Montagem e desmontagem', formatBRL(p.assemblyDisassembly), 'Desconto', `- ${formatBRL(p.discount)}`],
    ],
  });

  const y4 = getLastY(235);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(22, 163, 74);
  doc.rect(14, y4 + 5, 182, 20, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Subtotal: ${formatBRL(subtotal)}  ·  Desconto: ${formatBRL(p.discount)}`, 18, y4 + 12);
  doc.setFontSize(10);
  doc.text('VALOR TOTAL DO ORÇAMENTO DE MUDANÇA', 18, y4 + 20);

  doc.setFontSize(15);
  doc.setTextColor(22, 163, 74);
  doc.text(formatBRL(p.totalValue), 192, y4 + 19, { align: 'right' });

  if (d.additionalNotes) {
    const notesY = y4 + 31;
    if (notesY < 270) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text('Observações adicionais:', 14, notesY);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      const splitNotes = doc.splitTextToSize(d.additionalNotes, 180);
      doc.text(splitNotes, 14, notesY + 5);
    }
  }

  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `LIMA TRANSPORTES GESTÃO · Emitido em ${new Date().toLocaleDateString('pt-BR')}`,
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

export function buildMovingQuoteWhatsAppUrl(quote: MovingQuote, tenant: Tenant): string {
  const digits = (quote.clientPhone || '').replace(/\D/g, '');
  const phonePrefix = digits.length >= 10 ? (digits.startsWith('55') ? digits : `55${digits}`) : '';
  const o = { ...createEmptyMovingAddress(), ...(quote.originAddress || {}) };
  const dest = { ...createEmptyMovingAddress(), ...(quote.destinationAddress || {}) };
  const d = { ...createEmptyMovingDetails(), ...(quote.details || {}) };
  const p = { ...createEmptyMovingPricing(), ...(quote.pricing || {}) };

  const services = [
    d.needsDisassembly ? 'Desmontagem' : null,
    d.needsAssembly ? 'Montagem' : null,
    d.needsPacking ? 'Embalagem' : null,
    d.helpersCount > 0 ? `${d.helpersCount} ajudante(s)` : null,
  ].filter(Boolean);

  const text = [
    `*${(tenant.companyName || 'LIMA TRANSPORTES').toUpperCase()}*`,
    `Orçamento de Mudança: *${quote.code}*`,
    `Cliente: ${quote.clientName}`,
    `Data prevista: ${formatDateBR(quote.movingDate)}`,
    `Origem: ${o.street || ''}, ${o.number || 'S/N'} - ${o.city || ''}/${o.state || ''} (${MOVING_PROPERTY_TYPE_LABELS[o.propertyType] || 'Casa'}, Elevador: ${o.hasElevator ? 'Sim' : 'Não'})`,
    `Destino: ${dest.street || ''}, ${dest.number || 'S/N'} - ${dest.city || ''}/${dest.state || ''} (${MOVING_PROPERTY_TYPE_LABELS[dest.propertyType] || 'Casa'}, Elevador: ${dest.hasElevator ? 'Sim' : 'Não'})`,
    `Detalhes: ${d.roomsCount} quarto(s), ${d.boxesCount} caixa(s)`,
    services.length > 0 ? `Serviços: ${services.join(', ')}` : null,
    `Valor Total: *${formatBRL(p.totalValue)}*`,
    `Status: ${MOVING_QUOTE_STATUS_LABELS[quote.status] || quote.status}`,
    d.additionalNotes ? `Obs: ${d.additionalNotes}` : null,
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
