import * as XLSX from 'xlsx';
import type {
  ClientRecord,
  ExpenseEntry,
  IncomeEntry,
  InternetPlan,
  PaymentMethod,
  PaymentRecord,
} from '../types';
import {
  CLIENT_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  INCOME_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  addOneMonth,
  buildCutoffFromYearMonth,
  computeClientStatus,
  currentMonthLabel,
  formatDateShort,
  normalizeDateIso,
  parseMonthPeriod,
  parseStatusLabel,
  sanitizeStr,
  todayIso,
} from './format';

export interface ParsedClientImportRow {
  rowIndex: number;
  firstName: string;
  lastName: string;
  cedula: string;
  address: string;
  state: string;
  municipality: string;
  city: string;
  parish: string;
  sector: string;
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

export interface ImportStatusCounts {
  activo: number;
  por_vencer: number;
  suspendido: number;
}

export interface ClientImportResult {
  valid: ParsedClientImportRow[];
  errors: { rowIndex: number; reason: string; rawName: string }[];
  duplicates: { rowIndex: number; cedula: string; fullName: string }[];
  statusCounts: ImportStatusCounts;
}

export interface LegacyPaymentCsvRow {
  rowIndex: number;
  paymentDate: string;
  monthCovered: string;
  fullName: string;
  clientKey: string;
  sector: string;
  phone: string;
  planName: string;
  planSpeedMbps: number;
  amountUsd: number;
  method: PaymentMethod;
  rawMethod: string;
  reference: string;
  isGeneratedRef: boolean;
  existingClientId?: string;
  isNewClient: boolean;
}

export interface LegacyClientSummary {
  clientKey: string;
  existingClientId?: string;
  firstName: string;
  lastName: string;
  fullName: string;
  cedula: string;
  sector: string;
  address: string;
  phone: string;
  planName: string;
  planSpeedMbps: number;
  monthlyFeeUsd: number;
  installationDate: string;
  lastPaymentDate: string;
  lastMonthCovered: string;
  cutoffDate: string;
  status: 'activo' | 'por_vencer' | 'suspendido';
  paymentCount: number;
}

export interface LegacyCsvImportResult {
  mode: 'legacy';
  newClients: LegacyClientSummary[];
  existingMatches: LegacyClientSummary[];
  payments: LegacyPaymentCsvRow[];
  duplicatePayments: { rowIndex: number; reference: string; fullName: string; paymentDate: string }[];
  errors: { rowIndex: number; reason: string; rawName: string }[];
  totalUsd: number;
  statusCounts: ImportStatusCounts;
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
  municipality: ['municipio', 'municipality'],
  city: ['ciudad', 'city', 'localidad', 'poblacion'],
  parish: ['parroquia', 'parish'],
  sector: ['sector', 'barrio', 'urbanizacion', 'comunidad'],
  zone: ['zona', 'nodo'],
  phone: ['telefono', 'celular', 'tlf', 'tel', 'whatsapp', 'phone', 'movil'],
  email: ['correo', 'email', 'correoelectronico', 'mail'],
  planName: ['plan', 'planadquirido', 'planes', 'servicio', 'velocidad', 'paquete'],
  monthlyFeeUsd: ['mensualidad', 'mensualidadusd', 'precio', 'tarifa', 'monto', 'preciousd', 'cuota'],
  installationDate: ['fechadeinstalacion', 'fechainstalacion', 'instalacion', 'fechaalta', 'fechainicio'],
  cutoffDate: ['fechadecorte', 'fechacorte', 'corte', 'vencimiento', 'fechavencimiento'],
  cutoffDay: ['diadecorte', 'diacorte', 'cutoffday'],
  status: ['estado', 'estatus', 'status', 'situacion', 'condicion', 'estadoservicio'],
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

function normalizeTextKey(val: string): string {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizePhoneDigits(val: string): string {
  const digits = String(val || '').replace(/\D/g, '');
  if (digits.startsWith('58') && digits.length >= 12) return `0${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith('4')) return `0${digits}`;
  return digits;
}

function parseMoneyUsd(raw: unknown): number {
  const str = String(raw ?? '')
    .replace(/\$/g, '')
    .replace(/usd/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!str) return 0;
  // Handle European "1.250,50" vs US "1,250.50" vs simple "25,50"
  const lastComma = str.lastIndexOf(',');
  const lastDot = str.lastIndexOf('.');
  let normalized = str;
  if (lastComma > lastDot && lastComma !== -1) {
    normalized = str.replace(/\./g, '').replace(',', '.');
  } else {
    normalized = str.replace(/,/g, '');
  }
  const num = Number(normalized.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(num) && num >= 0 ? Number(num.toFixed(2)) : 0;
}

function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const clean = sanitizeStr(fullName.replace(/\s+/g, ' '), 160);
  const parts = clean.split(' ').filter(Boolean);
  if (parts.length <= 1) {
    return {
      firstName: sanitizeStr(parts[0] || 'Cliente', 80),
      lastName: 'Cliente',
    };
  }
  if (parts.length === 2) {
    return {
      firstName: sanitizeStr(parts[0], 80),
      lastName: sanitizeStr(parts[1], 80),
    };
  }
  return {
    firstName: sanitizeStr(parts.slice(0, parts.length - 1).join(' '), 80),
    lastName: sanitizeStr(parts[parts.length - 1], 80),
  };
}

function generatePlaceholderCedula(clientKey: string): string {
  // Deterministic 7-digit FNV-1a hash prefixed with P- (Pendiente) so it never collides with real V- IDs
  let hash = 2166136261;
  for (let i = 0; i < clientKey.length; i += 1) {
    hash ^= clientKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const num = (Math.abs(hash) % 9000000) + 1000000;
  return `P-${num}`;
}

export function mapLegacyPaymentMethod(raw: string): PaymentMethod {
  const n = normalizeTextKey(raw);
  if (n.includes('zelle')) return 'zelle';
  if (n.includes('efectivo') || n.includes('cash') || n.includes('divisa') || n.includes('dolar') || n === 'usd') {
    return 'efectivo_usd';
  }
  if (n.includes('transf')) return 'transferencia_bdv';
  return 'pago_movil_bdv';
}

const LEGACY_ALIASES: Record<string, string[]> = {
  paymentDate: ['fechapago', 'fechadepago', 'fecha', 'paymentdate', 'fecpago'],
  month: ['mes', 'periodo', 'mespagado', 'month', 'mescubierto'],
  client: ['cliente', 'nombrecliente', 'nombre', 'suscriptor', 'nombreyapellido', 'client'],
  sector: ['sector', 'zona', 'direccion', 'barrio', 'urbanizacion', 'comunidad', 'ubicacion'],
  phone: ['telefono', 'tlf', 'tel', 'celular', 'whatsapp', 'phone', 'movil'],
  plan: ['plan', 'planadquirido', 'servicio', 'velocidad', 'paquete'],
  amountUsd: ['monto', 'montousd', 'preciousd', 'precio', 'tarifa', 'cuota', 'total', 'importe'],
  method: ['metodo', 'metodopago', 'metododepago', 'formapago', 'formadepago', 'tipopago', 'banco'],
  reference: ['referencia', 'ref', 'nroreferencia', 'comprobante', 'recibo', 'operacion'],
  cutoffDate: ['fechadecorte', 'fechacorte', 'corte', 'vencimiento', 'fechavencimiento'],
  cutoffDay: ['diadecorte', 'diacorte', 'cutoffday'],
  status: ['estado', 'estatus', 'status', 'situacion', 'condicion', 'estadoservicio'],
};

function findLegacyValue(row: Record<string, unknown>, key: keyof typeof LEGACY_ALIASES): unknown {
  const aliases = LEGACY_ALIASES[key];
  for (const [k, v] of Object.entries(row)) {
    const nk = normalizeHeader(k);
    if (aliases.includes(nk)) return v;
  }
  return undefined;
}

const ALL_KNOWN_HEADER_ALIASES = new Set<string>([
  ...Object.values(HEADER_ALIASES).flat(),
  ...Object.values(LEGACY_ALIASES).flat(),
]);

function countStatus(items: { status: 'activo' | 'por_vencer' | 'suspendido' }[]): ImportStatusCounts {
  return items.reduce<ImportStatusCounts>(
    (acc, item) => {
      acc[item.status] += 1;
      return acc;
    },
    { activo: 0, por_vencer: 0, suspendido: 0 }
  );
}

async function readSheetRows(file: File): Promise<{ rows: Record<string, unknown>[]; headers: string[] }> {
  const ext = file.name.toLowerCase();
  let workbook: XLSX.WorkBook;
  if (ext.endsWith('.csv') || ext.endsWith('.txt')) {
    const buf = await file.arrayBuffer();
    let rawText = new TextDecoder('utf-8').decode(buf);
    if (rawText.includes('\uFFFD')) {
      rawText = new TextDecoder('windows-1252').decode(buf);
    }
    rawText = rawText.replace(/^\uFEFF/, '');
    const lines = rawText.split(/\r?\n/).slice(0, 12);
    // Pick the first non-empty line with the most delimiters to detect separator accurately
    const sampleLine = lines.reduce(
      (best, line) => {
        const count = (line.match(/[;,\t]/g) || []).length;
        return count > best.count ? { line, count } : best;
      },
      { line: lines[0] || '', count: 0 }
    ).line;
    const semiCount = (sampleLine.match(/;/g) || []).length;
    const commaCount = (sampleLine.match(/,/g) || []).length;
    const tabCount = (sampleLine.match(/\t/g) || []).length;
    const fs = tabCount > semiCount && tabCount > commaCount ? '\t' : semiCount > commaCount ? ';' : ',';
    // raw: true keeps DD/MM/YYYY strings untouched so SheetJS never flips day/month to US format
    workbook = XLSX.read(rawText, { type: 'string', raw: true, FS: fs });
  } else {
    const buffer = await file.arrayBuffer();
    workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  }
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return { rows: [], headers: [] };
  const sheet = workbook.Sheets[sheetName];

  // Auto-detect real header row within the first 10 rows (handles exported title banners)
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  let headerRowIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(10, matrix.length);
  for (let i = 0; i < maxScan; i += 1) {
    const row = Array.isArray(matrix[i]) ? matrix[i] : [];
    const score = row.reduce<number>((s, cell) => {
      const nh = normalizeHeader(String(cell ?? ''));
      return s + (nh && ALL_KNOWN_HEADER_ALIASES.has(nh) ? 1 : 0);
    }, 0);
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = i;
    }
  }

  const rawHeaders = Array.isArray(matrix[headerRowIdx]) ? matrix[headerRowIdx] : [];
  const headers = rawHeaders.map((h, colIdx) => {
    const clean = String(h ?? '')
      .replace(/^\uFEFF/, '')
      .replace(/\u00A0/g, ' ')
      .trim();
    return clean || `col_${colIdx}`;
  });

  const rows: Record<string, unknown>[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r += 1) {
    const arr = Array.isArray(matrix[r]) ? matrix[r] : [];
    const obj: Record<string, unknown> = {};
    let hasValue = false;
    headers.forEach((h, colIdx) => {
      const val = arr[colIdx] ?? '';
      if (String(val).trim() !== '') hasValue = true;
      obj[h] = typeof val === 'string' ? val.replace(/\u00A0/g, ' ').trim() : val;
    });
    if (hasValue) rows.push(obj);
  }
  return { rows, headers };
}

export function isLegacyPaymentHeaders(headers: string[]): boolean {
  const norm = headers.map(normalizeHeader);
  const hasPaymentDate = norm.some((h) => LEGACY_ALIASES.paymentDate.includes(h));
  const hasMonth = norm.some((h) => LEGACY_ALIASES.month.includes(h));
  const hasClient = norm.some((h) => LEGACY_ALIASES.client.includes(h));
  const hasMethodOrRef =
    norm.some((h) => LEGACY_ALIASES.method.includes(h)) ||
    norm.some((h) => LEGACY_ALIASES.reference.includes(h));
  const hasCedula = norm.some((h) => HEADER_ALIASES.cedula.includes(h));
  return !hasCedula && hasClient && (hasPaymentDate || (hasMonth && hasMethodOrRef));
}

export async function parseClientsOrLegacyFile(
  file: File,
  plans: InternetPlan[],
  existingClients: ClientRecord[],
  existingPayments: PaymentRecord[]
): Promise<{ mode: 'standard'; result: ClientImportResult } | { mode: 'legacy'; result: LegacyCsvImportResult }> {
  const { rows, headers } = await readSheetRows(file);
  if (rows.length === 0) {
    return {
      mode: 'standard',
      result: {
        valid: [],
        errors: [{ rowIndex: 1, reason: 'El archivo no contiene filas de datos.', rawName: '—' }],
        duplicates: [],
        statusCounts: { activo: 0, por_vencer: 0, suspendido: 0 },
      },
    };
  }

  if (isLegacyPaymentHeaders(headers)) {
    return {
      mode: 'legacy',
      result: parseLegacyRows(rows, plans, existingClients, existingPayments),
    };
  }

  const existingCedulas = new Set(
    existingClients.map((c) => c.cedula.toUpperCase().replace(/[^A-Z0-9]/g, ''))
  );
  return {
    mode: 'standard',
    result: parseStandardRows(rows, plans, existingCedulas),
  };
}

function parseLegacyRows(
  rows: Record<string, unknown>[],
  plans: InternetPlan[],
  existingClients: ClientRecord[],
  existingPayments: PaymentRecord[]
): LegacyCsvImportResult {
  const defaultPlan = plans[0] || { name: 'Fibra Hogar 100 Mbps', speedMbps: 100, monthlyFeeUsd: 20 };
  const today = todayIso();

  const existingByName = new Map<string, ClientRecord>();
  const existingByPhone = new Map<string, ClientRecord>();
  existingClients.forEach((c) => {
    const nameKey = normalizeTextKey(`${c.firstName} ${c.lastName}`);
    if (nameKey) existingByName.set(nameKey, c);
    const pDigits = normalizePhoneDigits(c.phone);
    if (pDigits.length >= 7) existingByPhone.set(pDigits, c);
  });

  const existingPaymentKeys = new Set<string>();
  const existingRefs = new Set<string>();
  existingPayments.forEach((p) => {
    const refNorm = p.reference.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const clientNorm = normalizeTextKey(p.clientName);
    if (refNorm.length >= 4) {
      existingRefs.add(`${clientNorm}|${refNorm}`);
    }
    existingPaymentKeys.add(`${clientNorm}|${p.paymentDate}|${p.amountUsd.toFixed(2)}`);
  });

  const seenPaymentsInFile = new Set<string>();
  const clientGroups = new Map<
    string,
    {
      existing?: ClientRecord;
      fullName: string;
      sector: string;
      phone: string;
      planName: string;
      planSpeedMbps: number;
      monthlyFeeUsd: number;
      earliestDate: string;
      latestDate: string;
      latestPeriodKey: string;
      latestPeriodYear: number;
      latestPeriodMonth: number;
      latestMonthLabel: string;
      explicitCutoffDate: string;
      explicitCutoffDay: number;
      explicitStatus: 'activo' | 'por_vencer' | 'suspendido' | null;
      unpaidPeriodYear: number;
      unpaidPeriodMonth: number;
      paymentCount: number;
    }
  >();

  const payments: LegacyPaymentCsvRow[] = [];
  const duplicatePayments: LegacyCsvImportResult['duplicatePayments'] = [];
  const errors: LegacyCsvImportResult['errors'] = [];
  let totalUsd = 0;

  rows.forEach((raw, idx) => {
    const rowIndex = idx + 2;
    const rawName = sanitizeStr(findLegacyValue(raw, 'client'), 160);
    if (!rawName) {
      const hasAnyValue = Object.values(raw).some((v) => String(v ?? '').trim() !== '');
      if (hasAnyValue) {
        errors.push({ rowIndex, reason: 'Falta el nombre del cliente.', rawName: 'Sin nombre' });
      }
      return;
    }

    const clientKey = normalizeTextKey(rawName);
    const paymentDate = normalizeDateIso(findLegacyValue(raw, 'paymentDate'), '');
    const rawMonth = sanitizeStr(findLegacyValue(raw, 'month'), 40);
    const fallbackYear = paymentDate ? Number(paymentDate.slice(0, 4)) : new Date().getFullYear();
    const parsedPeriod = parseMonthPeriod(rawMonth, fallbackYear);
    const monthCovered = rawMonth || (paymentDate ? currentMonthLabel(paymentDate) : '');

    const explicitCutoffDate = normalizeDateIso(findLegacyValue(raw, 'cutoffDate'), '');
    const rawCutoffDay = Number(String(findLegacyValue(raw, 'cutoffDay') ?? '').replace(/\D/g, ''));
    const explicitCutoffDay =
      Number.isFinite(rawCutoffDay) && rawCutoffDay >= 1 && rawCutoffDay <= 31 ? rawCutoffDay : 0;
    const explicitStatus = parseStatusLabel(findLegacyValue(raw, 'status'));

    const sector = sanitizeStr(findLegacyValue(raw, 'sector'), 100);
    const rawPhone = sanitizeStr(findLegacyValue(raw, 'phone'), 32);
    const phoneDigits = normalizePhoneDigits(rawPhone);
    const phone = rawPhone.length >= 5 ? rawPhone : phoneDigits.length >= 5 ? phoneDigits : '0000-0000000';
    const rawPlan = sanitizeStr(findLegacyValue(raw, 'plan'), 80);
    const amountUsd = parseMoneyUsd(findLegacyValue(raw, 'amountUsd'));
    const rawMethod = sanitizeStr(findLegacyValue(raw, 'method'), 60);
    const method = mapLegacyPaymentMethod(rawMethod);
    const rawRef = sanitizeStr(findLegacyValue(raw, 'reference'), 40);
    const cleanedRef = rawRef.replace(/\s+/g, '').toUpperCase();
    const hasRealRef =
      cleanedRef.length >= 4 &&
      !['SR', 'S/R', 'SN', 'S/N', 'N/A', 'NA', 'EFECTIVO', 'CASH', 'NONE', 'NINGUNA', '-', '--'].includes(cleanedRef);
    const reference = hasRealRef
      ? sanitizeStr(cleanedRef, 40)
      : `MIG-${(paymentDate || today).replace(/-/g, '')}-${String(rowIndex).padStart(3, '0')}`;

    // Match plan by name or Mbps digits
    const planDigits = rawPlan.replace(/\D/g, '');
    const matchedPlan =
      plans.find(
        (p) =>
          (rawPlan && p.name.toLowerCase() === rawPlan.toLowerCase()) ||
          (rawPlan && p.name.toLowerCase().includes(rawPlan.toLowerCase())) ||
          (planDigits.length >= 2 && String(p.speedMbps) === planDigits)
      ) || defaultPlan;

    const planName = rawPlan || matchedPlan.name;
    const planSpeedMbps = matchedPlan.speedMbps;
    const effectiveAmount = amountUsd > 0 ? amountUsd : matchedPlan.monthlyFeeUsd;

    const isExplicitlyUnpaid = explicitStatus === 'suspendido' || explicitStatus === 'por_vencer';
    const isRealPayment = Boolean(paymentDate) || (amountUsd > 0 && hasRealRef) || (amountUsd > 0 && !isExplicitlyUnpaid);

    const existingMatch =
      existingByName.get(clientKey) ||
      (phoneDigits.length >= 7 ? existingByPhone.get(phoneDigits) : undefined);

    const groupKey = existingMatch ? `existing:${existingMatch.id}` : `new:${clientKey}`;
    const prev = clientGroups.get(groupKey);
    const rowPeriodKey = parsedPeriod ? parsedPeriod.key : paymentDate ? paymentDate.slice(0, 7) : '';

    if (!prev) {
      clientGroups.set(groupKey, {
        existing: existingMatch,
        fullName: existingMatch ? `${existingMatch.firstName} ${existingMatch.lastName}` : rawName,
        sector: sector || existingMatch?.sector || existingMatch?.zone || '',
        phone: rawPhone.length >= 5 ? rawPhone : existingMatch?.phone || phone,
        planName,
        planSpeedMbps,
        monthlyFeeUsd: effectiveAmount,
        earliestDate: isRealPayment ? paymentDate : '',
        latestDate: isRealPayment ? paymentDate : '',
        latestPeriodKey: isRealPayment || explicitStatus === 'activo' ? rowPeriodKey : '',
        latestPeriodYear: (isRealPayment || explicitStatus === 'activo') && parsedPeriod ? parsedPeriod.year : 0,
        latestPeriodMonth: (isRealPayment || explicitStatus === 'activo') && parsedPeriod ? parsedPeriod.month : 0,
        latestMonthLabel: monthCovered,
        explicitCutoffDate,
        explicitCutoffDay,
        explicitStatus,
        unpaidPeriodYear: !isRealPayment && parsedPeriod ? parsedPeriod.year : 0,
        unpaidPeriodMonth: !isRealPayment && parsedPeriod ? parsedPeriod.month : 0,
        paymentCount: isRealPayment ? 1 : 0,
      });
    } else {
      if (isRealPayment) prev.paymentCount += 1;
      if (isRealPayment && paymentDate && (!prev.earliestDate || paymentDate < prev.earliestDate)) {
        prev.earliestDate = paymentDate;
      }

      const isNewerPeriod =
        (isRealPayment || explicitStatus === 'activo') &&
        rowPeriodKey &&
        (!prev.latestPeriodKey ||
          rowPeriodKey > prev.latestPeriodKey ||
          (rowPeriodKey === prev.latestPeriodKey && paymentDate >= prev.latestDate));

      const isNewerDateOnly =
        isRealPayment &&
        !rowPeriodKey &&
        !prev.latestPeriodKey &&
        paymentDate >= prev.latestDate;

      if (isNewerPeriod || isNewerDateOnly) {
        if (paymentDate) prev.latestDate = paymentDate;
        if (rowPeriodKey) prev.latestPeriodKey = rowPeriodKey;
        if (parsedPeriod) {
          prev.latestPeriodYear = parsedPeriod.year;
          prev.latestPeriodMonth = parsedPeriod.month;
        }
        if (monthCovered) prev.latestMonthLabel = monthCovered;
        prev.planName = planName;
        prev.planSpeedMbps = planSpeedMbps;
        prev.monthlyFeeUsd = effectiveAmount;
        if (sector) prev.sector = sector;
        if (rawPhone.length >= 5) prev.phone = rawPhone;
      }

      if (explicitCutoffDate && (!prev.explicitCutoffDate || explicitCutoffDate > prev.explicitCutoffDate)) {
        prev.explicitCutoffDate = explicitCutoffDate;
      }
      if (explicitCutoffDay) prev.explicitCutoffDay = explicitCutoffDay;
      if (!isRealPayment && parsedPeriod && !prev.unpaidPeriodYear) {
        prev.unpaidPeriodYear = parsedPeriod.year;
        prev.unpaidPeriodMonth = parsedPeriod.month;
      }
      if (explicitStatus && !isRealPayment && !prev.latestDate) {
        prev.explicitStatus = explicitStatus;
      } else if (explicitStatus && (isNewerPeriod || !prev.explicitStatus)) {
        prev.explicitStatus = explicitStatus;
      }
    }

    if (!isRealPayment) {
      return;
    }

    const effectivePayDate = paymentDate || today;

    // Deduplicate payment rows
    const refNorm = reference.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const clientMatchKey = existingMatch
      ? normalizeTextKey(`${existingMatch.firstName} ${existingMatch.lastName}`)
      : clientKey;
    const dedupeByRef = hasRealRef ? `${clientMatchKey}|${refNorm}` : '';
    const dedupeByTuple = `${clientMatchKey}|${effectivePayDate}|${effectiveAmount.toFixed(2)}|${monthCovered.toLowerCase()}`;

    if (
      (dedupeByRef && (existingRefs.has(dedupeByRef) || seenPaymentsInFile.has(dedupeByRef))) ||
      existingPaymentKeys.has(`${clientMatchKey}|${effectivePayDate}|${effectiveAmount.toFixed(2)}`) ||
      seenPaymentsInFile.has(dedupeByTuple)
    ) {
      duplicatePayments.push({ rowIndex, reference, fullName: rawName, paymentDate: effectivePayDate });
      return;
    }

    if (dedupeByRef) seenPaymentsInFile.add(dedupeByRef);
    seenPaymentsInFile.add(dedupeByTuple);

    totalUsd += effectiveAmount;
    payments.push({
      rowIndex,
      paymentDate: effectivePayDate,
      monthCovered: monthCovered || currentMonthLabel(effectivePayDate),
      fullName: existingMatch ? `${existingMatch.firstName} ${existingMatch.lastName}` : rawName,
      clientKey: groupKey,
      sector: sector || 'Sin sector',
      phone,
      planName,
      planSpeedMbps,
      amountUsd: effectiveAmount,
      method,
      rawMethod: rawMethod || PAYMENT_METHOD_LABELS[method],
      reference,
      isGeneratedRef: !hasRealRef,
      existingClientId: existingMatch?.id,
      isNewClient: !existingMatch,
    });
  });

  const newClients: LegacyClientSummary[] = [];
  const existingMatches: LegacyClientSummary[] = [];
  const yesterdayDate = new Date(`${today}T12:00:00`);
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayIso = yesterdayDate.toISOString().slice(0, 10);

  clientGroups.forEach((g, key) => {
    let cutoffDate = '';
    if (g.explicitCutoffDate) {
      cutoffDate = g.explicitCutoffDate;
    } else if (g.latestPeriodYear && g.latestPeriodMonth) {
      const day =
        g.explicitCutoffDay ||
        (g.latestDate ? Number(g.latestDate.slice(8, 10)) : 1);
      cutoffDate = buildCutoffFromYearMonth(g.latestPeriodYear, g.latestPeriodMonth + 1, day);
    } else if (g.latestDate) {
      cutoffDate = g.explicitCutoffDay
        ? buildCutoffFromYearMonth(
            Number(g.latestDate.slice(0, 4)),
            Number(g.latestDate.slice(5, 7)) + 1,
            g.explicitCutoffDay
          )
        : addOneMonth(g.latestDate);
    } else if (g.explicitStatus === 'suspendido') {
      cutoffDate = yesterdayIso;
    } else if (g.explicitStatus === 'activo') {
      cutoffDate = addOneMonth(today);
    } else if (g.unpaidPeriodYear && g.unpaidPeriodMonth) {
      cutoffDate = buildCutoffFromYearMonth(
        g.unpaidPeriodYear,
        g.unpaidPeriodMonth,
        g.explicitCutoffDay || 1
      );
    } else {
      cutoffDate = today;
    }

    const status =
      g.explicitCutoffDate
        ? computeClientStatus(g.explicitCutoffDate)
        : g.explicitStatus && !g.latestDate && !g.latestPeriodYear
        ? g.explicitStatus
        : computeClientStatus(cutoffDate);

    if (g.existing) {
      const effectiveCutoff = g.existing.cutoffDate > cutoffDate ? g.existing.cutoffDate : cutoffDate;
      const effectiveLastPay =
        (g.existing.lastPaymentDate || '') > g.latestDate
          ? g.existing.lastPaymentDate || g.latestDate
          : g.latestDate;
      const existingCedula =
        sanitizeStr(g.existing.cedula, 24).length >= 4
          ? sanitizeStr(g.existing.cedula, 24)
          : generatePlaceholderCedula(key);
      const existingPhone =
        sanitizeStr(g.phone || g.existing.phone, 32).length >= 5
          ? sanitizeStr(g.phone || g.existing.phone, 32)
          : '0000-0000000';
      existingMatches.push({
        clientKey: key,
        existingClientId: g.existing.id,
        firstName: sanitizeStr(g.existing.firstName, 80) || 'Cliente',
        lastName: sanitizeStr(g.existing.lastName, 80) || 'Cliente',
        fullName: `${g.existing.firstName} ${g.existing.lastName}`.trim() || 'Cliente',
        cedula: existingCedula,
        sector: g.sector || g.existing.sector || g.existing.zone || '',
        address:
          sanitizeStr(g.existing.address, 240).length >= 2
            ? sanitizeStr(g.existing.address, 240)
            : 'Delta Amacuro',
        phone: existingPhone,
        planName: g.planName,
        planSpeedMbps: g.planSpeedMbps,
        monthlyFeeUsd: g.monthlyFeeUsd,
        installationDate: g.existing.installationDate,
        lastPaymentDate: effectiveLastPay,
        lastMonthCovered: g.latestMonthLabel || '—',
        cutoffDate: effectiveCutoff,
        status: computeClientStatus(effectiveCutoff),
        paymentCount: g.paymentCount,
      });
    } else {
      const { firstName, lastName } = splitFullName(g.fullName);
      const cedula = generatePlaceholderCedula(key);
      const cleanSector = g.sector || 'Sin sector';
      const cleanAddress = g.sector ? `Sector ${g.sector}` : 'Delta Amacuro';
      newClients.push({
        clientKey: key,
        firstName: firstName || 'Cliente',
        lastName: lastName || 'Cliente',
        fullName: g.fullName,
        cedula,
        sector: cleanSector,
        address: cleanAddress.length >= 2 ? cleanAddress : 'Delta Amacuro',
        phone: sanitizeStr(g.phone, 32).length >= 5 ? sanitizeStr(g.phone, 32) : '0000-0000000',
        planName: g.planName || 'Fibra Hogar',
        planSpeedMbps: g.planSpeedMbps,
        monthlyFeeUsd: g.monthlyFeeUsd,
        installationDate: g.earliestDate || g.latestDate || today,
        lastPaymentDate: g.latestDate,
        lastMonthCovered: g.latestMonthLabel || '—',
        cutoffDate,
        status,
        paymentCount: g.paymentCount,
      });
    }
  });

  const allSummaries = [...newClients, ...existingMatches].sort((a, b) =>
    a.cutoffDate.localeCompare(b.cutoffDate)
  );

  return {
    mode: 'legacy',
    newClients: newClients.sort((a, b) => a.cutoffDate.localeCompare(b.cutoffDate)),
    existingMatches,
    payments,
    duplicatePayments,
    errors,
    totalUsd: Number(totalUsd.toFixed(2)),
    statusCounts: countStatus(allSummaries),
  };
}

export async function parseClientsExcelFile(
  file: File,
  plans: InternetPlan[],
  existingCedulas: Set<string>
): Promise<ClientImportResult> {
  const { rows } = await readSheetRows(file);
  if (rows.length === 0) {
    return {
      valid: [],
      errors: [{ rowIndex: 1, reason: 'El archivo no contiene hojas.', rawName: '—' }],
      duplicates: [],
      statusCounts: { activo: 0, por_vencer: 0, suspendido: 0 },
    };
  }
  return parseStandardRows(rows, plans, existingCedulas);
}

function parseStandardRows(
  rows: Record<string, unknown>[],
  plans: InternetPlan[],
  existingCedulas: Set<string>
): ClientImportResult {
  const valid: ParsedClientImportRow[] = [];
  const errors: ClientImportResult['errors'] = [];
  const duplicates: ClientImportResult['duplicates'] = [];
  const seenInFile = new Set<string>();
  const today = todayIso();

  const defaultPlan = plans[0] || { name: 'Fibra Hogar 200 Mbps', speedMbps: 200, monthlyFeeUsd: 25 };

  rows.forEach((raw, idx) => {
    const rowIndex = idx + 2;
    let firstName = sanitizeStr(findColumnKey(raw, 'firstName'), 80);
    let lastName = sanitizeStr(findColumnKey(raw, 'lastName'), 80);
    const fullName = sanitizeStr(findColumnKey(raw, 'fullName'), 160);

    if ((!firstName || !lastName) && fullName) {
      const parts = splitFullName(fullName);
      firstName = firstName || parts.firstName;
      lastName = lastName || parts.lastName;
    } else if (firstName && !lastName) {
      const parts = splitFullName(firstName);
      firstName = parts.firstName;
      lastName = parts.lastName;
    }

    if (!firstName) {
      errors.push({ rowIndex, reason: 'Falta nombre del cliente.', rawName: fullName || 'Sin nombre' });
      return;
    }

    const rawCedula = sanitizeStr(findColumnKey(raw, 'cedula'), 24).toUpperCase().replace(/\s+/g, '');
    const normalizedCedula = rawCedula.match(/^\d+$/) ? `V-${rawCedula}` : rawCedula;
    const municipality = sanitizeStr(findColumnKey(raw, 'municipality'), 80);
    const city = sanitizeStr(findColumnKey(raw, 'city'), 80);
    const parish = sanitizeStr(findColumnKey(raw, 'parish'), 100);
    const sector = sanitizeStr(findColumnKey(raw, 'sector'), 100);
    const zone = sanitizeStr(findColumnKey(raw, 'zone'), 100) || sector;
    const rawAddress = sanitizeStr(findColumnKey(raw, 'address'), 240);
    const address = rawAddress.length >= 2 ? rawAddress : sector ? `Sector ${sector}` : 'Delta Amacuro';
    const rawPhone = sanitizeStr(findColumnKey(raw, 'phone'), 32);
    const phone = rawPhone.length >= 5 ? rawPhone : '0000-0000000';
    const email = sanitizeStr(findColumnKey(raw, 'email'), 140);
    const rawPlan = sanitizeStr(findColumnKey(raw, 'planName'), 80);
    const rawFee = parseMoneyUsd(findColumnKey(raw, 'monthlyFeeUsd'));

    const cedula =
      normalizedCedula.length >= 4
        ? normalizedCedula
        : generatePlaceholderCedula(normalizeTextKey(`${firstName} ${lastName} ${rowIndex}`));

    const cedulaKey = cedula.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (existingCedulas.has(cedulaKey) || seenInFile.has(cedulaKey)) {
      duplicates.push({ rowIndex, cedula, fullName: `${firstName} ${lastName}` });
      return;
    }
    seenInFile.add(cedulaKey);

    // Match plan by name or speed
    const planDigits = rawPlan.replace(/\D/g, '');
    const matchedPlan =
      plans.find(
        (p) =>
          (rawPlan && p.name.toLowerCase() === rawPlan.toLowerCase()) ||
          (rawPlan && p.name.toLowerCase().includes(rawPlan.toLowerCase())) ||
          (planDigits.length >= 2 && String(p.speedMbps) === planDigits)
      ) || defaultPlan;

    const planName = rawPlan || matchedPlan.name;
    const planSpeedMbps = matchedPlan.speedMbps;
    const monthlyFeeUsd = rawFee > 0 ? rawFee : matchedPlan.monthlyFeeUsd;

    const installationDate = normalizeDateIso(findColumnKey(raw, 'installationDate'), today);
    const explicitCutoffDate = normalizeDateIso(findColumnKey(raw, 'cutoffDate'), '');
    const rawCutoffDay = Number(String(findColumnKey(raw, 'cutoffDay') ?? '').replace(/\D/g, ''));
    const explicitStatus = parseStatusLabel(findColumnKey(raw, 'status'));

    let cutoffDate = explicitCutoffDate;
    if (!cutoffDate && Number.isFinite(rawCutoffDay) && rawCutoffDay >= 1 && rawCutoffDay <= 31) {
      const ref = new Date(`${today}T12:00:00`);
      const y = ref.getFullYear();
      const m = ref.getMonth() + 1;
      cutoffDate = buildCutoffFromYearMonth(y, m, rawCutoffDay);
    }
    if (!cutoffDate) {
      cutoffDate = addOneMonth(installationDate);
    }

    const status =
      explicitCutoffDate
        ? computeClientStatus(explicitCutoffDate)
        : explicitStatus || computeClientStatus(cutoffDate);

    valid.push({
      rowIndex,
      firstName,
      lastName: lastName || 'Cliente',
      cedula,
      address,
      state: 'Delta Amacuro',
      municipality,
      city,
      parish,
      sector,
      zone,
      phone,
      email,
      planName,
      planSpeedMbps,
      monthlyFeeUsd,
      installationDate,
      cutoffDate,
      status,
    });
  });

  return { valid, errors, duplicates, statusCounts: countStatus(valid) };
}

export function downloadLegacyTemplateCsv(): void {
  const lines = [
    'Fecha Pago,Mes,Cliente,Sector,Telefono,Plan,Monto ($),Metodo,Referencia',
    '10/12/2026,Diciembre 2026,Juan Pérez,San Rafael,0414-1234567,Fibra Hogar 200 Mbps,25,Pago Móvil,88412093',
    '12/12/2026,Diciembre 2026,María González,Calle Bolívar,0424-7654321,Fibra Pro 300 Mbps,35,Transferencia,72901844',
    '15/12/2026,Diciembre 2026,Pedro Salazar,Paloma,0412-9876543,Fibra Hogar 100 Mbps,20,Efectivo,',
  ];
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ejemplo_importacion_sistema_anterior.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadClientsTemplateExcel(): void {
  const sampleRows = [
    {
      NOMBRE: 'Carlos',
      APELLIDO: 'Mendoza',
      CEDULA: 'V-19452810',
      MUNICIPIO: 'Tucupita',
      CIUDAD: 'Tucupita',
      PARROQUIA: 'San José',
      SECTOR: 'Calle Bolívar',
      DIRECCION: 'Calle Bolívar, Edif. Delta, Apto 4-B',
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
      MUNICIPIO: 'Casacoima',
      CIUDAD: 'Sierra Imataca',
      PARROQUIA: 'Imataca',
      SECTOR: 'Las Brisas',
      DIRECCION: 'Sector Las Brisas, Calle 3, Casa 14',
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
    { wch: 15 },
    { wch: 15 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 24 },
    { wch: 20 },
    { wch: 32 },
    { wch: 15 },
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
    Estado: c.state || 'Delta Amacuro',
    Municipio: c.municipality || '',
    Ciudad: c.city || '',
    Parroquia: c.parish || '',
    Sector: c.sector || c.zone || '',
    Dirección: c.address,
    Teléfono: c.phone,
    Correo: c.email || '',
    'Plan Adquirido': c.planName,
    'Mensualidad (USD)': c.monthlyFeeUsd,
    'Fecha Instalación': formatDateShort(c.installationDate),
    'Fecha de Corte': formatDateShort(c.cutoffDate),
    Estado_Servicio: CLIENT_STATUS_LABELS[c.status],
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
