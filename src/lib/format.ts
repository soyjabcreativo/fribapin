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

export function computeClientStatus(cutoffDate: string, current?: ClientStatus): ClientStatus {
  if (current === 'suspendido') {
    const today = todayIso();
    if (cutoffDate < today) return 'suspendido';
  }
  const today = new Date(`${todayIso()}T00:00:00`).getTime();
  const cutoff = new Date(`${cutoffDate}T00:00:00`).getTime();
  if (Number.isNaN(cutoff)) return 'activo';
  const diffDays = Math.ceil((cutoff - today) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'suspendido';
  if (diffDays <= 5) return 'por_vencer';
  return 'activo';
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
  const fb = fallback || todayIso();
  if (!raw) return fb;
  if (typeof raw === 'number' && raw > 25000 && raw < 65000) {
    // Excel serial date
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const slash = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (slash) {
    const [, dd, mm, yy] = slash;
    const year = yy.length === 2 ? `20${yy}` : yy;
    return `${year}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return fb;
}
