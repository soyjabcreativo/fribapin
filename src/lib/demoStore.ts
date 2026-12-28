import type {
  ClientRecord,
  CompanySettings,
  ExpenseEntry,
  IncomeEntry,
  InstallationOrder,
  InternetPlan,
  PaymentRecord,
  UserProfile,
} from '../types';
import { addOneMonth, currentMonthLabel, todayIso } from './format';

export const DEMO_DB_STORAGE_KEY = 'fibrapin_demo_data_v2';
export const DEMO_DB_UPDATED_EVENT = 'fibrapin-demo-db-updated';
const DATA_KEY = DEMO_DB_STORAGE_KEY;
const SESSION_KEY = 'fibrapin_demo_session_v1';

export interface DemoDatabase {
  settings: CompanySettings;
  plans: InternetPlan[];
  clients: ClientRecord[];
  payments: PaymentRecord[];
  orders: InstallationOrder[];
  incomes: IncomeEntry[];
  expenses: ExpenseEntry[];
  users: UserProfile[];
}

export const DEMO_USERS: Record<string, { password: string; profile: UserProfile }> = {
  demoadmin: {
    password: 'demoadmin',
    profile: {
      uid: 'demo_admin_uid',
      displayName: 'Administrador Demo',
      email: 'demoadmin@fibrapin.demo',
      role: 'admin',
      zone: 'Todas',
    },
  },
  demotec: {
    password: 'demotec',
    profile: {
      uid: 'demo_tech_uid',
      displayName: 'Técnico Demo',
      email: 'demotec@fibrapin.demo',
      role: 'tecnico',
      zone: 'Tucupita · Delta Amacuro',
    },
  },
};

export function authenticateDemoUser(username: string, password: string): UserProfile | null {
  const key = username.trim().toLowerCase();
  const entry = DEMO_USERS[key];
  if (!entry) return null;
  if (entry.password !== password.trim()) return null;
  return entry.profile;
}

export function getSavedDemoSession(): UserProfile | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    if (parsed && parsed.uid && (parsed.role === 'admin' || parsed.role === 'tecnico')) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveDemoSession(profile: UserProfile | null): void {
  try {
    if (profile) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(profile));
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
  } catch {
    // Ignore storage quota issues
  }
}

