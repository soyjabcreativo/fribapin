import crypto from 'crypto';
import { asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import * as schema from './schema.ts';

export type UserRole = 'admin' | 'tecnico';
export type ClientStatus = 'activo' | 'por_vencer' | 'suspendido';
export type PaymentMethod = 'pago_movil_bdv' | 'transferencia_bdv' | 'efectivo_usd' | 'zelle';
export type PaymentStatus = 'confirmado' | 'pendiente' | 'rechazado';
export type OrderStatus = 'disponible' | 'en_progreso' | 'completada' | 'cancelada';

export interface PgUserProfile {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  zone?: string;
}

export const BOOTSTRAP_ADMIN_EMAIL = 'jabcreativo@gmail.com';

const VALID_CLIENT_STATUSES = new Set<string>(['activo', 'por_vencer', 'suspendido']);
const VALID_PAYMENT_METHODS = new Set<string>([
  'pago_movil_bdv',
  'transferencia_bdv',
  'efectivo_usd',
  'zelle',
]);
const VALID_PAYMENT_STATUSES = new Set<string>(['confirmado', 'pendiente', 'rechazado']);
const VALID_INCOME_CATEGORIES = new Set<string>([
  'mensualidad',
  'instalacion',
  'equipo_router',
  'reconexion',
  'otros',
]);
const VALID_EXPENSE_CATEGORIES = new Set<string>([
  'nomina',
  'enlace_troncal',
  'equipos_ont',
  'fibra_materiales',
  'transporte',
  'servicios',
  'impuestos',
  'otros',
]);

const SEED_ID_RE =
  /^(client|order|payment|income|expense|plan)_seed_\d+$|^demo_(cli|ord|pay|inc|exp|plan)_\d{1,2}$/;

function isSeededId(id: string): boolean {
  return SEED_ID_RE.test(id);
}

function cleanStr(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .trim()
    .slice(0, maxLen);
}

function safeNum(val: unknown, fallback = 0, min = 0, max = 1_000_000_000): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function safeDateIso(val: unknown, fallback?: string): string {
  const s = String(val ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return fallback !== undefined ? fallback : todayIso();
}

function currentMonthLabel(): string {
  return new Intl.DateTimeFormat('es-VE', { month: 'long', year: 'numeric' }).format(new Date());
}

function addOneMonth(dateIso: string): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateIso) ? new Date(`${dateIso}T12:00:00`) : new Date();
  const day = base.getDate();
  base.setMonth(base.getMonth() + 1);
  if (base.getDate() !== day) base.setDate(0);
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, '0');
  const d = String(base.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function computeClientStatus(cutoffDate: string, warnDays = 5): ClientStatus {
  const today = new Date(`${todayIso()}T00:00:00`).getTime();
  const cutoff = new Date(`${cutoffDate}T00:00:00`).getTime();
  if (Number.isNaN(cutoff)) return 'activo';
  const diffDays = Math.round((cutoff - today) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'suspendido';
  if (diffDays <= warnDays) return 'por_vencer';
  return 'activo';
}

let idCounter = 0;
function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now()}_${idCounter}_${crypto.randomBytes(4).toString('hex')}`;
}

function wrapDbError(context: string, error: unknown): never {
  console.error(`[PostgreSQL Error: ${context}]`, error);
  throw new Error(`No se pudo completar la operación (${context}).`, { cause: error });
}

async function ensureDefaultSettingsRow(): Promise<void> {
  await db
    .insert(schema.settings)
    .values({
      id: 1,
      companyName: 'Fibrapin',
      rif: 'J-50123456-7',
      bcvRate: 949.22,
      billingDayGrace: 5,
      bdvDemoMode: true,
      bdvMerchantCode: 'FIBRAPIN-DEMO-001',
      bdvPhone: '0414-0000000',
      bdvAccountMasked: '0102-****-****-4821',
    })
    .onConflictDoNothing({ target: schema.settings.id });
}

export async function syncFirebaseUser(params: {
  uid: string;
  email: string;
  displayName?: string;
  emailVerified?: boolean;
}): Promise<PgUserProfile> {
  try {
    const cleanUid = cleanStr(params.uid, 128);
    const cleanEmail = cleanStr(params.email, 160);
    const cleanName = cleanStr(params.displayName || cleanEmail.split('@')[0], 120) || 'Usuario';
    const isBootstrap =
      Boolean(params.emailVerified) &&
      cleanEmail.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();

    const [row] = await db
      .insert(schema.users)
      .values({
        uid: cleanUid,
        email: cleanEmail,
        displayName: cleanName,
        role: isBootstrap ? 'admin' : 'tecnico',
        zone: isBootstrap ? 'Todas' : '',
      })
      .onConflictDoUpdate({
        target: schema.users.uid,
        set: {
          email: cleanEmail,
          displayName: cleanName,
          updatedAt: new Date(),
          ...(isBootstrap ? { role: 'admin' } : {}),
        },
      })
      .returning();

    await ensureDefaultSettingsRow();

    const [seedMeta] = await db
      .select()
      .from(schema.meta)
      .where(eq(schema.meta.key, 'demo_seeded'))
      .limit(1);

    if (!seedMeta) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.clients);
      if (count === 0) {
        await seedPgDemoRecords(cleanUid, 949.22);
      }
    }

    return {
      uid: row.uid,
      displayName: row.displayName,
      email: row.email,
      role: row.role === 'admin' ? 'admin' : 'tecnico',
      zone: row.zone || undefined,
    };
  } catch (error) {
    wrapDbError('syncFirebaseUser', error);
  }
}

export async function getUserRoleByUid(uid: string): Promise<PgUserProfile | null> {
  try {
    const [row] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.uid, cleanStr(uid, 128)))
      .limit(1);
    if (!row) return null;
    return {
      uid: row.uid,
      displayName: row.displayName,
      email: row.email,
      role: row.role === 'admin' ? 'admin' : 'tecnico',
      zone: row.zone || undefined,
    };
  } catch (error) {
    wrapDbError('getUserRoleByUid', error);
  }
}

export async function getPgSettings() {
  try {
    await ensureDefaultSettingsRow();
    const [row] = await db.select().from(schema.settings).where(eq(schema.settings.id, 1)).limit(1);
    return {
      companyName: row?.companyName || 'Fibrapin',
      rif: row?.rif || '',
      bcvRate: Number(row?.bcvRate) || 949.22,
      billingDayGrace: Number(row?.billingDayGrace ?? 5),
      bdvDemoMode: typeof row?.bdvDemoMode === 'boolean' ? row.bdvDemoMode : true,
      bdvMerchantCode: row?.bdvMerchantCode || '',
      bdvPhone: row?.bdvPhone || '',
      bdvAccountMasked: row?.bdvAccountMasked || '',
    };
  } catch (error) {
    wrapDbError('getPgSettings', error);
  }
}

export async function updatePgSettings(input: Record<string, unknown>): Promise<void> {
  try {
    const values = {
      id: 1,
      companyName: cleanStr(input.companyName, 80) || 'Fibrapin',
      rif: cleanStr(input.rif, 30),
      bcvRate: safeNum(input.bcvRate, 949.22, 0.01, 10_000_000),
      billingDayGrace: Math.round(safeNum(input.billingDayGrace, 5, 0, 31)),
      bdvDemoMode: input.bdvDemoMode === false ? false : true,
      bdvMerchantCode: cleanStr(input.bdvMerchantCode, 40),
      bdvPhone: cleanStr(input.bdvPhone, 24),
      bdvAccountMasked: cleanStr(input.bdvAccountMasked, 40),
      updatedAt: new Date(),
    };
    await db
      .insert(schema.settings)
      .values(values)
      .onConflictDoUpdate({
        target: schema.settings.id,
        set: {
          companyName: values.companyName,
          rif: values.rif,
          bcvRate: values.bcvRate,
          billingDayGrace: values.billingDayGrace,
          bdvDemoMode: values.bdvDemoMode,
          bdvMerchantCode: values.bdvMerchantCode,
          bdvPhone: values.bdvPhone,
          bdvAccountMasked: values.bdvAccountMasked,
          updatedAt: values.updatedAt,
        },
      });
  } catch (error) {
    wrapDbError('updatePgSettings', error);
  }
}

export async function listPgPlans(activeOnly = false) {
  try {
    const rows = activeOnly
      ? await db
          .select()
          .from(schema.plans)
          .where(eq(schema.plans.active, true))
          .orderBy(asc(schema.plans.speedMbps))
      : await db.select().from(schema.plans).orderBy(asc(schema.plans.speedMbps));

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      speedMbps: Number(r.speedMbps) || 0,
      monthlyFeeUsd: Number(r.monthlyFeeUsd) || 0,
      description: r.description || '',
      active: Boolean(r.active),
    }));
  } catch (error) {
    wrapDbError('listPgPlans', error);
  }
}

export async function upsertPgPlan(input: Record<string, unknown>, existingId?: string): Promise<string> {
  try {
    const id = existingId ? cleanStr(existingId, 120) : makeId('plan');
    const values = {
      name: cleanStr(input.name, 80),
      speedMbps: safeNum(input.speedMbps, 100, 1, 100_000),
      monthlyFeeUsd: safeNum(input.monthlyFeeUsd, 20, 1, 100_000),
      description: cleanStr(input.description, 200),
      active: input.active === false ? false : true,
    };

    if (existingId) {
      await db.update(schema.plans).set(values).where(eq(schema.plans.id, id));
    } else {
      await db.insert(schema.plans).values({ id, ...values });
    }
    return id;
  } catch (error) {
    wrapDbError('upsertPgPlan', error);
  }
}

export async function listPgClients(maxCount = 5000) {
  try {
    const lim = Math.min(10000, Math.max(1, Math.round(safeNum(maxCount, 5000, 1, 10000))));
    const [rows, settingsRow] = await Promise.all([
      db.select().from(schema.clients).orderBy(asc(schema.clients.cutoffDate)).limit(lim),
      getPgSettings(),
    ]);
    const warnDays = Math.min(15, Math.max(1, settingsRow.billingDayGrace || 5));

    return rows.map((r) => {
      const cutoffDate = r.cutoffDate || todayIso();
      return {
        id: r.id,
        firstName: r.firstName || '',
        lastName: r.lastName || '',
        cedula: r.cedula || '',
        address: r.address || '',
        state: r.state || 'Delta Amacuro',
        municipality: r.municipality || '',
        city: r.city || '',
        parish: r.parish || '',
        sector: r.sector || '',
        zone: r.zone || '',
        phone: r.phone || '',
        email: r.email || '',
        planName: r.planName || '',
        planSpeedMbps: Number(r.planSpeedMbps) || 0,
        monthlyFeeUsd: Number(r.monthlyFeeUsd) || 0,
        installationDate: r.installationDate || todayIso(),
        cutoffDate,
        status: computeClientStatus(cutoffDate, warnDays),
        lastPaymentDate: r.lastPaymentDate || '',
        createdBy: r.createdBy || '',
      };
    });
  } catch (error) {
    wrapDbError('listPgClients', error);
  }
}

export async function upsertPgClient(
  input: Record<string, unknown>,
  uid: string,
  existingId?: string
): Promise<string> {
  try {
    const now = new Date();
    const id = existingId ? cleanStr(existingId, 120) : makeId('cli');
    const cutoffDate = safeDateIso(input.cutoffDate);
    const rawStatus = cleanStr(input.status, 24);
    const status: ClientStatus = VALID_CLIENT_STATUSES.has(rawStatus)
      ? (rawStatus as ClientStatus)
      : computeClientStatus(cutoffDate);

    const payload = {
      firstName: cleanStr(input.firstName, 80) || 'Cliente',
      lastName: cleanStr(input.lastName, 80),
      cedula: cleanStr(input.cedula, 24).toUpperCase(),
      address: cleanStr(input.address, 240),
      state: cleanStr(input.state || 'Delta Amacuro', 80),
      municipality: cleanStr(input.municipality, 80),
      city: cleanStr(input.city, 80),
      parish: cleanStr(input.parish, 100),
      sector: cleanStr(input.sector, 100),
      zone: cleanStr(input.zone || input.sector, 100),
      phone: cleanStr(input.phone, 32),
      email: cleanStr(input.email, 140),
      planName: cleanStr(input.planName, 80),
      planSpeedMbps: safeNum(input.planSpeedMbps, 0, 0, 100_000),
      monthlyFeeUsd: safeNum(input.monthlyFeeUsd, 0, 0, 100_000),
      installationDate: safeDateIso(input.installationDate),
      cutoffDate,
      status,
      lastPaymentDate: safeDateIso(input.lastPaymentDate, ''),
      updatedAt: now,
    };

    if (existingId) {
      await db.update(schema.clients).set(payload).where(eq(schema.clients.id, id));
    } else {
      await db.insert(schema.clients).values({
        id,
        ...payload,
        createdBy: uid,
        createdAt: now,
      });
    }
    return id;
  } catch (error) {
    wrapDbError('upsertPgClient', error);
  }
}

export async function deletePgClient(clientId: string): Promise<boolean> {
  try {
    const deleted = await db
      .delete(schema.clients)
      .where(eq(schema.clients.id, cleanStr(clientId, 120)))
      .returning({ id: schema.clients.id });
    return deleted.length > 0;
  } catch (error) {
    wrapDbError('deletePgClient', error);
  }
}

export async function bulkImportPgClients(
  rows: Record<string, unknown>[],
  uid: string
): Promise<number> {
  try {
    const now = new Date();
    const values = rows.map((row) => {
      const cutoffDate = safeDateIso(row.cutoffDate);
      const rawStatus = cleanStr(row.status, 24);
      const status: ClientStatus = VALID_CLIENT_STATUSES.has(rawStatus)
        ? (rawStatus as ClientStatus)
        : computeClientStatus(cutoffDate);
      return {
        id: makeId('cli'),
        firstName: cleanStr(row.firstName, 80) || 'Cliente',
        lastName: cleanStr(row.lastName, 80),
        cedula: cleanStr(row.cedula, 24).toUpperCase() || 'P-0000000',
        address: cleanStr(row.address, 240) || 'Delta Amacuro',
        state: cleanStr(row.state || 'Delta Amacuro', 80),
        municipality: cleanStr(row.municipality, 80),
        city: cleanStr(row.city, 80),
        parish: cleanStr(row.parish, 100),
        sector: cleanStr(row.sector, 100),
        zone: cleanStr(row.zone || row.sector, 100),
        phone: cleanStr(row.phone, 32) || '0000-0000000',
        email: cleanStr(row.email, 140),
        planName: cleanStr(row.planName, 80) || 'Fibra Hogar',
        planSpeedMbps: safeNum(row.planSpeedMbps, 0, 0, 100_000),
        monthlyFeeUsd: safeNum(row.monthlyFeeUsd, 0, 0, 100_000),
        installationDate: safeDateIso(row.installationDate),
        cutoffDate,
        status,
        lastPaymentDate: '',
        createdBy: uid,
        createdAt: now,
        updatedAt: now,
      };
    });

    await db.transaction(async (tx) => {
      const SUB_CHUNK = 200;
      for (let i = 0; i < values.length; i += SUB_CHUNK) {
        await tx.insert(schema.clients).values(values.slice(i, i + SUB_CHUNK));
      }
    });

    return values.length;
  } catch (error) {
    wrapDbError('bulkImportPgClients', error);
  }
}

export async function bulkImportPgLegacyCsv(
  payload: {
    newClients: Record<string, unknown>[];
    existingMatches: Record<string, unknown>[];
    payments: Record<string, unknown>[];
  },
  uid: string,
  bcvRate: number,
  includeIncomes: boolean
): Promise<{
  clientsCreated: number;
  clientsUpdated: number;
  paymentsCreated: number;
  clientIdMap: Record<string, string>;
}> {
  try {
    const safeRate = safeNum(bcvRate, 949.22, 0.01, 10_000_000);
    const now = new Date();

    return await db.transaction(async (tx) => {
      const clientIdMap = new Map<string, string>();
      const clientCedulaMap = new Map<string, string>();
      let clientsUpdated = 0;

      const newClientRows = payload.newClients.map((c) => {
        const id = makeId('cli');
        const clientKey = cleanStr(c.clientKey, 200);
        const cedula = cleanStr(c.cedula, 24).toUpperCase() || 'P-0000000';
        if (clientKey) {
          clientIdMap.set(clientKey, id);
          clientCedulaMap.set(clientKey, cedula);
        }
        const cutoffDate = safeDateIso(c.cutoffDate);
        const rawStatus = cleanStr(c.status, 24);
        const status: ClientStatus = VALID_CLIENT_STATUSES.has(rawStatus)
          ? (rawStatus as ClientStatus)
          : computeClientStatus(cutoffDate);
        const sector = cleanStr(c.sector, 100);

        return {
          id,
          firstName: cleanStr(c.firstName, 80) || 'Cliente',
          lastName: cleanStr(c.lastName, 80),
          cedula,
          address: cleanStr(c.address, 240) || 'Delta Amacuro',
          state: 'Delta Amacuro',
          municipality: 'Tucupita',
          city: 'Tucupita',
          parish: '',
          sector,
          zone: sector,
          phone: cleanStr(c.phone, 32) || '0000-0000000',
          email: '',
          planName: cleanStr(c.planName, 80) || 'Fibra Hogar',
          planSpeedMbps: safeNum(c.planSpeedMbps, 0, 0, 100_000),
          monthlyFeeUsd: safeNum(c.monthlyFeeUsd, 0, 0, 100_000),
          installationDate: safeDateIso(c.installationDate),
          cutoffDate,
          status,
          lastPaymentDate: safeDateIso(c.lastPaymentDate, ''),
          createdBy: uid,
          createdAt: now,
          updatedAt: now,
        };
      });

      const SUB_CHUNK = 200;
      for (let i = 0; i < newClientRows.length; i += SUB_CHUNK) {
        await tx.insert(schema.clients).values(newClientRows.slice(i, i + SUB_CHUNK));
      }

      for (const m of payload.existingMatches) {
        const existingId = cleanStr(m.existingClientId, 120);
        if (!existingId) continue;
        const clientKey = cleanStr(m.clientKey, 200);
        const cedula = cleanStr(m.cedula, 24).toUpperCase() || 'P-0000000';
        if (clientKey) {
          clientIdMap.set(clientKey, existingId);
          clientCedulaMap.set(clientKey, cedula);
        }
        const cutoffDate = safeDateIso(m.cutoffDate);
        const rawStatus = cleanStr(m.status, 24);
        const status: ClientStatus = VALID_CLIENT_STATUSES.has(rawStatus)
          ? (rawStatus as ClientStatus)
          : computeClientStatus(cutoffDate);
        const sector = cleanStr(m.sector, 100);

        const updated = await tx
          .update(schema.clients)
          .set({
            cutoffDate,
            lastPaymentDate: safeDateIso(m.lastPaymentDate, ''),
            status,
            sector: sql`CASE WHEN ${schema.clients.sector} = '' THEN ${sector} ELSE ${schema.clients.sector} END`,
            zone: sql`CASE WHEN ${schema.clients.zone} = '' THEN ${sector} ELSE ${schema.clients.zone} END`,
            updatedAt: now,
          })
          .where(eq(schema.clients.id, existingId))
          .returning({ id: schema.clients.id });

        if (updated.length > 0) clientsUpdated += 1;
      }

      const paymentRows: (typeof schema.payments.$inferInsert)[] = [];
      const incomeRows: (typeof schema.incomes.$inferInsert)[] = [];

      for (const p of payload.payments) {
        const clientKey = cleanStr(p.clientKey, 200);
        const clientId =
          cleanStr(p.existingClientId, 120) || clientIdMap.get(clientKey) || makeId('cli');
        const cedula =
          cleanStr(p.cedula, 24).toUpperCase() || clientCedulaMap.get(clientKey) || 'P-0000000';
        const amountUsd = Number(safeNum(p.amountUsd, 0, 0, 10_000_000).toFixed(2));
        const amountBs = Number((amountUsd * safeRate).toFixed(2));
        const paymentDate = safeDateIso(p.paymentDate);
        const fullName = cleanStr(p.fullName, 160) || 'Cliente';
        const monthCovered = cleanStr(p.monthCovered, 40) || 'Mensualidad';
        const rawMethod = cleanStr(p.rawMethod, 80);
        const method: PaymentMethod = VALID_PAYMENT_METHODS.has(String(p.method))
          ? (String(p.method) as PaymentMethod)
          : 'efectivo_usd';
        const originBank =
          method === 'pago_movil_bdv' || method === 'transferencia_bdv'
            ? 'Sistema anterior (CSV)'
            : rawMethod;
        const paymentId = makeId('pay');

        paymentRows.push({
          id: paymentId,
          clientId,
          clientName: fullName,
          cedula,
          reference: cleanStr(p.reference, 40) || `MIG-${paymentDate.replace(/-/g, '')}`,
          originBank,
          payerPhone: cleanStr(p.phone, 32),
          payerCedula: cedula,
          amountBs,
          amountUsd,
          bcvRate: safeRate,
          paymentDate,
          monthCovered,
          method,
          status: 'confirmado',
          bdvResponseCode: 'CSV',
          bdvConciliationId: '',
          bdvMode: 'demo',
          notes: cleanStr(`Importado CSV anterior · ${rawMethod}`, 240),
          createdBy: uid,
          createdAt: now,
        });

        if (includeIncomes) {
          incomeRows.push({
            id: makeId('inc'),
            description: cleanStr(`Mensualidad ${monthCovered} — ${fullName}`, 200),
            category: 'mensualidad',
            amountUsd,
            amountBs,
            bcvRate: safeRate,
            date: paymentDate,
            paymentId,
            clientName: fullName,
            method,
            createdBy: uid,
            createdAt: now,
          });
        }
      }

      for (let i = 0; i < paymentRows.length; i += SUB_CHUNK) {
        await tx.insert(schema.payments).values(paymentRows.slice(i, i + SUB_CHUNK));
      }
      for (let i = 0; i < incomeRows.length; i += SUB_CHUNK) {
        await tx.insert(schema.incomes).values(incomeRows.slice(i, i + SUB_CHUNK));
      }

      return {
        clientsCreated: newClientRows.length,
        clientsUpdated,
        paymentsCreated: paymentRows.length,
        clientIdMap: Object.fromEntries(clientIdMap.entries()),
      };
    });
  } catch (error) {
    wrapDbError('bulkImportPgLegacyCsv', error);
  }
}

export async function listPgPayments(maxCount = 2000) {
  try {
    const lim = Math.min(10000, Math.max(1, Math.round(safeNum(maxCount, 2000, 1, 10000))));
    const rows = await db
      .select()
      .from(schema.payments)
      .orderBy(desc(schema.payments.paymentDate), desc(schema.payments.createdAt))
      .limit(lim);

    return rows.map((r) => ({
      id: r.id,
      clientId: r.clientId || '',
      clientName: r.clientName || '',
      cedula: r.cedula || '',
      reference: r.reference || '',
      originBank: r.originBank || '',
      payerPhone: r.payerPhone || '',
      payerCedula: r.payerCedula || '',
      amountBs: Number(r.amountBs) || 0,
      amountUsd: Number(r.amountUsd) || 0,
      bcvRate: Number(r.bcvRate) || 1,
      paymentDate: r.paymentDate || todayIso(),
      monthCovered: r.monthCovered || '',
      method: (VALID_PAYMENT_METHODS.has(r.method) ? r.method : 'pago_movil_bdv') as PaymentMethod,
      status: (VALID_PAYMENT_STATUSES.has(r.status) ? r.status : 'confirmado') as PaymentStatus,
      bdvResponseCode: r.bdvResponseCode || '',
      bdvConciliationId: r.bdvConciliationId || '',
      bdvMode: (r.bdvMode === 'produccion' ? 'produccion' : 'demo') as 'demo' | 'produccion',
      notes: r.notes || '',
      createdBy: r.createdBy || '',
    }));
  } catch (error) {
    wrapDbError('listPgPayments', error);
  }
}

export async function recordPgPaymentAtomic(
  input: Record<string, unknown>,
  uid: string
): Promise<string> {
  try {
    const clientId = cleanStr(input.clientId, 120);
    const [clientRow] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.id, clientId))
      .limit(1);

    if (!clientRow) {
      throw Object.assign(new Error('Cliente no encontrado.'), { isClientError: true });
    }

    const method: PaymentMethod = VALID_PAYMENT_METHODS.has(String(input.method))
      ? (String(input.method) as PaymentMethod)
      : 'pago_movil_bdv';
    const status: PaymentStatus = VALID_PAYMENT_STATUSES.has(String(input.status))
      ? (String(input.status) as PaymentStatus)
      : 'confirmado';
    const amountUsd = Number(safeNum(input.amountUsd, 0, 0, 10_000_000).toFixed(2));
    const amountBs = Number(safeNum(input.amountBs, 0, 0, 1_000_000_000).toFixed(2));
    const bcvRate = safeNum(input.bcvRate, 949.22, 0.01, 10_000_000);
    const paymentDate = safeDateIso(input.paymentDate);
    const monthCovered = cleanStr(input.monthCovered, 40) || currentMonthLabel();
    const clientName = `${clientRow.firstName || ''} ${clientRow.lastName || ''}`.trim();
    const paymentId = makeId('pay');
    const now = new Date();

    await db.transaction(async (tx) => {
      await tx.insert(schema.payments).values({
        id: paymentId,
        clientId,
        clientName: cleanStr(clientName, 160),
        cedula: cleanStr(clientRow.cedula, 24),
        reference: cleanStr(input.reference, 40),
        originBank: cleanStr(input.originBank, 80),
        payerPhone: cleanStr(input.payerPhone, 32),
        payerCedula: cleanStr(input.payerCedula, 24),
        amountBs,
        amountUsd,
        bcvRate,
        paymentDate,
        monthCovered,
        method,
        status,
        bdvResponseCode: cleanStr(input.bdvResponseCode, 20),
        bdvConciliationId: cleanStr(input.bdvConciliationId, 80),
        bdvMode: 'demo',
        notes: cleanStr(input.notes, 240),
        createdBy: uid,
        createdAt: now,
      });

      if (status === 'confirmado') {
        const currentCutoff = clientRow.cutoffDate || todayIso();
        const baseDate = currentCutoff >= todayIso() ? currentCutoff : paymentDate;
        const newCutoff = addOneMonth(baseDate);

        await tx
          .update(schema.clients)
          .set({
            cutoffDate: newCutoff,
            status: 'activo',
            lastPaymentDate: paymentDate,
            updatedAt: now,
          })
          .where(eq(schema.clients.id, clientId));

        await tx.insert(schema.incomes).values({
          id: makeId('inc'),
          description: cleanStr(`Mensualidad ${monthCovered} — ${clientName}`, 200),
          category: 'mensualidad',
          amountUsd,
          amountBs,
          bcvRate,
          date: paymentDate,
          paymentId,
          clientName: cleanStr(clientName, 160),
          method,
          createdBy: uid,
          createdAt: now,
        });
      }
    });

    return paymentId;
  } catch (error) {
    if ((error as { isClientError?: boolean })?.isClientError) {
      throw error;
    }
    wrapDbError('recordPgPaymentAtomic', error);
  }
}

export async function listPgInstallations(user: PgUserProfile, maxCount = 500) {
  try {
    const lim = Math.min(2000, Math.max(1, Math.round(safeNum(maxCount, 500, 1, 2000))));
    const rows =
      user.role === 'admin'
        ? await db
            .select()
            .from(schema.installations)
            .orderBy(desc(schema.installations.scheduledDate))
            .limit(lim)
        : await db
            .select()
            .from(schema.installations)
            .where(
              or(
                eq(schema.installations.status, 'disponible'),
                eq(schema.installations.assignedTechId, user.uid)
              )
            )
            .orderBy(desc(schema.installations.scheduledDate))
            .limit(lim);

    return rows.map((r) => ({
      id: r.id,
      clientName: r.clientName || '',
      cedula: r.cedula || '',
      phone: r.phone || '',
      address: r.address || '',
      zone: r.zone || '',
      planName: r.planName || '',
      planSpeedMbps: Number(r.planSpeedMbps) || 0,
      scheduledDate: r.scheduledDate || todayIso(),
      status: (r.status || 'disponible') as OrderStatus,
      assignedTechId: r.assignedTechId || '',
      assignedTechName: r.assignedTechName || '',
      notes: r.notes || '',
      ontSerial: r.ontSerial || '',
      powerDbm: r.powerDbm || '',
      completionNotes: r.completionNotes || '',
      createdBy: r.createdBy || '',
    }));
  } catch (error) {
    wrapDbError('listPgInstallations', error);
  }
}

export async function createPgInstallation(
  input: Record<string, unknown>,
  uid: string
): Promise<string> {
  try {
    const id = makeId('ord');
    const now = new Date();
    await db.insert(schema.installations).values({
      id,
      clientName: cleanStr(input.clientName, 160),
      cedula: cleanStr(input.cedula, 24).toUpperCase(),
      phone: cleanStr(input.phone, 32),
      address: cleanStr(input.address, 240),
      zone: cleanStr(input.zone, 100),
      planName: cleanStr(input.planName, 80),
      planSpeedMbps: safeNum(input.planSpeedMbps, 0, 0, 100_000),
      scheduledDate: safeDateIso(input.scheduledDate),
      status: 'disponible',
      assignedTechId: '',
      assignedTechName: '',
      notes: cleanStr(input.notes, 300),
      ontSerial: '',
      powerDbm: '',
      completionNotes: '',
      createdBy: uid,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  } catch (error) {
    wrapDbError('createPgInstallation', error);
  }
}

export async function claimPgInstallation(
  orderId: string,
  user: PgUserProfile
): Promise<'ok' | 'not_found' | 'forbidden'> {
  try {
    const id = cleanStr(orderId, 120);
    const [row] = await db
      .select({
        status: schema.installations.status,
        assignedTechId: schema.installations.assignedTechId,
      })
      .from(schema.installations)
      .where(eq(schema.installations.id, id))
      .limit(1);

    if (!row) return 'not_found';
    if (user.role !== 'admin' && row.status !== 'disponible' && row.assignedTechId !== user.uid) {
      return 'forbidden';
    }

    await db
      .update(schema.installations)
      .set({
        status: 'en_progreso',
        assignedTechId: user.uid,
        assignedTechName: cleanStr(user.displayName, 120),
        updatedAt: new Date(),
      })
      .where(eq(schema.installations.id, id));
    return 'ok';
  } catch (error) {
    wrapDbError('claimPgInstallation', error);
  }
}

export async function releasePgInstallation(
  orderId: string,
  user: PgUserProfile
): Promise<'ok' | 'not_found' | 'forbidden'> {
  try {
    const id = cleanStr(orderId, 120);
    const [row] = await db
      .select({ assignedTechId: schema.installations.assignedTechId })
      .from(schema.installations)
      .where(eq(schema.installations.id, id))
      .limit(1);

    if (!row) return 'not_found';
    if (user.role !== 'admin' && row.assignedTechId !== user.uid) {
      return 'forbidden';
    }

    await db
      .update(schema.installations)
      .set({
        status: 'disponible',
        assignedTechId: '',
        assignedTechName: '',
        updatedAt: new Date(),
      })
      .where(eq(schema.installations.id, id));
    return 'ok';
  } catch (error) {
    wrapDbError('releasePgInstallation', error);
  }
}

export async function completePgInstallation(
  orderId: string,
  input: Record<string, unknown>,
  user: PgUserProfile
): Promise<'ok' | 'not_found' | 'forbidden'> {
  try {
    const id = cleanStr(orderId, 120);
    const [row] = await db
      .select({ assignedTechId: schema.installations.assignedTechId })
      .from(schema.installations)
      .where(eq(schema.installations.id, id))
      .limit(1);

    if (!row) return 'not_found';
    if (user.role !== 'admin' && row.assignedTechId !== user.uid) {
      return 'forbidden';
    }

    await db
      .update(schema.installations)
      .set({
        status: 'completada',
        ontSerial: cleanStr(input.ontSerial, 64),
        powerDbm: cleanStr(input.powerDbm, 24),
        completionNotes: cleanStr(input.completionNotes, 300),
        updatedAt: new Date(),
      })
      .where(eq(schema.installations.id, id));
    return 'ok';
  } catch (error) {
    wrapDbError('completePgInstallation', error);
  }
}

export async function deletePgInstallation(orderId: string): Promise<boolean> {
  try {
    const deleted = await db
      .delete(schema.installations)
      .where(eq(schema.installations.id, cleanStr(orderId, 120)))
      .returning({ id: schema.installations.id });
    return deleted.length > 0;
  } catch (error) {
    wrapDbError('deletePgInstallation', error);
  }
}

export async function listPgIncomes(maxCount = 2000) {
  try {
    const lim = Math.min(10000, Math.max(1, Math.round(safeNum(maxCount, 2000, 1, 10000))));
    const rows = await db
      .select()
      .from(schema.incomes)
      .orderBy(desc(schema.incomes.date), desc(schema.incomes.createdAt))
      .limit(lim);

    return rows.map((r) => ({
      id: r.id,
      description: r.description || '',
      category: r.category || 'otros',
      amountUsd: Number(r.amountUsd) || 0,
      amountBs: Number(r.amountBs) || 0,
      bcvRate: Number(r.bcvRate) || 1,
      date: r.date || todayIso(),
      paymentId: r.paymentId || '',
      clientName: r.clientName || '',
      method: r.method || '',
      createdBy: r.createdBy || '',
    }));
  } catch (error) {
    wrapDbError('listPgIncomes', error);
  }
}

export async function createPgIncome(
  input: Record<string, unknown>,
  uid: string
): Promise<string> {
  try {
    const id = makeId('inc');
    const category = VALID_INCOME_CATEGORIES.has(String(input.category))
      ? String(input.category)
      : 'otros';
    await db.insert(schema.incomes).values({
      id,
      description: cleanStr(input.description, 200),
      category,
      amountUsd: Number(safeNum(input.amountUsd, 0, 0, 10_000_000).toFixed(2)),
      amountBs: Number(safeNum(input.amountBs, 0, 0, 1_000_000_000).toFixed(2)),
      bcvRate: safeNum(input.bcvRate, 949.22, 0.01, 10_000_000),
      date: safeDateIso(input.date),
      paymentId: '',
      clientName: cleanStr(input.clientName, 160),
      method: cleanStr(input.method, 40),
      createdBy: uid,
      createdAt: new Date(),
    });
    return id;
  } catch (error) {
    wrapDbError('createPgIncome', error);
  }
}

export async function deletePgIncome(id: string): Promise<boolean> {
  try {
    const deleted = await db
      .delete(schema.incomes)
      .where(eq(schema.incomes.id, cleanStr(id, 120)))
      .returning({ id: schema.incomes.id });
    return deleted.length > 0;
  } catch (error) {
    wrapDbError('deletePgIncome', error);
  }
}

export async function listPgExpenses(maxCount = 1000) {
  try {
    const lim = Math.min(10000, Math.max(1, Math.round(safeNum(maxCount, 1000, 1, 10000))));
    const rows = await db
      .select()
      .from(schema.expenses)
      .orderBy(desc(schema.expenses.date), desc(schema.expenses.createdAt))
      .limit(lim);

    return rows.map((r) => ({
      id: r.id,
      description: r.description || '',
      category: r.category || 'otros',
      amountUsd: Number(r.amountUsd) || 0,
      amountBs: Number(r.amountBs) || 0,
      bcvRate: Number(r.bcvRate) || 1,
      date: r.date || todayIso(),
      paymentMethod: r.paymentMethod || '',
      vendor: r.vendor || '',
      receiptRef: r.receiptRef || '',
      createdBy: r.createdBy || '',
    }));
  } catch (error) {
    wrapDbError('listPgExpenses', error);
  }
}

export async function createPgExpense(
  input: Record<string, unknown>,
  uid: string
): Promise<string> {
  try {
    const id = makeId('exp');
    const category = VALID_EXPENSE_CATEGORIES.has(String(input.category))
      ? String(input.category)
      : 'otros';
    await db.insert(schema.expenses).values({
      id,
      description: cleanStr(input.description, 200),
      category,
      amountUsd: Number(safeNum(input.amountUsd, 0, 0, 10_000_000).toFixed(2)),
      amountBs: Number(safeNum(input.amountBs, 0, 0, 1_000_000_000).toFixed(2)),
      bcvRate: safeNum(input.bcvRate, 949.22, 0.01, 10_000_000),
      date: safeDateIso(input.date),
      paymentMethod: cleanStr(input.paymentMethod, 40),
      vendor: cleanStr(input.vendor, 120),
      receiptRef: cleanStr(input.receiptRef, 60),
      createdBy: uid,
      createdAt: new Date(),
    });
    return id;
  } catch (error) {
    wrapDbError('createPgExpense', error);
  }
}

export async function deletePgExpense(id: string): Promise<boolean> {
  try {
    const deleted = await db
      .delete(schema.expenses)
      .where(eq(schema.expenses.id, cleanStr(id, 120)))
      .returning({ id: schema.expenses.id });
    return deleted.length > 0;
  } catch (error) {
    wrapDbError('deletePgExpense', error);
  }
}

export async function listPgUsers(): Promise<PgUserProfile[]> {
  try {
    const rows = await db.select().from(schema.users).orderBy(asc(schema.users.createdAt));
    return rows.map((r) => ({
      uid: r.uid,
      displayName: r.displayName,
      email: r.email,
      role: r.role === 'admin' ? 'admin' : 'tecnico',
      zone: r.zone || undefined,
    }));
  } catch (error) {
    wrapDbError('listPgUsers', error);
  }
}

export async function updatePgUserRole(targetUid: string, newRole: UserRole): Promise<boolean> {
  try {
    if (newRole !== 'admin' && newRole !== 'tecnico') return false;
    const updated = await db
      .update(schema.users)
      .set({ role: newRole, updatedAt: new Date() })
      .where(eq(schema.users.uid, cleanStr(targetUid, 128)))
      .returning({ uid: schema.users.uid });
    return updated.length > 0;
  } catch (error) {
    wrapDbError('updatePgUserRole', error);
  }
}

export async function clearPgData(options: {
  demoOnly: boolean;
  keepPlans: boolean;
}): Promise<number> {
  try {
    return await db.transaction(async (tx) => {
      let removed = 0;
      const targets = [
        schema.clients,
        schema.payments,
        schema.installations,
        schema.incomes,
        schema.expenses,
        ...(options.keepPlans ? [] : [schema.plans]),
      ];

      for (const tbl of targets) {
        if (!options.demoOnly) {
          const deleted = await tx.delete(tbl).returning({ id: tbl.id });
          removed += deleted.length;
        } else {
          const rows = await tx.select({ id: tbl.id }).from(tbl);
          const seedIds = rows.map((r) => r.id).filter(isSeededId);
          for (let i = 0; i < seedIds.length; i += 300) {
            const deleted = await tx
              .delete(tbl)
              .where(inArray(tbl.id, seedIds.slice(i, i + 300)))
              .returning({ id: tbl.id });
            removed += deleted.length;
          }
        }
      }

      await tx
        .insert(schema.meta)
        .values({ key: 'demo_seeded', value: 'cleared', updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.meta.key,
          set: { value: 'cleared', updatedAt: new Date() },
        });

      return removed;
    });
  } catch (error) {
    wrapDbError('clearPgData', error);
  }
}

export async function seedPgDemoRecords(uid: string, bcvRate = 949.22): Promise<void> {
  try {
    const now = new Date();
    const safeRate = safeNum(bcvRate, 949.22, 0.01, 10_000_000);
    const fmt = (offsetDays: number) => {
      const d = new Date(now);
      d.setDate(d.getDate() + offsetDays);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
    };
    const monthOffsetIso = (monthsAgo: number, day: number) => {
      const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, day);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
    };
    const monthLbl = currentMonthLabel();

    await db.transaction(async (tx) => {
      await tx
        .insert(schema.plans)
        .values([
          { id: 'demo_plan_1', name: 'Fibra Hogar 100 Mbps', speedMbps: 100, monthlyFeeUsd: 20, description: 'Navegación, streaming HD y teletrabajo.', active: true },
          { id: 'demo_plan_2', name: 'Fibra Familia 200 Mbps', speedMbps: 200, monthlyFeeUsd: 25, description: 'Plan recomendado para hogares conectados.', active: true },
          { id: 'demo_plan_3', name: 'Fibra Pro 300 Mbps', speedMbps: 300, monthlyFeeUsd: 35, description: 'Simétrico para gaming y oficinas pequeñas.', active: true },
          { id: 'demo_plan_4', name: 'Fibra Pyme 500 Mbps', speedMbps: 500, monthlyFeeUsd: 55, description: 'Prioridad empresarial y soporte dedicado.', active: true },
        ])
        .onConflictDoNothing({ target: schema.plans.id });

      await tx
        .insert(schema.clients)
        .values([
          { id: 'demo_cli_1', firstName: 'Alejandro', lastName: 'Rojas', cedula: 'V-18452310', address: 'Calle Bolívar, Edif. Delta Piso 2', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Tucupita', parish: 'San José', sector: 'Calle Bolívar', zone: 'Calle Bolívar', phone: '0414-2390145', email: 'alejandro.rojas@correo.com', planName: 'Fibra Familia 200 Mbps', planSpeedMbps: 200, monthlyFeeUsd: 25, installationDate: fmt(-180), cutoffDate: fmt(18), status: 'activo', lastPaymentDate: fmt(-12), createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_cli_2', firstName: 'Valentina', lastName: 'Salazar', cedula: 'V-24819022', address: 'Urb. San Rafael, Calle 4 Casa 12', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'San Rafael', parish: 'Monseñor Argimiro García', sector: 'Urbanización San Rafael', zone: 'Urbanización San Rafael', phone: '0424-8821930', email: '', planName: 'Fibra Pro 300 Mbps', planSpeedMbps: 300, monthlyFeeUsd: 35, installationDate: fmt(-120), cutoffDate: fmt(3), status: 'por_vencer', lastPaymentDate: fmt(-27), createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_cli_3', firstName: 'Luis', lastName: 'Herrera', cedula: 'V-15203891', address: 'Calle Pativilca, Local Comercial 8', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Tucupita', parish: 'San José', sector: 'Centro', zone: 'Centro', phone: '0412-5598123', email: 'lherrera@correo.com', planName: 'Fibra Pyme 500 Mbps', planSpeedMbps: 500, monthlyFeeUsd: 55, installationDate: fmt(-240), cutoffDate: fmt(21), status: 'activo', lastPaymentDate: fmt(-9), createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_cli_4', firstName: 'Gabriela', lastName: 'Méndez', cedula: 'V-20912405', address: 'Sector Paloma, Calle Principal Casa 19', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Paloma', parish: 'Leonardo Ruiz Pineda', sector: 'Paloma', zone: 'Paloma', phone: '0416-7412980', email: '', planName: 'Fibra Hogar 100 Mbps', planSpeedMbps: 100, monthlyFeeUsd: 20, installationDate: fmt(-95), cutoffDate: fmt(-4), status: 'suspendido', lastPaymentDate: fmt(-34), createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_cli_5', firstName: 'José', lastName: 'Castillo', cedula: 'V-13984220', address: 'Sierra Imataca, Calle Las Brisas Casa 7', state: 'Delta Amacuro', municipality: 'Casacoima', city: 'Sierra Imataca', parish: 'Imataca', sector: 'Las Brisas', zone: 'Las Brisas', phone: '0414-3918821', email: '', planName: 'Fibra Familia 200 Mbps', planSpeedMbps: 200, monthlyFeeUsd: 25, installationDate: fmt(-60), cutoffDate: fmt(14), status: 'activo', lastPaymentDate: fmt(-16), createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_cli_6', firstName: 'Mariana', lastName: 'Paredes', cedula: 'V-27410985', address: 'Av. La Perimetral, Res. Orinoco Apto 3A', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Tucupita', parish: 'Mariscal Antonio José de Sucre', sector: 'La Perimetral', zone: 'La Perimetral', phone: '0424-6120933', email: '', planName: 'Fibra Pro 300 Mbps', planSpeedMbps: 300, monthlyFeeUsd: 35, installationDate: fmt(-145), cutoffDate: fmt(2), status: 'por_vencer', lastPaymentDate: fmt(-28), createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_cli_7', firstName: 'Ricardo', lastName: 'Peña', cedula: 'J-40912834-5', address: 'Carretera Nacional vía El Triunfo, Galpón 4', state: 'Delta Amacuro', municipality: 'Casacoima', city: 'El Triunfo', parish: 'Manuel Piar', sector: 'El Triunfo', zone: 'El Triunfo', phone: '0412-9013482', email: 'admin@ricardopena.com', planName: 'Fibra Pyme 500 Mbps', planSpeedMbps: 500, monthlyFeeUsd: 55, installationDate: fmt(-300), cutoffDate: fmt(25), status: 'activo', lastPaymentDate: fmt(-5), createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_cli_8', firstName: 'Sofía', lastName: 'Navarro', cedula: 'V-21330841', address: 'Sector El Muelle, Casa 14', state: 'Delta Amacuro', municipality: 'Pedernales', city: 'Pedernales', parish: 'Pedernales', sector: 'Sector El Muelle', zone: 'Sector El Muelle', phone: '0414-7745120', email: '', planName: 'Fibra Hogar 100 Mbps', planSpeedMbps: 100, monthlyFeeUsd: 20, installationDate: fmt(-45), cutoffDate: fmt(-2), status: 'suspendido', lastPaymentDate: fmt(-32), createdBy: uid, createdAt: now, updatedAt: now },
        ])
        .onConflictDoNothing({ target: schema.clients.id });

      await tx
        .insert(schema.installations)
        .values([
          { id: 'demo_ord_1', clientName: 'Andrés Morales', cedula: 'V-25901234', phone: '0414-6091822', address: 'Sector Carapal de Guara, Calle 2 Casa 8', zone: 'Tucupita · José Vidal Marcano', planName: 'Fibra Familia 200 Mbps', planSpeedMbps: 200, scheduledDate: fmt(0), status: 'disponible', assignedTechId: '', assignedTechName: '', notes: 'Caja NAP a 65 metros. Llevar cable drop de 100m.', ontSerial: '', powerDbm: '', completionNotes: '', createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_ord_2', clientName: 'Elena Vargas', cedula: 'V-19002418', phone: '0424-3124908', address: 'Calle 19 de Abril, Delfín Mendoza Casa 41', zone: 'Tucupita · M. Antonio José de Sucre', planName: 'Fibra Pro 300 Mbps', planSpeedMbps: 300, scheduledDate: fmt(1), status: 'disponible', assignedTechId: '', assignedTechName: '', notes: 'Coordinar ingreso antes de las 10:00 AM.', ontSerial: '', powerDbm: '', completionNotes: '', createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_ord_3', clientName: 'Panadería La Espiga del Delta C.A.', cedula: 'J-41209381-2', phone: '0412-4481290', address: 'Calle Bolívar cruce con Pativilca, Local 3', zone: 'Tucupita · San José', planName: 'Fibra Pyme 500 Mbps', planSpeedMbps: 500, scheduledDate: fmt(1), status: 'disponible', assignedTechId: '', assignedTechName: '', notes: 'Instalación en caja administrativa posterior. Router dual band.', ontSerial: '', powerDbm: '', completionNotes: '', createdBy: uid, createdAt: now, updatedAt: now },
          { id: 'demo_ord_4', clientName: 'Héctor Guzmán', cedula: 'V-17654321', phone: '0414-9981203', address: 'Piacoa Centro, Calle Principal Casa 11', zone: 'Casacoima · Juan Bautista Arismendi', planName: 'Fibra Hogar 100 Mbps', planSpeedMbps: 100, scheduledDate: fmt(-2), status: 'completada', assignedTechId: uid, assignedTechName: 'Equipo Técnico', notes: 'Instalación estándar residencial.', ontSerial: 'HWTC9482A11F', powerDbm: '-17.8 dBm', completionNotes: 'Señal óptima y prueba de velocidad verificada.', createdBy: uid, createdAt: now, updatedAt: now },
        ])
        .onConflictDoNothing({ target: schema.installations.id });

      await tx
        .insert(schema.payments)
        .values([
          { id: 'demo_pay_1', clientId: 'demo_cli_1', clientName: 'Alejandro Rojas', cedula: 'V-18452310', reference: '88412093', originBank: '0102 - Banco de Venezuela', payerPhone: '0414-2390145', payerCedula: 'V-18452310', amountBs: Number((25 * safeRate).toFixed(2)), amountUsd: 25, bcvRate: safeRate, paymentDate: fmt(-12), monthCovered: monthLbl, method: 'pago_movil_bdv', status: 'confirmado', bdvResponseCode: '00', bdvConciliationId: 'BDV-DEMO-20261216-412093-512', bdvMode: 'demo', notes: 'Conciliado en demo BDV', createdBy: uid, createdAt: now },
          { id: 'demo_pay_2', clientId: 'demo_cli_3', clientName: 'Luis Herrera', cedula: 'V-15203891', reference: '72901844', originBank: '0134 - Banesco', payerPhone: '0412-5598123', payerCedula: 'V-15203891', amountBs: Number((55 * safeRate).toFixed(2)), amountUsd: 55, bcvRate: safeRate, paymentDate: fmt(-9), monthCovered: monthLbl, method: 'pago_movil_bdv', status: 'confirmado', bdvResponseCode: '00', bdvConciliationId: 'BDV-DEMO-20261219-901844-219', bdvMode: 'demo', notes: 'Conciliado en demo BDV', createdBy: uid, createdAt: now },
          { id: 'demo_pay_3', clientId: 'demo_cli_7', clientName: 'Ricardo Peña', cedula: 'J-40912834-5', reference: '90218477', originBank: '0102 - Banco de Venezuela', payerPhone: '0412-9013482', payerCedula: 'J-40912834-5', amountBs: Number((55 * safeRate).toFixed(2)), amountUsd: 55, bcvRate: safeRate, paymentDate: fmt(-5), monthCovered: monthLbl, method: 'transferencia_bdv', status: 'confirmado', bdvResponseCode: '00', bdvConciliationId: 'BDV-DEMO-20261223-218477-804', bdvMode: 'demo', notes: 'Conciliado en demo BDV', createdBy: uid, createdAt: now },
        ])
        .onConflictDoNothing({ target: schema.payments.id });

      await tx
        .insert(schema.incomes)
        .values([
          { id: 'demo_inc_1', description: 'Lote cobranzas mensualidades — Octubre', category: 'mensualidad', amountUsd: 4250, amountBs: Number((4250 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(2, 18), paymentId: '', clientName: 'Cartera Fibrapin', method: 'pago_movil_bdv', createdBy: uid, createdAt: now },
          { id: 'demo_inc_2', description: 'Instalaciones nuevas — Octubre', category: 'instalacion', amountUsd: 640, amountBs: Number((640 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(2, 24), paymentId: '', clientName: 'Cartera Fibrapin', method: 'transferencia_bdv', createdBy: uid, createdAt: now },
          { id: 'demo_inc_3', description: 'Lote cobranzas mensualidades — Noviembre', category: 'mensualidad', amountUsd: 4680, amountBs: Number((4680 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(1, 15), paymentId: '', clientName: 'Cartera Fibrapin', method: 'pago_movil_bdv', createdBy: uid, createdAt: now },
          { id: 'demo_inc_4', description: 'Venta de routers WiFi 6 — Noviembre', category: 'equipo_router', amountUsd: 520, amountBs: Number((520 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(1, 22), paymentId: '', clientName: 'Cartera Fibrapin', method: 'efectivo_usd', createdBy: uid, createdAt: now },
          { id: 'demo_inc_5', description: `Mensualidad ${monthLbl} — Cobros BDV`, category: 'mensualidad', amountUsd: 5120, amountBs: Number((5120 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(0, 10), paymentId: '', clientName: 'Cartera Fibrapin', method: 'pago_movil_bdv', createdBy: uid, createdAt: now },
          { id: 'demo_inc_6', description: 'Instalaciones nuevas y reconexiones', category: 'instalacion', amountUsd: 780, amountBs: Number((780 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(0, 14), paymentId: '', clientName: 'Cartera Fibrapin', method: 'transferencia_bdv', createdBy: uid, createdAt: now },
        ])
        .onConflictDoNothing({ target: schema.incomes.id });

      await tx
        .insert(schema.expenses)
        .values([
          { id: 'demo_exp_1', description: 'Enlace troncal dedicado 10 Gbps — Carrier', category: 'enlace_troncal', amountUsd: 1650, amountBs: Number((1650 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(2, 10), paymentMethod: 'transferencia_bdv', vendor: 'NetCarrier VE', receiptRef: 'FAC-2901', createdBy: uid, createdAt: now },
          { id: 'demo_exp_2', description: 'Nómina cuadrilla técnica y soporte', category: 'nomina', amountUsd: 1480, amountBs: Number((1480 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(2, 28), paymentMethod: 'pago_movil_bdv', vendor: 'Equipo Fibrapin', receiptRef: 'NOM-10', createdBy: uid, createdAt: now },
          { id: 'demo_exp_3', description: 'Enlace troncal dedicado 10 Gbps — Carrier', category: 'enlace_troncal', amountUsd: 1650, amountBs: Number((1650 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(1, 10), paymentMethod: 'transferencia_bdv', vendor: 'NetCarrier VE', receiptRef: 'FAC-3018', createdBy: uid, createdAt: now },
          { id: 'demo_exp_4', description: 'Compra bobinas fibra drop y cajas NAP', category: 'fibra_materiales', amountUsd: 920, amountBs: Number((920 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(1, 19), paymentMethod: 'efectivo_usd', vendor: 'Distribuidora Óptica C.A.', receiptRef: 'FAC-881', createdBy: uid, createdAt: now },
          { id: 'demo_exp_5', description: 'Enlace troncal + energía nodo central', category: 'enlace_troncal', amountUsd: 1890, amountBs: Number((1890 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(0, 8), paymentMethod: 'transferencia_bdv', vendor: 'NetCarrier VE', receiptRef: 'FAC-3144', createdBy: uid, createdAt: now },
          { id: 'demo_exp_6', description: 'Compra 30 equipos ONT GPON Dual Band', category: 'equipos_ont', amountUsd: 840, amountBs: Number((840 * safeRate).toFixed(2)), bcvRate: safeRate, date: monthOffsetIso(0, 12), paymentMethod: 'zelle', vendor: 'TechImport Caracas', receiptRef: 'INV-4490', createdBy: uid, createdAt: now },
        ])
        .onConflictDoNothing({ target: schema.expenses.id });

      await tx
        .insert(schema.meta)
        .values({ key: 'demo_seeded', value: 'true', updatedAt: now })
        .onConflictDoUpdate({
          target: schema.meta.key,
          set: { value: 'true', updatedAt: now },
        });
    });
  } catch (error) {
    wrapDbError('seedPgDemoRecords', error);
  }
}
