import * as XLSX from 'xlsx';
import type {
  ClientRecord,
  ExpenseEntry,
  IncomeEntry,
  InternetPlan,
  PaymentRecord,
} from '../types';
import {
  CLIENT_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  INCOME_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  addOneMonth,
  computeClientStatus,
  formatDateShort,
  normalizeDateIso,
  sanitizeStr,
  todayIso,
} from './format';

export interface ParsedClientImportRow {
  rowIndex: number;
  firstName: string;
  lastName: string;
  cedula: string;
  address: string;
  zone: string;
  phone: string;
  email: string;
  planName: string;
  planSpeedMbps: number;
  monthlyFeeUsd: number;
  installationDate: string;
  cutoffDate: string;
  status: 'activo' | 'por_vencer' | 'suspendido';
}

export interface ClientImportResult {
  valid: ParsedClientImportRow[];
  errors: { rowIndex: number; reason: string; rawName: string }[];
  duplicates: { rowIndex: number; cedula: string; fullName: string }[];
}

function normalizeHeader(h: string): string {
  return String(h || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const HEADER_ALIASES: Record<string, string[]> = {
  firstName: ['nombre', 'nombres', 'firstname', 'primer_nombre'],
  lastName: ['apellido', 'apellidos', 'lastname', 'primer_apellido'],
  fullName: ['cliente', 'nombrecompleto', 'fullname', 'nombreyapellido'],
  cedula: ['cedula', 'ci', 'dni', 'rif', 'documento', 'identificacion', 'cedularif'],
  address: ['direccion', 'address', 'ubicacion', 'domicilio', 'calle'],
  zone: ['zona', 'sector', 'urbanizacion', 'barrio', 'nodo', 'parroquia'],
  phone: ['telefono', 'celular', 'tlf', 'tel', 'whatsapp', 'phone', 'movil'],
  email: ['correo', 'email', 'correoelectronico', 'mail'],
  planName: ['plan', 'planadquirido', 'planes', 'servicio', 'velocidad', 'paquete'],
  monthlyFeeUsd: ['mensualidad', 'mensualidadusd', 'precio', 'tarifa', 'monto', 'preciousd', 'cuota'],
  installationDate: ['fechadeinstalacion', 'fechainstalacion', 'instalacion', 'fechaalta', 'fechainicio'],
  cutoffDate: ['fechadecorte', 'fechacorte', 'corte', 'vencimiento', 'fechavencimiento'],
};

function findColumnKey(row: Record<string, unknown>, field: keyof typeof HEADER_ALIASES): unknown {
  const aliases = HEADER_ALIASES[field];
  for (const [k, v] of Object.entries(row)) {
    const nk = normalizeHeader(k);
    if (aliases.includes(nk)) {
      return v;
    }
  }
  return undefined;
}

export async function parseClientsExcelFile(
  file: File,
  plans: InternetPlan[],
  existingCedulas: Set<string>
): Promise<ClientImportResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return { valid: [], errors: [{ rowIndex: 1, reason: 'El archivo no contiene hojas.', rawName: '—' }], duplicates: [] };
  }
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  const valid: ParsedClientImportRow[] = [];
  const errors: ClientImportResult['errors'] = [];
  const duplicates: ClientImportResult['duplicates'] = [];
  const seenInFile = new Set<string>();

  const defaultPlan = plans[0] || { name: 'Fibra Hogar 200 Mbps', speedMbps: 200, monthlyFeeUsd: 25 };

  rows.forEach((raw, idx) => {
    const rowIndex = idx + 2; // Excel row number (1 = headers)
    let firstName = sanitizeStr(findColumnKey(raw, 'firstName'), 80);
    let lastName = sanitizeStr(findColumnKey(raw, 'lastName'), 80);
    const fullName = sanitizeStr(findColumnKey(raw, 'fullName'), 160);

    if ((!firstName || !lastName) && fullName) {
      const parts = fullName.split(/\s+/);
      firstName = firstName || sanitizeStr(parts[0], 80);
      lastName = lastName || sanitizeStr(parts.slice(1).join(' ') || 'Cliente', 80);
    }

    const rawCedula = sanitizeStr(findColumnKey(raw, 'cedula'), 24).toUpperCase().replace(/\s+/g, '');
    const cedula = rawCedula.match(/^\d+$/) ? `V-${rawCedula}` : rawCedula;
    const address = sanitizeStr(findColumnKey(raw, 'address'), 240);
    const zone = sanitizeStr(findColumnKey(raw, 'zone'), 100);
    const phone = sanitizeStr(findColumnKey(raw, 'phone'), 32);
    const email = sanitizeStr(findColumnKey(raw, 'email'), 140);
    const rawPlan = sanitizeStr(findColumnKey(raw, 'planName'), 80);
    const rawFee = Number(String(findColumnKey(raw, 'monthlyFeeUsd') ?? '').replace(/[^0-9.,]/g, '').replace(',', '.'));

    if (!firstName || !lastName) {
      errors.push({ rowIndex, reason: 'Falta nombre o apellido.', rawName: fullName || firstName || 'Sin nombre' });
      return;
    }
    if (cedula.length < 4) {
      errors.push({ rowIndex, reason: 'Cédula inválida o vacía.', rawName: `${firstName} ${lastName}` });
      return;
    }
    if (address.length < 2) {
      errors.push({ rowIndex, reason: 'Dirección vacía.', rawName: `${firstName} ${lastName}` });
      return;
    }
    if (phone.length < 5) {
      errors.push({ rowIndex, reason: 'Teléfono inválido o vacío.', rawName: `${firstName} ${lastName}` });
      return;
    }

    const cedulaKey = cedula.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (existingCedulas.has(cedulaKey) || seenInFile.has(cedulaKey)) {
      duplicates.push({ rowIndex, cedula, fullName: `${firstName} ${lastName}` });
      return;
    }
    seenInFile.add(cedulaKey);

    // Match plan by name or speed
    const matchedPlan =
      plans.find(
        (p) =>
          p.name.toLowerCase() === rawPlan.toLowerCase() ||
          (rawPlan && p.name.toLowerCase().includes(rawPlan.toLowerCase())) ||
          (rawPlan && `${p.speedMbps}`.includes(rawPlan.replace(/\D/g, '')) && rawPlan.replace(/\D/g, '').length >= 2)
      ) || defaultPlan;

    const planName = rawPlan || matchedPlan.name;
    const planSpeedMbps = matchedPlan.speedMbps;
    const monthlyFeeUsd = Number.isFinite(rawFee) && rawFee > 0 ? rawFee : matchedPlan.monthlyFeeUsd;

    const installationDate = normalizeDateIso(findColumnKey(raw, 'installationDate'), todayIso());
    const cutoffDate = normalizeDateIso(findColumnKey(raw, 'cutoffDate'), addOneMonth(installationDate));

    valid.push({
      rowIndex,
      firstName,
      lastName,
      cedula,
      address,
      zone,
      phone,
      email,
      planName,
      planSpeedMbps,
      monthlyFeeUsd,
      installationDate,
      cutoffDate,
      status: computeClientStatus(cutoffDate),
    });
  });

  return { valid, errors, duplicates };
}