function buildInitialDemoData(): DemoDatabase {
  const now = new Date();
  const fmt = (offsetDays: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + offsetDays);
    return d.toISOString().slice(0, 10);
  };
  const monthOffsetIso = (monthsAgo: number, day: number) => {
    const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, day);
    return d.toISOString().slice(0, 10);
  };
  const bcvRate = 949.22;

  const plans: InternetPlan[] = [
    { id: 'demo_plan_1', name: 'Fibra Hogar 100 Mbps', speedMbps: 100, monthlyFeeUsd: 20, description: 'Navegación, streaming HD y teletrabajo.', active: true },
    { id: 'demo_plan_2', name: 'Fibra Familia 200 Mbps', speedMbps: 200, monthlyFeeUsd: 25, description: 'Plan recomendado para hogares conectados.', active: true },
    { id: 'demo_plan_3', name: 'Fibra Pro 300 Mbps', speedMbps: 300, monthlyFeeUsd: 35, description: 'Simétrico para gaming y oficinas pequeñas.', active: true },
    { id: 'demo_plan_4', name: 'Fibra Pyme 500 Mbps', speedMbps: 500, monthlyFeeUsd: 55, description: 'Prioridad empresarial y soporte dedicado.', active: true },
  ];

  const clients: ClientRecord[] = [
    { id: 'demo_cli_1', firstName: 'Alejandro', lastName: 'Rojas', cedula: 'V-18452310', address: 'Calle Bolívar, Edif. Delta Piso 2', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Tucupita', parish: 'San José', sector: 'Calle Bolívar', zone: 'Calle Bolívar', phone: '0414-2390145', email: 'alejandro.rojas@correo.com', planName: 'Fibra Familia 200 Mbps', planSpeedMbps: 200, monthlyFeeUsd: 25, installationDate: fmt(-180), cutoffDate: fmt(18), status: 'activo', lastPaymentDate: fmt(-12), createdBy: 'demo_admin_uid' },
    { id: 'demo_cli_2', firstName: 'Valentina', lastName: 'Salazar', cedula: 'V-24819022', address: 'Urb. San Rafael, Calle 4 Casa 12', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'San Rafael', parish: 'Monseñor Argimiro García', sector: 'Urbanización San Rafael', zone: 'Urbanización San Rafael', phone: '0424-8821930', email: '', planName: 'Fibra Pro 300 Mbps', planSpeedMbps: 300, monthlyFeeUsd: 35, installationDate: fmt(-120), cutoffDate: fmt(3), status: 'por_vencer', lastPaymentDate: fmt(-27), createdBy: 'demo_admin_uid' },
    { id: 'demo_cli_3', firstName: 'Luis', lastName: 'Herrera', cedula: 'V-15203891', address: 'Calle Pativilca, Local Comercial 8', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Tucupita', parish: 'San José', sector: 'Centro', zone: 'Centro', phone: '0412-5598123', email: 'lherrera@correo.com', planName: 'Fibra Pyme 500 Mbps', planSpeedMbps: 500, monthlyFeeUsd: 55, installationDate: fmt(-240), cutoffDate: fmt(21), status: 'activo', lastPaymentDate: fmt(-9), createdBy: 'demo_admin_uid' },
    { id: 'demo_cli_4', firstName: 'Gabriela', lastName: 'Méndez', cedula: 'V-20912405', address: 'Sector Paloma, Calle Principal Casa 19', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Paloma', parish: 'Leonardo Ruiz Pineda', sector: 'Paloma', zone: 'Paloma', phone: '0416-7412980', email: '', planName: 'Fibra Hogar 100 Mbps', planSpeedMbps: 100, monthlyFeeUsd: 20, installationDate: fmt(-95), cutoffDate: fmt(-4), status: 'suspendido', lastPaymentDate: fmt(-34), createdBy: 'demo_admin_uid' },
    { id: 'demo_cli_5', firstName: 'José', lastName: 'Castillo', cedula: 'V-13984220', address: 'Sierra Imataca, Calle Las Brisas Casa 7', state: 'Delta Amacuro', municipality: 'Casacoima', city: 'Sierra Imataca', parish: 'Imataca', sector: 'Las Brisas', zone: 'Las Brisas', phone: '0414-3918821', email: '', planName: 'Fibra Familia 200 Mbps', planSpeedMbps: 200, monthlyFeeUsd: 25, installationDate: fmt(-60), cutoffDate: fmt(14), status: 'activo', lastPaymentDate: fmt(-16), createdBy: 'demo_admin_uid' },
    { id: 'demo_cli_6', firstName: 'Mariana', lastName: 'Paredes', cedula: 'V-27410985', address: 'Av. La Perimetral, Res. Orinoco Apto 3A', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Tucupita', parish: 'Mariscal Antonio José de Sucre', sector: 'La Perimetral', zone: 'La Perimetral', phone: '0424-6120933', email: '', planName: 'Fibra Pro 300 Mbps', planSpeedMbps: 300, monthlyFeeUsd: 35, installationDate: fmt(-145), cutoffDate: fmt(2), status: 'por_vencer', lastPaymentDate: fmt(-28), createdBy: 'demo_admin_uid' },
    { id: 'demo_cli_7', firstName: 'Ricardo', lastName: 'Peña', cedula: 'J-40912834-5', address: 'Carretera Nacional vía El Triunfo, Galpón 4', state: 'Delta Amacuro', municipality: 'Casacoima', city: 'El Triunfo', parish: 'Manuel Piar', sector: 'El Triunfo', zone: 'El Triunfo', phone: '0412-9013482', email: 'admin@ricardopena.com', planName: 'Fibra Pyme 500 Mbps', planSpeedMbps: 500, monthlyFeeUsd: 55, installationDate: fmt(-300), cutoffDate: fmt(25), status: 'activo', lastPaymentDate: fmt(-5), createdBy: 'demo_admin_uid' },
    { id: 'demo_cli_8', firstName: 'Sofía', lastName: 'Navarro', cedula: 'V-21330841', address: 'Sector El Muelle, Casa 14', state: 'Delta Amacuro', municipality: 'Pedernales', city: 'Pedernales', parish: 'Pedernales', sector: 'Sector El Muelle', zone: 'Sector El Muelle', phone: '0414-7745120', email: '', planName: 'Fibra Hogar 100 Mbps', planSpeedMbps: 100, monthlyFeeUsd: 20, installationDate: fmt(-45), cutoffDate: fmt(-2), status: 'suspendido', lastPaymentDate: fmt(-32), createdBy: 'demo_admin_uid' },
  ];

  const orders: InstallationOrder[] = [
    {
      id: 'demo_ord_1',
      clientName: 'Andrés Morales',
      cedula: 'V-25901234',
      phone: '0414-6091822',
      address: 'Sector Carapal de Guara, Calle 2 Casa 8',
      zone: 'Tucupita · José Vidal Marcano',
      planName: 'Fibra Familia 200 Mbps',
      planSpeedMbps: 200,
      scheduledDate: fmt(0),
      status: 'disponible',
      assignedTechId: '',
      assignedTechName: '',
      notes: 'Caja NAP a 65 metros. Llevar cable drop de 100m.',
      createdBy: 'demo_admin_uid',
    },
    {
      id: 'demo_ord_2',
      clientName: 'Elena Vargas',
      cedula: 'V-19002418',
      phone: '0424-3124908',
      address: 'Calle 19 de Abril, Delfín Mendoza Casa 41',
      zone: 'Tucupita · M. Antonio José de Sucre',
      planName: 'Fibra Pro 300 Mbps',
      planSpeedMbps: 300,
      scheduledDate: fmt(1),
      status: 'disponible',
      assignedTechId: '',
      assignedTechName: '',
      notes: 'Coordinar ingreso antes de las 10:00 AM.',
      createdBy: 'demo_admin_uid',
    },
    {
      id: 'demo_ord_3',
      clientName: 'Panadería La Espiga del Delta C.A.',
      cedula: 'J-41209381-2',
      phone: '0412-4481290',
      address: 'Calle Bolívar cruce con Pativilca, Local 3',
      zone: 'Tucupita · San José',
      planName: 'Fibra Pyme 500 Mbps',
      planSpeedMbps: 500,
      scheduledDate: fmt(1),
      status: 'disponible',
      assignedTechId: '',
      assignedTechName: '',
      notes: 'Instalación en caja administrativa posterior. Router dual band.',
      createdBy: 'demo_admin_uid',
    },
    {
      id: 'demo_ord_4',
      clientName: 'Héctor Guzmán',
      cedula: 'V-17654321',
      phone: '0414-9981203',
      address: 'Piacoa Centro, Calle Principal Casa 11',
      zone: 'Casacoima · Juan Bautista Arismendi',
      planName: 'Fibra Hogar 100 Mbps',
      planSpeedMbps: 100,
      scheduledDate: fmt(-2),
      status: 'completada',
      assignedTechId: 'demo_tech_uid',
      assignedTechName: 'Técnico Demo',
      notes: 'Instalación estándar residencial.',
      ontSerial: 'HWTC9482A11F',
      powerDbm: '-17.8 dBm',
      completionNotes: 'Señal óptima y prueba de velocidad verificada.',
      createdBy: 'demo_admin_uid',
    },
  ];

  const payments: PaymentRecord[] = [
    { id: 'demo_pay_1', clientId: 'demo_cli_1', clientName: 'Alejandro Rojas', cedula: 'V-18452310', reference: '88412093', originBank: '0102 - Banco de Venezuela', payerPhone: '0414-2390145', payerCedula: 'V-18452310', amountUsd: 25, amountBs: Number((25 * bcvRate).toFixed(2)), bcvRate, paymentDate: fmt(-12), monthCovered: currentMonthLabel(), method: 'pago_movil_bdv', status: 'confirmado', bdvResponseCode: '00', bdvConciliationId: 'BDV-DEMO-20261216-412093-512', bdvMode: 'demo', notes: 'Conciliado en demo BDV', createdBy: 'demo_admin_uid' },
    { id: 'demo_pay_2', clientId: 'demo_cli_3', clientName: 'Luis Herrera', cedula: 'V-15203891', reference: '72901844', originBank: '0134 - Banesco', payerPhone: '0412-5598123', payerCedula: 'V-15203891', amountUsd: 55, amountBs: Number((55 * bcvRate).toFixed(2)), bcvRate, paymentDate: fmt(-9), monthCovered: currentMonthLabel(), method: 'pago_movil_bdv', status: 'confirmado', bdvResponseCode: '00', bdvConciliationId: 'BDV-DEMO-20261219-901844-219', bdvMode: 'demo', notes: 'Conciliado en demo BDV', createdBy: 'demo_admin_uid' },
    { id: 'demo_pay_3', clientId: 'demo_cli_7', clientName: 'Ricardo Peña', cedula: 'J-40912834-5', reference: '90218477', originBank: '0102 - Banco de Venezuela', payerPhone: '0412-9013482', payerCedula: 'J-40912834-5', amountUsd: 55, amountBs: Number((55 * bcvRate).toFixed(2)), bcvRate, paymentDate: fmt(-5), monthCovered: currentMonthLabel(), method: 'transferencia_bdv', status: 'confirmado', bdvResponseCode: '00', bdvConciliationId: 'BDV-DEMO-20261223-218477-804', bdvMode: 'demo', notes: 'Conciliado en demo BDV', createdBy: 'demo_admin_uid' },
  ];

  const incomes: IncomeEntry[] = [
    { id: 'demo_inc_1', description: 'Lote cobranzas mensualidades — Octubre', category: 'mensualidad', amountUsd: 4250, amountBs: Number((4250 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(2, 18), clientName: 'Cartera Fibrapin', method: 'pago_movil_bdv', createdBy: 'demo_admin_uid' },
    { id: 'demo_inc_2', description: 'Instalaciones nuevas — Octubre', category: 'instalacion', amountUsd: 640, amountBs: Number((640 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(2, 24), clientName: 'Cartera Fibrapin', method: 'transferencia_bdv', createdBy: 'demo_admin_uid' },
    { id: 'demo_inc_3', description: 'Lote cobranzas mensualidades — Noviembre', category: 'mensualidad', amountUsd: 4680, amountBs: Number((4680 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(1, 15), clientName: 'Cartera Fibrapin', method: 'pago_movil_bdv', createdBy: 'demo_admin_uid' },
    { id: 'demo_inc_4', description: 'Venta de routers WiFi 6 — Noviembre', category: 'equipo_router', amountUsd: 520, amountBs: Number((520 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(1, 22), clientName: 'Cartera Fibrapin', method: 'efectivo_usd', createdBy: 'demo_admin_uid' },
    { id: 'demo_inc_5', description: `Mensualidad ${currentMonthLabel()} — Cobros BDV`, category: 'mensualidad', amountUsd: 5120, amountBs: Number((5120 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(0, 10), clientName: 'Cartera Fibrapin', method: 'pago_movil_bdv', createdBy: 'demo_admin_uid' },
    { id: 'demo_inc_6', description: 'Instalaciones nuevas y reconexiones', category: 'instalacion', amountUsd: 780, amountBs: Number((780 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(0, 14), clientName: 'Cartera Fibrapin', method: 'transferencia_bdv', createdBy: 'demo_admin_uid' },
  ];

  const expenses: ExpenseEntry[] = [
    { id: 'demo_exp_1', description: 'Enlace troncal dedicado 10 Gbps — Carrier', category: 'enlace_troncal', amountUsd: 1650, amountBs: Number((1650 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(2, 10), vendor: 'NetCarrier VE', paymentMethod: 'transferencia_bdv', receiptRef: 'FAC-2901', createdBy: 'demo_admin_uid' },
    { id: 'demo_exp_2', description: 'Nómina cuadrilla técnica y soporte', category: 'nomina', amountUsd: 1480, amountBs: Number((1480 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(2, 28), vendor: 'Equipo Fibrapin', paymentMethod: 'pago_movil_bdv', receiptRef: 'NOM-10', createdBy: 'demo_admin_uid' },
    { id: 'demo_exp_3', description: 'Enlace troncal dedicado 10 Gbps — Carrier', category: 'enlace_troncal', amountUsd: 1650, amountBs: Number((1650 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(1, 10), vendor: 'NetCarrier VE', paymentMethod: 'transferencia_bdv', receiptRef: 'FAC-3018', createdBy: 'demo_admin_uid' },
    { id: 'demo_exp_4', description: 'Compra bobinas fibra drop y cajas NAP', category: 'fibra_materiales', amountUsd: 920, amountBs: Number((920 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(1, 19), vendor: 'Distribuidora Óptica C.A.', paymentMethod: 'efectivo_usd', receiptRef: 'FAC-881', createdBy: 'demo_admin_uid' },
    { id: 'demo_exp_5', description: 'Enlace troncal + energía nodo central', category: 'enlace_troncal', amountUsd: 1890, amountBs: Number((1890 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(0, 8), vendor: 'NetCarrier VE', paymentMethod: 'transferencia_bdv', receiptRef: 'FAC-3144', createdBy: 'demo_admin_uid' },
    { id: 'demo_exp_6', description: 'Compra 30 equipos ONT GPON Dual Band', category: 'equipos_ont', amountUsd: 840, amountBs: Number((840 * bcvRate).toFixed(2)), bcvRate, date: monthOffsetIso(0, 12), vendor: 'TechImport Caracas', paymentMethod: 'zelle', receiptRef: 'INV-4490', createdBy: 'demo_admin_uid' },
  ];

  return {
    settings: {
      companyName: 'Fibrapin',
      rif: 'J-50123456-7',
      bcvRate,
      billingDayGrace: 5,
      bdvDemoMode: true,
      bdvMerchantCode: 'FIBRAPIN-DEMO-001',
      bdvPhone: '0414-0000000',
      bdvAccountMasked: '0102-****-****-4821',
    },
    plans,
    clients,
    payments,
    orders,
    incomes,
    expenses,
    users: [DEMO_USERS.demoadmin.profile, DEMO_USERS.demotec.profile],
  };
}

let memoryCache: DemoDatabase | null = null;
let uidSeq = 0;

function ensureUniqueIds<T extends { id: string }>(items: T[], prefix: string): { items: T[]; changed: boolean } {
  const seen = new Set<string>();
  let changed = false;
  const fixed = items.map((item) => {
    if (!item.id || seen.has(item.id)) {
      changed = true;
      const newId = demoUid(prefix);
      seen.add(newId);
      return { ...item, id: newId };
    }
    seen.add(item.id);
    return item;
  });
  return { items: fixed, changed };
}

export function loadDemoDb(): DemoDatabase {
  if (memoryCache) return memoryCache;
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoDatabase;
      if (parsed && Array.isArray(parsed.clients) && Array.isArray(parsed.orders)) {
        const cli = ensureUniqueIds(parsed.clients, 'demo_cli');
        const pay = ensureUniqueIds(Array.isArray(parsed.payments) ? parsed.payments : [], 'demo_pay');
        const ord = ensureUniqueIds(parsed.orders, 'demo_ord');
        const inc = ensureUniqueIds(Array.isArray(parsed.incomes) ? parsed.incomes : [], 'demo_inc');
        const exp = ensureUniqueIds(Array.isArray(parsed.expenses) ? parsed.expenses : [], 'demo_exp');
        const pln = ensureUniqueIds(Array.isArray(parsed.plans) ? parsed.plans : [], 'demo_plan');
        const repaired: DemoDatabase = {
          ...parsed,
          clients: cli.items,
          payments: pay.items,
          orders: ord.items,
          incomes: inc.items,
          expenses: exp.items,
          plans: pln.items,
        };
        if (cli.changed || pay.changed || ord.changed || inc.changed || exp.changed || pln.changed) {
          saveDemoDb(repaired);
        } else {
          memoryCache = repaired;
        }
        return repaired;
      }
    }
  } catch {
    // Fallback to fresh data
  }
  const fresh = buildInitialDemoData();
  saveDemoDb(fresh);
  return fresh;
}

export function invalidateDemoMemoryCache(): void {
  memoryCache = null;
}

export function saveDemoDb(db: DemoDatabase): void {
  memoryCache = db;
  try {
    localStorage.setItem(DATA_KEY, JSON.stringify(db));
  } catch {
    // Keep in memory if localStorage quota is reached
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DEMO_DB_UPDATED_EVENT));
  }
}

export function resetDemoDb(): DemoDatabase {
  const fresh = buildInitialDemoData();
  saveDemoDb(fresh);
  return fresh;
}

const FIRESTORE_SEED_RE = /^(client|order|payment|income|expense|plan)_seed_\d+$/;
const DEMO_SEED_RE = /^demo_(cli|ord|pay|inc|exp|plan)_\d{1,2}$/;

export function isSeededRecordId(id: string): boolean {
  return FIRESTORE_SEED_RE.test(id) || DEMO_SEED_RE.test(id);
}

export function clearDemoDatabase(options: { demoOnly: boolean; keepPlans: boolean }): {
  removedCount: number;
  db: DemoDatabase;
} {
  const current = loadDemoDb();
  const filterOut = <T extends { id: string }>(arr: T[]) =>
    options.demoOnly ? arr.filter((item) => !isSeededRecordId(item.id)) : [];

  const nextClients = filterOut(current.clients);
  const nextPayments = filterOut(current.payments);
  const nextOrders = filterOut(current.orders);
  const nextIncomes = filterOut(current.incomes);
  const nextExpenses = filterOut(current.expenses);
  const nextPlans = options.keepPlans ? [...current.plans] : filterOut(current.plans);

  const removedCount =
    (current.clients.length - nextClients.length) +
    (current.payments.length - nextPayments.length) +
    (current.orders.length - nextOrders.length) +
    (current.incomes.length - nextIncomes.length) +
    (current.expenses.length - nextExpenses.length) +
    (current.plans.length - nextPlans.length);

  const nextDb: DemoDatabase = {
    ...current,
    clients: nextClients,
    payments: nextPayments,
    orders: nextOrders,
    incomes: nextIncomes,
    expenses: nextExpenses,
    plans: nextPlans,
  };
  saveDemoDb(nextDb);
  return { removedCount, db: nextDb };
}

export function demoUid(prefix: string): string {
  uidSeq += 1;
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.floor(100000 + Math.random() * 899999).toString(36);
  return `${prefix}_${Date.now()}_${uidSeq}_${rand}`;
}

export function extendClientCutoffDemo(client: ClientRecord, paymentDate: string): string {
  const baseDate = client.cutoffDate >= todayIso() ? client.cutoffDate : paymentDate;
  return addOneMonth(baseDate);
}
