export type UserRole = 'admin' | 'tecnico';

export type ClientStatus = 'activo' | 'por_vencer' | 'suspendido';
export type PaymentMethod = 'pago_movil_bdv' | 'transferencia_bdv' | 'efectivo_usd' | 'zelle';
export type PaymentStatus = 'confirmado' | 'pendiente' | 'rechazado';
export type OrderStatus = 'disponible' | 'en_progreso' | 'completada' | 'cancelada';

export type IncomeCategory = 'mensualidad' | 'instalacion' | 'equipo_router' | 'reconexion' | 'otros';
export type ExpenseCategory =
  | 'nomina'
  | 'enlace_troncal'
  | 'equipos_ont'
  | 'fibra_materiales'
  | 'transporte'
  | 'servicios'
  | 'impuestos'
  | 'otros';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  zone?: string;
}

export interface CompanySettings {
  companyName: string;
  rif?: string;
  bcvRate: number;
  billingDayGrace: number;
  bdvDemoMode: boolean;
  bdvMerchantCode?: string;
  bdvPhone?: string;
  bdvAccountMasked?: string;
}

export interface InternetPlan {
  id: string;
  name: string;
  speedMbps: number;
  monthlyFeeUsd: number;
  description?: string;
  active: boolean;
}

export interface LiveRates {
  bcv: { value: number; updatedAt: string; source: string };
  euro: { value: number; updatedAt: string; source: string };
  binance: { value: number; updatedAt: string; source: string; samples?: number };
  paralelo: { value: number; updatedAt: string; source: string };
  fetchedAt: string;
}

export interface GeoMunicipality {
  municipio: string;
  capital: string;
  ciudades: string[];
  parroquias: {
    nombre: string;
    sectores: string[];
  }[];
}

export interface ClientRecord {
  id: string;
  firstName: string;
  lastName: string;
  cedula: string;
  address: string;
  state?: string;
  municipality?: string;
  city?: string;
  parish?: string;
  sector?: string;
  zone?: string;
  phone: string;
  email?: string;
  planName: string;
  planSpeedMbps?: number;
  monthlyFeeUsd: number;
  installationDate: string; // YYYY-MM-DD
  cutoffDate: string; // YYYY-MM-DD
  status: ClientStatus;
  lastPaymentDate?: string;
  createdBy: string;
}

export interface PaymentRecord {
  id: string;
  clientId: string;
  clientName: string;
  cedula: string;
  reference: string;
  originBank?: string;
  payerPhone?: string;
  payerCedula?: string;
  amountBs: number;
  amountUsd: number;
  bcvRate: number;
  paymentDate: string;
  monthCovered: string;
  method: PaymentMethod;
  status: PaymentStatus;
  bdvResponseCode?: string;
  bdvConciliationId?: string;
  bdvMode: 'demo' | 'produccion';
  notes?: string;
  createdBy: string;
}

export interface InstallationOrder {
  id: string;
  clientName: string;
  cedula: string;
  phone: string;
  address: string;
  zone?: string;
  planName: string;
  planSpeedMbps?: number;
  scheduledDate: string;
  status: OrderStatus;
  assignedTechId: string;
  assignedTechName: string;
  notes?: string;
  ontSerial?: string;
  powerDbm?: string;
  completionNotes?: string;
  createdBy: string;
}

export interface IncomeEntry {
  id: string;
  description: string;
  category: IncomeCategory;
  amountUsd: number;
  amountBs: number;
  bcvRate: number;
  date: string;
  paymentId?: string;
  clientName?: string;
  method: string;
  createdBy: string;
}

export interface ExpenseEntry {
  id: string;
  description: string;
  category: ExpenseCategory;
  amountUsd: number;
  amountBs: number;
  bcvRate: number;
  date: string;
  paymentMethod: string;
  vendor?: string;
  receiptRef?: string;
  createdBy: string;
}

export type AdminTab =
  | 'resumen'
  | 'clientes'
  | 'pagos'
  | 'instalaciones'
  | 'finanzas'
  | 'configuracion';
