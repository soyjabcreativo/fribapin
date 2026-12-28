import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ClientRecord, ExpenseEntry, IncomeEntry, PaymentRecord } from '../types';
import {
  CLIENT_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  INCOME_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  formatBs,
  formatDateShort,
  formatUsd,
  todayIso,
} from './format';

const BRAND_RGB: [number, number, number] = [11, 79, 156];
const INK_RGB: [number, number, number] = [15, 23, 42];
const MUTED_RGB: [number, number, number] = [100, 116, 139];

export function exportFinanceToPdf(
  incomes: IncomeEntry[],
  expenses: ExpenseEntry[],
  periodLabel: string,
  bcvRate: number
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const totalInUsd = incomes.reduce((s, i) => s + i.amountUsd, 0);
  const totalOutUsd = expenses.reduce((s, e) => s + e.amountUsd, 0);
  const netUsd = totalInUsd - totalOutUsd;
  const margin = totalInUsd > 0 ? ((netUsd / totalInUsd) * 100).toFixed(1) : '0.0';

  // Brand Header
  doc.setFillColor(...BRAND_RGB);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('FIBRAPIN', 14, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Reporte Financiero de Ingresos y Egresos', 14, 20);
  doc.text(`Período: ${periodLabel}  ·  Tasa BCV: ${formatBs(bcvRate)}`, 196, 20, { align: 'right' });

  // KPI strip
  doc.setTextColor(...INK_RGB);
  const cards = [
    { label: 'Total Ingresos', value: formatUsd(totalInUsd), sub: formatBs(totalInUsd * bcvRate) },
    { label: 'Total Egresos', value: formatUsd(totalOutUsd), sub: formatBs(totalOutUsd * bcvRate) },
    { label: 'Utilidad Neta', value: formatUsd(netUsd), sub: `Margen ${margin}%` },
  ];
  cards.forEach((c, i) => {
    const x = 14 + i * 62;
    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, 36, 58, 21, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED_RGB);
    doc.text(c.label, x + 4, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...INK_RGB);
    doc.text(c.value, x + 4, 49);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED_RGB);
    doc.text(c.sub, x + 4, 54);
  });

  // Incomes Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...INK_RGB);
  doc.text('Detalle de Ingresos', 14, 67);

  autoTable(doc, {
    startY: 70,
    head: [['Fecha', 'Descripción', 'Categoría', 'Método', 'Monto USD', 'Monto Bs.']],
    body:
      incomes.length > 0
        ? incomes.map((i) => [
            formatDateShort(i.date),
            i.description,
            INCOME_CATEGORY_LABELS[i.category],
            i.method,
            formatUsd(i.amountUsd),
            formatBs(i.amountBs),
          ])
        : [['—', 'Sin ingresos registrados en el período', '—', '—', '$0.00', 'Bs. 0,00']],
    theme: 'striped',
    headStyles: { fillColor: BRAND_RGB, textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: INK_RGB },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
    },
    margin: { left: 14, right: 14 },
  });

  const afterIncomeY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...INK_RGB);
  doc.text('Detalle de Egresos', 14, afterIncomeY + 10);

  autoTable(doc, {
    startY: afterIncomeY + 13,
    head: [['Fecha', 'Descripción', 'Categoría', 'Proveedor', 'Monto USD', 'Monto Bs.']],
    body:
      expenses.length > 0
        ? expenses.map((e) => [
            formatDateShort(e.date),
            e.description,
            EXPENSE_CATEGORY_LABELS[e.category],
            e.vendor || '—',
            formatUsd(e.amountUsd),
            formatBs(e.amountBs),
          ])
        : [['—', 'Sin egresos registrados en el período', '—', '—', '$0.00', 'Bs. 0,00']],
    theme: 'striped',
    headStyles: { fillColor: [51, 65, 85], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: INK_RGB },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
    },
    margin: { left: 14, right: 14 },
  });

  // Footer page numbers
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED_RGB);
    doc.text(
      `Generado por Fibrapin el ${formatDateShort(todayIso())}  ·  Página ${p} de ${pageCount}`,
      14,
      289
    );
  }

  doc.save(`fibrapin_reporte_financiero_${todayIso()}.pdf`);
}