export function downloadClientsTemplateExcel(): void {
  const sampleRows = [
    {
      NOMBRE: 'Carlos',
      APELLIDO: 'Mendoza',
      CEDULA: 'V-19452810',
      DIRECCION: 'Av. Bolívar, Edif. Torre Sol, Apto 4-B',
      ZONA: 'Centro',
      TELEFONO: '0414-5551234',
      EMAIL: 'carlos.mendoza@correo.com',
      PLAN: 'Fibra Hogar 200 Mbps',
      MENSUALIDAD_USD: 25,
      FECHA_INSTALACION: '2026-10-15',
      FECHA_CORTE: '2027-01-15',
    },
    {
      NOMBRE: 'María',
      APELLIDO: 'Rodríguez',
      CEDULA: 'V-22819044',
      DIRECCION: 'Urb. Los Pinos, Calle 3, Casa 14',
      ZONA: 'Los Pinos',
      TELEFONO: '0424-7789021',
      EMAIL: '',
      PLAN: 'Fibra Familia 300 Mbps',
      MENSUALIDAD_USD: 35,
      FECHA_INSTALACION: '2026-11-02',
      FECHA_CORTE: '2027-01-02',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  ws['!cols'] = [
    { wch: 16 },
    { wch: 16 },
    { wch: 15 },
    { wch: 36 },
    { wch: 16 },
    { wch: 16 },
    { wch: 24 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 15 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Clientes');
  XLSX.writeFile(wb, 'plantilla_clientes_fibrapin.xlsx');
}

export function exportClientsToExcel(clients: ClientRecord[], format: 'xlsx' | 'xls' = 'xlsx'): void {
  const rows = clients.map((c) => ({
    Nombre: c.firstName,
    Apellido: c.lastName,
    Cédula: c.cedula,
    Dirección: c.address,
    Zona: c.zone || '',
    Teléfono: c.phone,
    Correo: c.email || '',
    'Plan Adquirido': c.planName,
    'Mensualidad (USD)': c.monthlyFeeUsd,
    'Fecha Instalación': formatDateShort(c.installationDate),
    'Fecha de Corte': formatDateShort(c.cutoffDate),
    Estado: CLIENT_STATUS_LABELS[c.status],
    'Último Pago': formatDateShort(c.lastPaymentDate),
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Clientes Fibrapin');
  XLSX.writeFile(wb, `fibrapin_clientes_${todayIso()}.${format}`, {
    bookType: format === 'xls' ? 'biff8' : 'xlsx',
  });
}

export function exportPaymentsToExcel(payments: PaymentRecord[], format: 'xlsx' | 'xls' = 'xlsx'): void {
  const rows = payments.map((p) => ({
    Fecha: formatDateShort(p.paymentDate),
    Cliente: p.clientName,
    Cédula: p.cedula,
    Referencia: p.reference,
    Banco: p.originBank || '',
    Método: PAYMENT_METHOD_LABELS[p.method],
    'Monto (USD)': p.amountUsd,
    'Monto (Bs.)': p.amountBs,
    'Tasa BCV': p.bcvRate,
    'Mes Cubierto': p.monthCovered,
    Estado: PAYMENT_STATUS_LABELS[p.status],
    'ID Conciliación BDV': p.bdvConciliationId || '',
    Modo: p.bdvMode === 'demo' ? 'Demo BDV' : 'Producción',
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Pagos y BDV');
  XLSX.writeFile(wb, `fibrapin_pagos_${todayIso()}.${format}`, {
    bookType: format === 'xls' ? 'biff8' : 'xlsx',
  });
}

export function exportFinanceToExcel(
  incomes: IncomeEntry[],
  expenses: ExpenseEntry[],
  periodLabel: string,
  bcvRate: number,
  format: 'xlsx' | 'xls' = 'xls'
): void {
  const totalInUsd = incomes.reduce((s, i) => s + i.amountUsd, 0);
  const totalOutUsd = expenses.reduce((s, e) => s + e.amountUsd, 0);
  const netUsd = totalInUsd - totalOutUsd;

  const summaryRows = [
    { Concepto: 'Empresa', Valor: 'Fibrapin Telecom' },
    { Concepto: 'Período', Valor: periodLabel },
    { Concepto: 'Tasa BCV Referencia', Valor: bcvRate },
    { Concepto: 'Total Ingresos (USD)', Valor: Number(totalInUsd.toFixed(2)) },
    { Concepto: 'Total Egresos (USD)', Valor: Number(totalOutUsd.toFixed(2)) },
    { Concepto: 'Utilidad Neta (USD)', Valor: Number(netUsd.toFixed(2)) },
    {
      Concepto: 'Margen Operativo (%)',
      Valor: totalInUsd > 0 ? Number(((netUsd / totalInUsd) * 100).toFixed(1)) : 0,
    },
    { Concepto: 'Total Ingresos (Bs.)', Valor: Number((totalInUsd * bcvRate).toFixed(2)) },
    { Concepto: 'Total Egresos (Bs.)', Valor: Number((totalOutUsd * bcvRate).toFixed(2)) },
    { Concepto: 'Utilidad Neta (Bs.)', Valor: Number((netUsd * bcvRate).toFixed(2)) },
  ];

  const incomeRows = incomes.map((i) => ({
    Fecha: formatDateShort(i.date),
    Descripción: i.description,
    Categoría: INCOME_CATEGORY_LABELS[i.category],
    Cliente: i.clientName || '',
    Método: i.method,
    'Monto (USD)': i.amountUsd,
    'Monto (Bs.)': i.amountBs,
    'Tasa BCV': i.bcvRate,
  }));

  const expenseRows = expenses.map((e) => ({
    Fecha: formatDateShort(e.date),
    Descripción: e.description,
    Categoría: EXPENSE_CATEGORY_LABELS[e.category],
    Proveedor: e.vendor || '',
    Método: e.paymentMethod,
    Comprobante: e.receiptRef || '',
    'Monto (USD)': e.amountUsd,
    'Monto (Bs.)': e.amountBs,
    'Tasa BCV': e.bcvRate,
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Resumen');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(incomeRows), 'Ingresos');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expenseRows), 'Egresos');

  XLSX.writeFile(wb, `fibrapin_finanzas_${todayIso()}.${format}`, {
    bookType: format === 'xls' ? 'biff8' : 'xlsx',
  });
}
