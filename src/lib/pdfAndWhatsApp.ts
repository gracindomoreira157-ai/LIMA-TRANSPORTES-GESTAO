import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  FREIGHT_EXPENSE_CATEGORY_LABELS,
  FREIGHT_PAYMENT_STATUS_LABELS,
  FREIGHT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  QUOTE_STATUS_LABELS,
  formatBRL,
  formatDateBR,
  type Freight,
  type FreightExpense,
  type Quote,
  type Tenant,
} from '../types/domain';

function addPdfHeader(doc: jsPDF, tenant: Tenant, docTitle: string, code: string) {
  // Black corporate header bar
  doc.setFillColor(10, 12, 13);
  doc.rect(0, 0, 210, 34, 'F');

  // Green accent rule under header
  doc.setFillColor(22, 163, 74);
  doc.rect(0, 34, 210, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(tenant.companyName.toUpperCase(), 14, 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const companyMeta = [
    tenant.cnpj ? `CNPJ: ${tenant.cnpj}` : null,
    tenant.phone ? `Tel: ${tenant.phone}` : null,
    tenant.city ? `${tenant.city}${tenant.state ? '/' + tenant.state : ''}` : null,
  ]
    .filter(Boolean)
    .join('  ·  ');
  doc.setTextColor(200, 210, 205);
  doc.text(companyMeta || 'LIMA TRANSPORTES GESTÃO', 14, 22);

  doc.setTextColor(34, 197, 94);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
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
