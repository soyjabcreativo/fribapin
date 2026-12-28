import type {
  ClientStatus,
  ExpenseCategory,
  IncomeCategory,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../types';

export function formatUsd(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

export function formatBs(amount: number): string {
  const formatted = new Intl.NumberFormat('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
  return `Bs. ${formatted}`;
}

export function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function currentMonthLabel(dateIso?: string): string {
  const ref = dateIso ? new Date(`${dateIso}T12:00:00`) : new Date();
  return new Intl.DateTimeFormat('es-VE', { month: 'long', year: 'numeric' }).format(ref);
}

export function addOneMonth(dateIso: string): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateIso)
    ? new Date(`${dateIso}T12:00:00`)
    : new Date();
  const day = base.getDate();
  base.setMonth(base.getMonth() + 1);
  if (base.getDate() !== day) {
    base.setDate(0);
  }
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, '0');
  const d = String(base.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateShort(dateIso?: string): string {
  if (!dateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return '—';
  const [y, m, d] = dateIso.split('-');
  return `${d}/${m}/${y}`;
}

export function computeClientStatus(
  cutoffDate: string,
  _current?: ClientStatus,
  warnDays = 5
): ClientStatus {
  const today = new Date(`${todayIso()}T00:00:00`).getTime();
  const cutoff = new Date(`${cutoffDate}T00:00:00`).getTime();
  if (Number.isNaN(cutoff)) return 'activo';
  const diffDays = Math.round((cutoff - today) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'suspendido';
  if (diffDays <= warnDays) return 'por_vencer';
  return 'activo';
}

export function buildCutoffFromYearMonth(year: number, month1To12: number, day: number): string {
  const safeYear = Number.isFinite(year) && year >= 2000 && year <= 2099 ? Math.round(year) : new Date().getFullYear();
  const safeMonth = Number.isFinite(month1To12) ? Math.round(month1To12) : 1;
  const date = new Date(safeYear, safeMonth - 1, 1, 12, 0, 0);
  if (Number.isNaN(date.getTime())) return todayIso();
  const y = date.getFullYear();
  const m = date.getMonth(); // 0-11
  const maxDay = new Date(y, m + 1, 0).getDate();
  const safeDay = Math.min(Math.max(1, Math.round(day || 1)), maxDay);
  return `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

const SPANISH_MONTHS: Record<string, number> = {
  ene: 1, enero: 1, jan: 1, january: 1,
  feb: 2, febrero: 2, february: 2,
  mar: 3, marzo: 3, march: 3,
  abr: 4, abril: 4, apr: 4, april: 4,
  may: 5, mayo: 5,
  jun: 6, junio: 6, june: 6,
  jul: 7, julio: 7, july: 7,
  ago: 8, agosto: 8, aug: 8, august: 8,
  sep: 9, sept: 9, septiembre: 9, setiembre: 9, september: 9,
  oct: 10, octubre: 10, october: 10,
  nov: 11, noviembre: 11, november: 11,
  dic: 12, diciembre: 12, dec: 12, december: 12,
};

export interface ParsedMonthPeriod {
  year: number;
  month: number; // 1..12
  key: string; // YYYY-MM
}

export function parseMonthPeriod(raw: unknown, fallbackYear?: number): ParsedMonthPeriod | null {
  const str = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!str) return null;

  const refYear = fallbackYear || new Date().getFullYear();

  // Format: YYYY-MM or YYYY/MM
  const ym = str.match(/^(\d{4})[\/\-](\d{1,2})$/);
  if (ym) {
    const y = Number(ym[1]);
    const m = Number(ym[2]);
    if (m >= 1 && m <= 12) {
      return { year: y, month: m, key: `${y}-${String(m).padStart(2, '0')}` };
    }
  }

  // Format: MM/YYYY or MM-YYYY
  const my = str.match(/^(\d{1,2})[\/\-](\d{4})$/);
  if (my) {
    const m = Number(my[1]);
    const y = Number(my[2]);
    if (m >= 1 && m <= 12) {
      return { year: y, month: m, key: `${y}-${String(m).padStart(2, '0')}` };
    }
  }

  // Text with month name (e.g. "Diciembre 2026", "Enero de 2027", "Nov-26", "Dic")
  const tokens = str.split(/[^a-z0-9]+/).filter(Boolean);
  let foundMonth = 0;
  let foundYear = 0;
  for (const tok of tokens) {
    if (!foundMonth && SPANISH_MONTHS[tok]) {
      foundMonth = SPANISH_MONTHS[tok];
    } else if (/^\d{4}$/.test(tok)) {
      const n = Number(tok);
      if (n >= 2018 && n <= 2035) foundYear = n;
    } else if (!foundYear && /^\d{2}$/.test(tok)) {
      const n = Number(tok);
      if (n >= 18 && n <= 35) foundYear = 2000 + n;
    }
  }
  if (foundMonth) {
    const y = foundYear || refYear;
    return { year: y, month: foundMonth, key: `${y}-${String(foundMonth).padStart(2, '0')}` };
  }
  return null;
}

export function parseStatusLabel(raw: unknown): ClientStatus | null {
  const s = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!s) return null;
  if (
    s.includes('vencid') ||
    s.includes('suspend') ||
    s.includes('cortad') ||
    s.includes('mora') ||
    s.includes('atrasad') ||
    s.includes('sin pago') ||
    s.includes('impag') ||
    s.includes('deudor') ||
    s.includes('baja')
  ) {
    return 'suspendido';
  }
  if (
    s.includes('pendient') ||
    s.includes('por vencer') ||
    s.includes('porvencer') ||
    s.includes('proxim') ||
    s.includes('gracia') ||
    s.includes('aviso')
  ) {
    return 'por_vencer';
  }
  if (
    s.includes('al dia') ||
    s.includes('aldia') ||
    s.includes('activ') ||
    s.includes('pagad') ||
    s.includes('solvent') ||
    s === 'ok'
  ) {
    return 'activo';
  }
  return null;
}

export interface CutoffCountdown {
  days: number;
  label: string;
  tone: 'ok' | 'warn' | 'err';
}

export function getCutoffCountdown(cutoffDate?: string): CutoffCountdown {
  if (!cutoffDate || !/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate)) {
    return { days: 0, label: 'Sin fecha', tone: 'warn' };
  }
  const today = new Date(`${todayIso()}T00:00:00`).getTime();
  const cutoff = new Date(`${cutoffDate}T00:00:00`).getTime();
  if (Number.isNaN(cutoff)) {
    return { days: 0, label: 'Fecha inválida', tone: 'warn' };
  }
  const diffDays = Math.round((cutoff - today) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    return {
      days: diffDays,
      label: abs === 1 ? 'Vencido hace 1 día' : `Vencido hace ${abs} días`,
      tone: 'err',
    };
  }
  if (diffDays === 0) return { days: 0, label: 'Vence hoy', tone: 'err' };
  if (diffDays === 1) return { days: 1, label: 'Vence mañana', tone: 'warn' };
  if (diffDays <= 5) return { days: diffDays, label: `En ${diffDays} días`, tone: 'warn' };
  return { days: diffDays, label: `En ${diffDays} días`, tone: 'ok' };
}

export const CLIENT_STATUS_LABELS: Record<ClientStatus, string> = {
  activo: 'Activo',
  por_vencer: 'Por vencer',
  suspendido: 'Suspendido',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  pago_movil_bdv: 'Pago Móvil BDV',
  transferencia_bdv: 'Transferencia BDV',
  efectivo_usd: 'Efectivo USD',
  zelle: 'Zelle',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  confirmado: 'Confirmado',
  pendiente: 'Pendiente',
  rechazado: 'Rechazado',
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  disponible: 'Disponible',
  en_progreso: 'En progreso',
  completada: 'Completada',
  cancelada: 'Cancelada',
};

export const INCOME_CATEGORY_LABELS: Record<IncomeCategory, string> = {
  mensualidad: 'Mensualidad',
  instalacion: 'Instalación nueva',
  equipo_router: 'Equipos / Router',
  reconexion: 'Reconexión',
  otros: 'Otros ingresos',
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  nomina: 'Nómina y técnicos',
  enlace_troncal: 'Enlace troncal / Ancho de banda',
  equipos_ont: 'Equipos ONT / Routers',
  fibra_materiales: 'Fibra y materiales',
  transporte: 'Transporte y combustible',
  servicios: 'Alquiler y servicios',
  impuestos: 'Impuestos y tasas',
  otros: 'Otros egresos',
};

export const VENEZUELAN_BANKS = [
  '0102 - Banco de Venezuela',
  '0105 - Mercantil',
  '0134 - Banesco',
  '0108 - Provincial',
  '0191 - BNC',
  '0172 - Bancamiga',
  '0114 - Bancaribe',
  '0175 - Bicentenario',
  '0163 - Tesoro',
];

export function sanitizeStr(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .trim()
    .slice(0, maxLen);
}

export function normalizeDateIso(raw: unknown, fallback?: string): string {
  const fb = fallback !== undefined ? fallback : todayIso();
  if (raw === null || raw === undefined || raw === '') return fb;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof raw === 'number' && raw > 25000 && raw < 65000) {
    // Excel serial date (strip fractional time portion safely)
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  const str = String(raw)
    .replace(/\u00A0/g, ' ')
    .trim();
  if (!str) return fb;

  // Numeric Excel serial passed as string
  if (/^\d{5}(?:\.\d+)?$/.test(str)) {
    const num = Number(str);
    if (num > 25000 && num < 65000) {
      const utcDays = Math.floor(num - 25569);
      const d = new Date(utcDays * 86400 * 1000);
      if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD (with optional time)
  const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const [, y, mm, dd] = isoMatch;
    const mNum = Number(mm);
    const dNum = Number(dd);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${y}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or MM/DD/YYYY (with optional time suffix like "14:30:00")
  const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:[T\s].*)?$/);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    const yy = dmy[3];
    let year = Number(yy.length === 2 ? `20${yy}` : yy);
    if (!Number.isFinite(year) || year < 2000 || year > 2099) {
      year = new Date().getFullYear();
    }
    let day = a;
    let month = b;
    // Unambiguous US MM/DD/YYYY swap when second part > 12 and first <= 12
    if (b > 12 && a >= 1 && a <= 12) {
      month = a;
      day = b;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Spanish text date e.g. "15 dic 2026" or "5 de diciembre de 2026"
  const norm = str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const textDate = norm.match(/(\d{1,2})\s*(?:de\s+|\/|\-|\s)\s*([a-z]{3,12})\s*(?:de\s+|\/|\-|\s)?\s*(\d{2,4})/);
  if (textDate) {
    const day = Number(textDate[1]);
    const month = SPANISH_MONTHS[textDate[2]];
    const yy = textDate[3];
    const year = yy.length === 2 ? 2000 + Number(yy) : Number(yy);
    if (month && day >= 1 && day <= 31 && year >= 2000 && year <= 2040) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    if (y >= 2000 && y <= 2099) {
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const d = String(parsed.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  return fb;
}