export function exportClientsToPdf(clients: ClientRecord[]): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFillColor(...BRAND_RGB);
  doc.rect(0, 0, 297, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('FIBRAPIN — Padrón de Clientes', 14, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Total: ${clients.length} suscriptores  ·  Fecha: ${formatDateShort(todayIso())}`, 283, 14, {
    align: 'right',
  });

  autoTable(doc, {
    startY: 28,
    head: [
      ['Nombre y Apellido', 'Cédula', 'Teléfono', 'Municipio / Parroquia / Sector', 'Dirección', 'Plan', 'Tarifa', 'Corte', 'Estado'],
    ],
    body: clients.map((c) => [
      `${c.firstName} ${c.lastName}`,
      c.cedula,
      c.phone,
      [c.municipality, c.parish, c.sector || c.zone].filter(Boolean).join(' · ') || 'Delta Amacuro',
      c.address,
      c.planName,
      formatUsd(c.monthlyFeeUsd),
      formatDateShort(c.cutoffDate),
      CLIENT_STATUS_LABELS[c.status],
    ]),
    theme: 'striped',
    headStyles: { fillColor: BRAND_RGB, textColor: 255, fontSize: 7.2 },
    bodyStyles: { fontSize: 6.8, textColor: INK_RGB },
    margin: { left: 10, right: 10 },
  });

  doc.save(`fibrapin_clientes_${todayIso()}.pdf`);
}

export function exportPaymentReceiptPdf(payment: PaymentRecord, companyName = 'Fibrapin'): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });

  doc.setFillColor(...BRAND_RGB);
  doc.rect(0, 0, 148, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(companyName.toUpperCase(), 12, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('Comprobante Digital de Pago', 12, 18);
  doc.text(`Ref: ${payment.reference}`, 136, 15, { align: 'right' });

  doc.setTextColor(...INK_RGB);
  doc.setFontSize(9.5);
  const rows = [
    ['Cliente', payment.clientName],
    ['Cédula', payment.cedula],
    ['Fecha de Pago', formatDateShort(payment.paymentDate)],
    ['Mes Cubierto', payment.monthCovered],
    ['Método', PAYMENT_METHOD_LABELS[payment.method]],
    ['Banco Origen', payment.originBank || '—'],
    ['Monto en USD', formatUsd(payment.amountUsd)],
    ['Monto en Bolívares', formatBs(payment.amountBs)],
    ['Tasa BCV Aplicada', formatBs(payment.bcvRate)],
    ['Estado', PAYMENT_STATUS_LABELS[payment.status]],
    ['ID Conciliación BDV', payment.bdvConciliationId || 'Manual'],
    ['Canal Verificación', payment.bdvMode === 'demo' ? 'Simulador API BDV (Demo)' : 'API Producción BDV'],
  ];

  autoTable(doc, {
    startY: 32,
    body: rows,
    theme: 'plain',
    styles: { fontSize: 8.5, cellPadding: 3, textColor: INK_RGB },
    columnStyles: {
      0: { fontStyle: 'bold', textColor: MUTED_RGB, cellWidth: 52 },
      1: { cellWidth: 72 },
    },
    didParseCell(data) {
      if (data.row.index > 0) {
        data.cell.styles.lineWidth = { top: 0.1 };
        data.cell.styles.lineColor = [226, 232, 240];
      }
    },
    margin: { left: 12, right: 12 },
  });

  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED_RGB);
  doc.text(
    'Documento informativo generado electrónicamente. Gracias por preferir Fibrapin.',
    12,
    196
  );
  doc.save(`recibo_fibrapin_${payment.reference}.pdf`);
}
