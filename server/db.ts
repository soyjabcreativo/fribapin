import crypto from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

const PROJECT_ROOT = path.resolve(__dirname, '..');

function resolveWritableDataDir(): { dir: string; ephemeral: boolean } {
  const localDir = path.resolve(PROJECT_ROOT, 'data');
  const tmpDir = path.resolve('/tmp', 'fibrapin-data');
  const forceTmp = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

  if (!forceTmp) {
    try {
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }
      fs.accessSync(localDir, fs.constants.W_OK);
      return { dir: localDir, ephemeral: false };
    } catch {
      // Read-only filesystem; fall back to /tmp
    }
  }

  if (!fs.existsSync(tmpDir)) {
    fs.mkdirSync(tmpDir, { recursive: true });
  }
  return { dir: tmpDir, ephemeral: true };
}

const { dir: DATA_DIR, ephemeral: IS_EPHEMERAL_FS } = resolveWritableDataDir();

function resolveDbPath(): string {
  const configured = String(process.env.SQLITE_DB_PATH || '').trim();
  if (!configured) {
    return path.join(DATA_DIR, 'fibrapin.sqlite');
  }
  // Confine SQLITE_DB_PATH strictly within the active writable data directory
  const resolved = path.resolve(DATA_DIR, path.basename(configured));
  if (!resolved.startsWith(DATA_DIR + path.sep) && resolved !== DATA_DIR) {
    throw new Error('SQLITE_DB_PATH fuera del directorio permitido.');
  }
  return resolved.endsWith('.sqlite') || resolved.endsWith('.db')
    ? resolved
    : `${resolved}.sqlite`;
}

export const DB_FILE_PATH = resolveDbPath();

interface PreparedStmt {
  run: (...params: unknown[]) => { changes: number };
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
}

interface SqliteAdapter {
  driver: 'better-sqlite3' | 'node:sqlite';
  exec: (sql: string) => void;
  prepare: (sql: string) => PreparedStmt;
  transaction: <Args extends unknown[], R>(fn: (...args: Args) => R) => (...args: Args) => R;
}

function openSqliteAdapter(dbPath: string): SqliteAdapter {
  try {
    const BetterSqlite3 = require('better-sqlite3') as new (file: string) => {
      pragma: (cmd: string) => unknown;
      exec: (sql: string) => void;
      prepare: (sql: string) => {
        run: (...params: unknown[]) => { changes: number | bigint };
        get: (...params: unknown[]) => unknown;
        all: (...params: unknown[]) => unknown[];
      };
      transaction: <Args extends unknown[], R>(fn: (...args: Args) => R) => (...args: Args) => R;
    };
    const nativeDb = new BetterSqlite3(dbPath);
    try {
      nativeDb.pragma('busy_timeout = 5000');
      nativeDb.pragma('foreign_keys = ON');
      nativeDb.pragma('journal_mode = WAL');
      nativeDb.pragma('synchronous = NORMAL');
    } catch {
      // Some container filesystems disallow WAL; continue with default journal mode
    }
    return {
      driver: 'better-sqlite3',
      exec: (sql: string) => nativeDb.exec(sql),
      prepare: (sql: string) => {
        const stmt = nativeDb.prepare(sql);
        return {
          run: (...params: unknown[]) => {
            const res = stmt.run(...params);
            return { changes: Number(res.changes || 0) };
          },
          get: (...params: unknown[]) => stmt.get(...params),
          all: (...params: unknown[]) => stmt.all(...params),
        };
      },
      transaction: <Args extends unknown[], R>(fn: (...args: Args) => R) =>
        nativeDb.transaction(fn),
    };
  } catch {
    // Fallback to Node.js built-in node:sqlite when native bindings are unavailable (e.g. serverless)
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (file: string) => {
        exec: (sql: string) => void;
        prepare: (sql: string) => {
          run: (...params: unknown[]) => { changes: number | bigint };
          get: (...params: unknown[]) => unknown;
          all: (...params: unknown[]) => unknown[];
        };
      };
    };
    const builtinDb = new DatabaseSync(dbPath);
    try {
      builtinDb.exec('PRAGMA busy_timeout = 5000;');
      builtinDb.exec('PRAGMA foreign_keys = ON;');
      builtinDb.exec('PRAGMA journal_mode = WAL;');
      builtinDb.exec('PRAGMA synchronous = NORMAL;');
    } catch {
      // Continue with default journal mode if WAL is unavailable
    }
    let txDepth = 0;
    return {
      driver: 'node:sqlite',
      exec: (sql: string) => builtinDb.exec(sql),
      prepare: (sql: string) => {
        const stmt = builtinDb.prepare(sql);
        return {
          run: (...params: unknown[]) => {
            const res = stmt.run(...(params as never[]));
            return { changes: Number(res.changes || 0) };
          },
          get: (...params: unknown[]) => {
            const row = stmt.get(...(params as never[]));
            return row && typeof row === 'object' ? { ...row } : row;
          },
          all: (...params: unknown[]) =>
            stmt
              .all(...(params as never[]))
              .map((row) => (row && typeof row === 'object' ? { ...row } : row)),
        };
      },
      transaction: <Args extends unknown[], R>(fn: (...args: Args) => R) => {
        return (...args: Args): R => {
          const isTop = txDepth === 0;
          const sp = `sp_${txDepth}`;
          txDepth += 1;
          builtinDb.exec(isTop ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
          try {
            const result = fn(...args);
            builtinDb.exec(isTop ? 'COMMIT' : `RELEASE SAVEPOINT ${sp}`);
            return result;
          } catch (err) {
            try {
              builtinDb.exec(isTop ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${sp}`);
            } catch {
              // Ignore secondary rollback error
            }
            throw err;
          } finally {
            txDepth -= 1;
          }
        };
      },
    };
  }
}

const db = openSqliteAdapter(DB_FILE_PATH);
export const SQLITE_DRIVER = db.driver;

// ------------------------------------------------------------------
// Schema
// ------------------------------------------------------------------
db.exec(`
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    companyName TEXT NOT NULL,
    rif TEXT NOT NULL DEFAULT '',
    bcvRate REAL NOT NULL DEFAULT 949.22,
    billingDayGrace INTEGER NOT NULL DEFAULT 5,
    bdvDemoMode INTEGER NOT NULL DEFAULT 1,
    bdvMerchantCode TEXT NOT NULL DEFAULT '',
    bdvPhone TEXT NOT NULL DEFAULT '',
    bdvAccountMasked TEXT NOT NULL DEFAULT '',
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    passwordHash TEXT NOT NULL,
    displayName TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'tecnico')),
    zone TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    tokenHash TEXT PRIMARY KEY,
    uid TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'tecnico')),
    displayName TEXT NOT NULL,
    email TEXT NOT NULL,
    zone TEXT NOT NULL DEFAULT '',
    expiresAt INTEGER NOT NULL,
    FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS revoked_tokens (
    tokenHash TEXT PRIMARY KEY,
    expiresAt INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    speedMbps REAL NOT NULL DEFAULT 0,
    monthlyFeeUsd REAL NOT NULL DEFAULT 0,
    description TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    firstName TEXT NOT NULL,
    lastName TEXT NOT NULL,
    cedula TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'Delta Amacuro',
    municipality TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    parish TEXT NOT NULL DEFAULT '',
    sector TEXT NOT NULL DEFAULT '',
    zone TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    planName TEXT NOT NULL DEFAULT '',
    planSpeedMbps REAL NOT NULL DEFAULT 0,
    monthlyFeeUsd REAL NOT NULL DEFAULT 0,
    installationDate TEXT NOT NULL,
    cutoffDate TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('activo', 'por_vencer', 'suspendido')),
    lastPaymentDate TEXT NOT NULL DEFAULT '',
    createdBy TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_clients_cutoff ON clients(cutoffDate);
  CREATE INDEX IF NOT EXISTS idx_clients_cedula ON clients(cedula);
  CREATE INDEX IF NOT EXISTS idx_clients_status ON clients(status);

  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    clientId TEXT NOT NULL,
    clientName TEXT NOT NULL,
    cedula TEXT NOT NULL,
    reference TEXT NOT NULL,
    originBank TEXT NOT NULL DEFAULT '',
    payerPhone TEXT NOT NULL DEFAULT '',
    payerCedula TEXT NOT NULL DEFAULT '',
    amountBs REAL NOT NULL DEFAULT 0,
    amountUsd REAL NOT NULL DEFAULT 0,
    bcvRate REAL NOT NULL DEFAULT 1,
    paymentDate TEXT NOT NULL,
    monthCovered TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('confirmado', 'pendiente', 'rechazado')),
    bdvResponseCode TEXT NOT NULL DEFAULT '',
    bdvConciliationId TEXT NOT NULL DEFAULT '',
    bdvMode TEXT NOT NULL DEFAULT 'demo',
    notes TEXT NOT NULL DEFAULT '',
    createdBy TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_payments_client ON payments(clientId);
  CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(paymentDate DESC);

  CREATE TABLE IF NOT EXISTS installations (
    id TEXT PRIMARY KEY,
    clientName TEXT NOT NULL,
    cedula TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    zone TEXT NOT NULL DEFAULT '',
    planName TEXT NOT NULL DEFAULT '',
    planSpeedMbps REAL NOT NULL DEFAULT 0,
    scheduledDate TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('disponible', 'en_progreso', 'completada', 'cancelada')),
    assignedTechId TEXT NOT NULL DEFAULT '',
    assignedTechName TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    ontSerial TEXT NOT NULL DEFAULT '',
    powerDbm TEXT NOT NULL DEFAULT '',
    completionNotes TEXT NOT NULL DEFAULT '',
    createdBy TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_installations_status ON installations(status);
  CREATE INDEX IF NOT EXISTS idx_installations_tech ON installations(assignedTechId);
  CREATE INDEX IF NOT EXISTS idx_installations_date ON installations(scheduledDate DESC);

  CREATE TABLE IF NOT EXISTS incomes (
    id TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    amountUsd REAL NOT NULL DEFAULT 0,
    amountBs REAL NOT NULL DEFAULT 0,
    bcvRate REAL NOT NULL DEFAULT 1,
    date TEXT NOT NULL,
    paymentId TEXT NOT NULL DEFAULT '',
    clientName TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT '',
    createdBy TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_incomes_date ON incomes(date DESC);

  CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    amountUsd REAL NOT NULL DEFAULT 0,
    amountBs REAL NOT NULL DEFAULT 0,
    bcvRate REAL NOT NULL DEFAULT 1,
    date TEXT NOT NULL,
    paymentMethod TEXT NOT NULL DEFAULT '',
    vendor TEXT NOT NULL DEFAULT '',
    receiptRef TEXT NOT NULL DEFAULT '',
    createdBy TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date DESC);
`);

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
export type UserRole = 'admin' | 'tecnico';
export type ClientStatus = 'activo' | 'por_vencer' | 'suspendido';
export type PaymentMethod = 'pago_movil_bdv' | 'transferencia_bdv' | 'efectivo_usd' | 'zelle';
export type PaymentStatus = 'confirmado' | 'pendiente' | 'rechazado';
export type OrderStatus = 'disponible' | 'en_progreso' | 'completada' | 'cancelada';

export interface SessionUser {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  zone: string;
}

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

const SEED_ID_RE = /^(client|order|payment|income|expense|plan)_seed_\d+$|^demo_(cli|ord|pay|inc|exp|plan)_\d{1,2}$/;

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

function safeDateIso(val: unknown, fallback?: string): string {
  const s = String(val ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return fallback !== undefined ? fallback : todayIso();
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function currentMonthLabel(): string {
  return new Intl.DateTimeFormat('es-VE', { month: 'long', year: 'numeric' }).format(new Date());
}

function addOneMonth(dateIso: string): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateIso)
    ? new Date(`${dateIso}T12:00:00`)
    : new Date();
  const day = base.getDate();
  base.setMonth(base.getMonth() + 1);
  if (base.getDate() !== day) base.setDate(0);
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, '0');
  const d = String(base.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeClientStatus(cutoffDate: string, warnDays = 5): ClientStatus {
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

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hexHash, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function getMeta(key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

function setMeta(key: string, value: string): void {
  db.prepare(
    `INSERT INTO meta (key, value, updatedAt) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`
  ).run(key, value, new Date().toISOString());
}

// ------------------------------------------------------------------
// Initial bootstrap (runs once)
// ------------------------------------------------------------------
function seedUsersAndSettings(): void {
  const now = new Date().toISOString();
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount === 0) {
    const insertUser = db.prepare(
      `INSERT INTO users (uid, username, passwordHash, displayName, email, role, zone, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertUser.run(
      'demo_admin_uid',
      'demoadmin',
      hashPassword('demoadmin'),
      'Administrador Demo',
      'demoadmin@fibrapin.demo',
      'admin',
      'Todas',
      now
    );
    insertUser.run(
      'demo_tech_uid',
      'demotec',
      hashPassword('demotec'),
      'Técnico Demo',
      'demotec@fibrapin.demo',
      'tecnico',
      'Tucupita · Delta Amacuro',
      now
    );
  }

  const settingsRow = db.prepare('SELECT id FROM settings WHERE id = 1').get();
  if (!settingsRow) {
    db.prepare(
      `INSERT INTO settings (id, companyName, rif, bcvRate, billingDayGrace, bdvDemoMode, bdvMerchantCode, bdvPhone, bdvAccountMasked, updatedAt)
       VALUES (1, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    ).run(
      'Fibrapin',
      'J-50123456-7',
      949.22,
      5,
      'FIBRAPIN-DEMO-001',
      '0414-0000000',
      '0102-****-****-4821',
      now
    );
  }
}

export function seedDemoRecords(uid = 'demo_admin_uid', bcvRate = 949.22): void {
  const now = new Date();
  const nowIso = now.toISOString();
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

  const runSeed = db.transaction(() => {
    const insertPlan = db.prepare(
      `INSERT OR IGNORE INTO plans (id, name, speedMbps, monthlyFeeUsd, description, active)
       VALUES (?, ?, ?, ?, ?, 1)`
    );
    const plans = [
      ['demo_plan_1', 'Fibra Hogar 100 Mbps', 100, 20, 'Navegación, streaming HD y teletrabajo.'],
      ['demo_plan_2', 'Fibra Familia 200 Mbps', 200, 25, 'Plan recomendado para hogares conectados.'],
      ['demo_plan_3', 'Fibra Pro 300 Mbps', 300, 35, 'Simétrico para gaming y oficinas pequeñas.'],
      ['demo_plan_4', 'Fibra Pyme 500 Mbps', 500, 55, 'Prioridad empresarial y soporte dedicado.'],
    ] as const;
    for (const p of plans) {
      insertPlan.run(p[0], p[1], p[2], p[3], p[4]);
    }

    const insertClient = db.prepare(
      `INSERT OR IGNORE INTO clients (
        id, firstName, lastName, cedula, address, state, municipality, city, parish, sector, zone,
        phone, email, planName, planSpeedMbps, monthlyFeeUsd, installationDate, cutoffDate, status,
        lastPaymentDate, createdBy, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const clients = [
      ['demo_cli_1', 'Alejandro', 'Rojas', 'V-18452310', 'Calle Bolívar, Edif. Delta Piso 2', 'Delta Amacuro', 'Tucupita', 'Tucupita', 'San José', 'Calle Bolívar', 'Calle Bolívar', '0414-2390145', 'alejandro.rojas@correo.com', 'Fibra Familia 200 Mbps', 200, 25, fmt(-180), fmt(18), 'activo', fmt(-12)],
      ['demo_cli_2', 'Valentina', 'Salazar', 'V-24819022', 'Urb. San Rafael, Calle 4 Casa 12', 'Delta Amacuro', 'Tucupita', 'San Rafael', 'Monseñor Argimiro García', 'Urbanización San Rafael', 'Urbanización San Rafael', '0424-8821930', '', 'Fibra Pro 300 Mbps', 300, 35, fmt(-120), fmt(3), 'por_vencer', fmt(-27)],
      ['demo_cli_3', 'Luis', 'Herrera', 'V-15203891', 'Calle Pativilca, Local Comercial 8', 'Delta Amacuro', 'Tucupita', 'Tucupita', 'San José', 'Centro', 'Centro', '0412-5598123', 'lherrera@correo.com', 'Fibra Pyme 500 Mbps', 500, 55, fmt(-240), fmt(21), 'activo', fmt(-9)],
      ['demo_cli_4', 'Gabriela', 'Méndez', 'V-20912405', 'Sector Paloma, Calle Principal Casa 19', 'Delta Amacuro', 'Tucupita', 'Paloma', 'Leonardo Ruiz Pineda', 'Paloma', 'Paloma', '0416-7412980', '', 'Fibra Hogar 100 Mbps', 100, 20, fmt(-95), fmt(-4), 'suspendido', fmt(-34)],
      ['demo_cli_5', 'José', 'Castillo', 'V-13984220', 'Sierra Imataca, Calle Las Brisas Casa 7', 'Delta Amacuro', 'Casacoima', 'Sierra Imataca', 'Imataca', 'Las Brisas', 'Las Brisas', '0414-3918821', '', 'Fibra Familia 200 Mbps', 200, 25, fmt(-60), fmt(14), 'activo', fmt(-16)],
      ['demo_cli_6', 'Mariana', 'Paredes', 'V-27410985', 'Av. La Perimetral, Res. Orinoco Apto 3A', 'Delta Amacuro', 'Tucupita', 'Tucupita', 'Mariscal Antonio José de Sucre', 'La Perimetral', 'La Perimetral', '0424-6120933', '', 'Fibra Pro 300 Mbps', 300, 35, fmt(-145), fmt(2), 'por_vencer', fmt(-28)],
      ['demo_cli_7', 'Ricardo', 'Peña', 'J-40912834-5', 'Carretera Nacional vía El Triunfo, Galpón 4', 'Delta Amacuro', 'Casacoima', 'El Triunfo', 'Manuel Piar', 'El Triunfo', 'El Triunfo', '0412-9013482', 'admin@ricardopena.com', 'Fibra Pyme 500 Mbps', 500, 55, fmt(-300), fmt(25), 'activo', fmt(-5)],
      ['demo_cli_8', 'Sofía', 'Navarro', 'V-21330841', 'Sector El Muelle, Casa 14', 'Delta Amacuro', 'Pedernales', 'Pedernales', 'Pedernales', 'Sector El Muelle', 'Sector El Muelle', '0414-7745120', '', 'Fibra Hogar 100 Mbps', 100, 20, fmt(-45), fmt(-2), 'suspendido', fmt(-32)],
    ] as const;
    for (const c of clients) {
      insertClient.run(...c, uid, nowIso, nowIso);
    }

    const insertOrder = db.prepare(
      `INSERT OR IGNORE INTO installations (
        id, clientName, cedula, phone, address, zone, planName, planSpeedMbps, scheduledDate,
        status, assignedTechId, assignedTechName, notes, ontSerial, powerDbm, completionNotes,
        createdBy, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const orders = [
      ['demo_ord_1', 'Andrés Morales', 'V-25901234', '0414-6091822', 'Sector Carapal de Guara, Calle 2 Casa 8', 'Tucupita · José Vidal Marcano', 'Fibra Familia 200 Mbps', 200, fmt(0), 'disponible', '', '', 'Caja NAP a 65 metros. Llevar cable drop de 100m.', '', '', ''],
      ['demo_ord_2', 'Elena Vargas', 'V-19002418', '0424-3124908', 'Calle 19 de Abril, Delfín Mendoza Casa 41', 'Tucupita · M. Antonio José de Sucre', 'Fibra Pro 300 Mbps', 300, fmt(1), 'disponible', '', '', 'Coordinar ingreso antes de las 10:00 AM.', '', '', ''],
      ['demo_ord_3', 'Panadería La Espiga del Delta C.A.', 'J-41209381-2', '0412-4481290', 'Calle Bolívar cruce con Pativilca, Local 3', 'Tucupita · San José', 'Fibra Pyme 500 Mbps', 500, fmt(1), 'disponible', '', '', 'Instalación en caja administrativa posterior. Router dual band.', '', '', ''],
      ['demo_ord_4', 'Héctor Guzmán', 'V-17654321', '0414-9981203', 'Piacoa Centro, Calle Principal Casa 11', 'Casacoima · Juan Bautista Arismendi', 'Fibra Hogar 100 Mbps', 100, fmt(-2), 'completada', 'demo_tech_uid', 'Técnico Demo', 'Instalación estándar residencial.', 'HWTC9482A11F', '-17.8 dBm', 'Señal óptima y prueba de velocidad verificada.'],
    ] as const;
    for (const o of orders) {
      insertOrder.run(...o, uid, nowIso, nowIso);
    }

    const insertPayment = db.prepare(
      `INSERT OR IGNORE INTO payments (
        id, clientId, clientName, cedula, reference, originBank, payerPhone, payerCedula,
        amountBs, amountUsd, bcvRate, paymentDate, monthCovered, method, status,
        bdvResponseCode, bdvConciliationId, bdvMode, notes, createdBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const monthLbl = currentMonthLabel();
    const payments = [
      ['demo_pay_1', 'demo_cli_1', 'Alejandro Rojas', 'V-18452310', '88412093', '0102 - Banco de Venezuela', '0414-2390145', 'V-18452310', 25, fmt(-12), 'pago_movil_bdv', 'BDV-DEMO-20261216-412093-512'],
      ['demo_pay_2', 'demo_cli_3', 'Luis Herrera', 'V-15203891', '72901844', '0134 - Banesco', '0412-5598123', 'V-15203891', 55, fmt(-9), 'pago_movil_bdv', 'BDV-DEMO-20261219-901844-219'],
      ['demo_pay_3', 'demo_cli_7', 'Ricardo Peña', 'J-40912834-5', '90218477', '0102 - Banco de Venezuela', '0412-9013482', 'J-40912834-5', 55, fmt(-5), 'transferencia_bdv', 'BDV-DEMO-20261223-218477-804'],
    ] as const;
    for (const p of payments) {
      insertPayment.run(
        p[0],
        p[1],
        p[2],
        p[3],
        p[4],
        p[5],
        p[6],
        p[7],
        Number((p[8] * safeRate).toFixed(2)),
        p[8],
        safeRate,
        p[9],
        monthLbl,
        p[10],
        'confirmado',
        '00',
        p[11],
        'demo',
        'Conciliado en demo BDV',
        uid,
        nowIso
      );
    }

    const insertIncome = db.prepare(
      `INSERT OR IGNORE INTO incomes (
        id, description, category, amountUsd, amountBs, bcvRate, date, paymentId, clientName, method, createdBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '', 'Cartera Fibrapin', ?, ?, ?)`
    );
    const incomes = [
      ['demo_inc_1', 'Lote cobranzas mensualidades — Octubre', 'mensualidad', 4250, monthOffsetIso(2, 18), 'pago_movil_bdv'],
      ['demo_inc_2', 'Instalaciones nuevas — Octubre', 'instalacion', 640, monthOffsetIso(2, 24), 'transferencia_bdv'],
      ['demo_inc_3', 'Lote cobranzas mensualidades — Noviembre', 'mensualidad', 4680, monthOffsetIso(1, 15), 'pago_movil_bdv'],
      ['demo_inc_4', 'Venta de routers WiFi 6 — Noviembre', 'equipo_router', 520, monthOffsetIso(1, 22), 'efectivo_usd'],
      ['demo_inc_5', `Mensualidad ${monthLbl} — Cobros BDV`, 'mensualidad', 5120, monthOffsetIso(0, 10), 'pago_movil_bdv'],
      ['demo_inc_6', 'Instalaciones nuevas y reconexiones', 'instalacion', 780, monthOffsetIso(0, 14), 'transferencia_bdv'],
    ] as const;
    for (const inc of incomes) {
      insertIncome.run(
        inc[0],
        inc[1],
        inc[2],
        inc[3],
        Number((inc[3] * safeRate).toFixed(2)),
        safeRate,
        inc[4],
        inc[5],
        uid,
        nowIso
      );
    }

    const insertExpense = db.prepare(
      `INSERT OR IGNORE INTO expenses (
        id, description, category, amountUsd, amountBs, bcvRate, date, paymentMethod, vendor, receiptRef, createdBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const expenses = [
      ['demo_exp_1', 'Enlace troncal dedicado 10 Gbps — Carrier', 'enlace_troncal', 1650, monthOffsetIso(2, 10), 'transferencia_bdv', 'NetCarrier VE', 'FAC-2901'],
      ['demo_exp_2', 'Nómina cuadrilla técnica y soporte', 'nomina', 1480, monthOffsetIso(2, 28), 'pago_movil_bdv', 'Equipo Fibrapin', 'NOM-10'],
      ['demo_exp_3', 'Enlace troncal dedicado 10 Gbps — Carrier', 'enlace_troncal', 1650, monthOffsetIso(1, 10), 'transferencia_bdv', 'NetCarrier VE', 'FAC-3018'],
      ['demo_exp_4', 'Compra bobinas fibra drop y cajas NAP', 'fibra_materiales', 920, monthOffsetIso(1, 19), 'efectivo_usd', 'Distribuidora Óptica C.A.', 'FAC-881'],
      ['demo_exp_5', 'Enlace troncal + energía nodo central', 'enlace_troncal', 1890, monthOffsetIso(0, 8), 'transferencia_bdv', 'NetCarrier VE', 'FAC-3144'],
      ['demo_exp_6', 'Compra 30 equipos ONT GPON Dual Band', 'equipos_ont', 840, monthOffsetIso(0, 12), 'zelle', 'TechImport Caracas', 'INV-4490'],
    ] as const;
    for (const exp of expenses) {
      insertExpense.run(
        exp[0],
        exp[1],
        exp[2],
        exp[3],
        Number((exp[3] * safeRate).toFixed(2)),
        safeRate,
        exp[4],
        exp[5],
        exp[6],
        exp[7],
        uid,
        nowIso
      );
    }

    setMeta('demo_seeded', 'true');
  });

  runSeed();
}

seedUsersAndSettings();

// Seed demo data ONLY on the very first run (never re-seed after user clears it)
const existingSeedMeta = getMeta('demo_seeded');
const existingClientsCount = (db.prepare('SELECT COUNT(*) as c FROM clients').get() as { c: number }).c;
if (existingSeedMeta === null && existingClientsCount === 0) {
  seedDemoRecords('demo_admin_uid', 949.22);
}

// ------------------------------------------------------------------
// Auth & Sessions
// ------------------------------------------------------------------
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

function getSessionSigningKey(): string {
  const configured = String(process.env.SESSION_SECRET || '').trim();
  return configured.length >= 16 ? configured : EPHEMERAL_SIGNING_KEY;
}

function signSessionPayload(payload: SessionUser & { exp: number; jti: string }): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSigningKey()).update(encoded).digest('base64url');
  return `v1.${encoded}.${sig}`;
}

function verifySignedToken(rawToken: string): (SessionUser & { exp: number }) | null {
  if (!rawToken.startsWith('v1.')) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionUser & {
      exp?: number;
    };
    if (
      !parsed ||
      typeof parsed.uid !== 'string' ||
      (parsed.role !== 'admin' && parsed.role !== 'tecnico') ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    const revoked = db
      .prepare('SELECT tokenHash FROM revoked_tokens WHERE tokenHash = ?')
      .get(hashToken(rawToken));
    if (revoked) return null;
    return {
      uid: parsed.uid,
      role: parsed.role,
      displayName: String(parsed.displayName || ''),
      email: String(parsed.email || ''),
      zone: String(parsed.zone || ''),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function cleanupExpiredSessions(): void {
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expiresAt < ?').run(now);
  db.prepare('DELETE FROM revoked_tokens WHERE expiresAt < ?').run(now);
}

export function authenticateUser(
  username: string,
  password: string
): { token: string; user: SessionUser } | null {
  const cleanUser = cleanStr(username, 64).toLowerCase();
  const cleanPass = String(password ?? '').trim();
  if (!cleanUser || !cleanPass) return null;

  const row = db
    .prepare(
      'SELECT uid, username, passwordHash, displayName, email, role, zone FROM users WHERE lower(username) = ?'
    )
    .get(cleanUser) as
    | {
        uid: string;
        username: string;
        passwordHash: string;
        displayName: string;
        email: string;
        role: UserRole;
        zone: string;
      }
    | undefined;

  if (!row || !verifyPassword(cleanPass, row.passwordHash)) {
    return null;
  }

  cleanupExpiredSessions();
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const user: SessionUser = {
    uid: row.uid,
    displayName: row.displayName,
    email: row.email,
    role: row.role,
    zone: row.zone,
  };
  const rawToken = signSessionPayload({
    ...user,
    exp: expiresAt,
    jti: crypto.randomBytes(16).toString('hex'),
  });
  const tokenHash = hashToken(rawToken);

  db.prepare(
    `INSERT INTO sessions (tokenHash, uid, role, displayName, email, zone, expiresAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(tokenHash, row.uid, row.role, row.displayName, row.email, row.zone, expiresAt);

  return { token: rawToken, user };
}

export function getSessionUser(rawToken: string): SessionUser | null {
  if (!rawToken || rawToken.length < 32 || rawToken.length > 2048) return null;
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      'SELECT uid, role, displayName, email, zone, expiresAt FROM sessions WHERE tokenHash = ?'
    )
    .get(tokenHash) as (SessionUser & { expiresAt: number }) | undefined;

  if (row) {
    if (row.expiresAt < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(tokenHash);
      return null;
    }
    return {
      uid: row.uid,
      role: row.role,
      displayName: row.displayName,
      email: row.email,
      zone: row.zone,
    };
  }

  // Fallback to signed token verification across serverless instances
  const verified = verifySignedToken(rawToken);
  if (!verified) return null;
  return {
    uid: verified.uid,
    role: verified.role,
    displayName: verified.displayName,
    email: verified.email,
    zone: verified.zone,
  };
}

export function revokeSession(rawToken: string): void {
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken);
  db.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(tokenHash);
  db.prepare('INSERT OR IGNORE INTO revoked_tokens (tokenHash, expiresAt) VALUES (?, ?)').run(
    tokenHash,
    Date.now() + SESSION_TTL_MS
  );
}

// ------------------------------------------------------------------
// Repository Functions (all strictly parameterized)
// ------------------------------------------------------------------
export function getDbStats() {
  const count = (table: string) =>
    (db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number }).c;

  let sizeBytes = 0;
  try {
    sizeBytes = fs.statSync(DB_FILE_PATH).size;
  } catch {
    sizeBytes = 0;
  }
  try {
    sizeBytes += fs.statSync(`${DB_FILE_PATH}-wal`).size;
  } catch {
    // WAL file may not exist right after checkpoint
  }

  return {
    engine: 'sqlite' as const,
    driver: SQLITE_DRIVER,
    ephemeral: IS_EPHEMERAL_FS,
    fileName: path.basename(DB_FILE_PATH),
    sizeBytes,
    counts: {
      clients: count('clients'),
      payments: count('payments'),
      orders: count('installations'),
      incomes: count('incomes'),
      expenses: count('expenses'),
      plans: count('plans'),
      users: count('users'),
    },
  };
}

export function getSettings() {
  const row = db.prepare('SELECT * FROM settings WHERE id = 1').get() as Record<string, unknown>;
  return {
    companyName: String(row?.companyName || 'Fibrapin'),
    rif: String(row?.rif || ''),
    bcvRate: Number(row?.bcvRate) || 949.22,
    billingDayGrace: Number(row?.billingDayGrace) ?? 5,
    bdvDemoMode: Boolean(row?.bdvDemoMode),
    bdvMerchantCode: String(row?.bdvMerchantCode || ''),
    bdvPhone: String(row?.bdvPhone || ''),
    bdvAccountMasked: String(row?.bdvAccountMasked || ''),
  };
}

export function updateSettings(input: Record<string, unknown>): void {
  db.prepare(
    `UPDATE settings SET
      companyName = ?, rif = ?, bcvRate = ?, billingDayGrace = ?,
      bdvDemoMode = ?, bdvMerchantCode = ?, bdvPhone = ?, bdvAccountMasked = ?, updatedAt = ?
     WHERE id = 1`
  ).run(
    cleanStr(input.companyName, 80) || 'Fibrapin',
    cleanStr(input.rif, 30),
    safeNum(input.bcvRate, 949.22, 0.01, 10_000_000),
    Math.round(safeNum(input.billingDayGrace, 5, 0, 31)),
    input.bdvDemoMode === false ? 0 : 1,
    cleanStr(input.bdvMerchantCode, 40),
    cleanStr(input.bdvPhone, 24),
    cleanStr(input.bdvAccountMasked, 40),
    new Date().toISOString()
  );
}

export function listPlans(activeOnly = false) {
  const rows = activeOnly
    ? db
        .prepare('SELECT * FROM plans WHERE active = 1 ORDER BY speedMbps ASC')
        .all()
    : db.prepare('SELECT * FROM plans ORDER BY speedMbps ASC').all();

  return (rows as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    speedMbps: Number(r.speedMbps) || 0,
    monthlyFeeUsd: Number(r.monthlyFeeUsd) || 0,
    description: String(r.description || ''),
    active: Boolean(r.active),
  }));
}

export function upsertPlan(input: Record<string, unknown>, existingId?: string): string {
  const id = existingId ? cleanStr(existingId, 120) : makeId('plan');
  if (existingId) {
    db.prepare(
      `UPDATE plans SET name = ?, speedMbps = ?, monthlyFeeUsd = ?, description = ?, active = ? WHERE id = ?`
    ).run(
      cleanStr(input.name, 80),
      safeNum(input.speedMbps, 100, 1, 100_000),
      safeNum(input.monthlyFeeUsd, 20, 1, 100_000),
      cleanStr(input.description, 200),
      input.active === false ? 0 : 1,
      id
    );
  } else {
    db.prepare(
      `INSERT INTO plans (id, name, speedMbps, monthlyFeeUsd, description, active)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      cleanStr(input.name, 80),
      safeNum(input.speedMbps, 100, 1, 100_000),
      safeNum(input.monthlyFeeUsd, 20, 1, 100_000),
      cleanStr(input.description, 200),
      input.active === false ? 0 : 1
    );
  }
  return id;
}

export function listClients(maxCount = 5000) {
  const lim = Math.min(10000, Math.max(1, Math.round(safeNum(maxCount, 5000, 1, 10000))));
  const rows = db
    .prepare('SELECT * FROM clients ORDER BY cutoffDate ASC LIMIT ?')
    .all(lim) as Record<string, unknown>[];

  const grace = getSettings().billingDayGrace;
  const warnDays = Math.min(15, Math.max(1, grace || 5));

  return rows.map((r) => {
    const cutoffDate = String(r.cutoffDate || todayIso());
    return {
      id: String(r.id),
      firstName: String(r.firstName || ''),
      lastName: String(r.lastName || ''),
      cedula: String(r.cedula || ''),
      address: String(r.address || ''),
      state: String(r.state || 'Delta Amacuro'),
      municipality: String(r.municipality || ''),
      city: String(r.city || ''),
      parish: String(r.parish || ''),
      sector: String(r.sector || ''),
      zone: String(r.zone || ''),
      phone: String(r.phone || ''),
      email: String(r.email || ''),
      planName: String(r.planName || ''),
      planSpeedMbps: Number(r.planSpeedMbps) || 0,
      monthlyFeeUsd: Number(r.monthlyFeeUsd) || 0,
      installationDate: String(r.installationDate || todayIso()),
      cutoffDate,
      status: computeClientStatus(cutoffDate, warnDays),
      lastPaymentDate: String(r.lastPaymentDate || ''),
      createdBy: String(r.createdBy || ''),
    };
  });
}

export function upsertClient(
  input: Record<string, unknown>,
  uid: string,
  existingId?: string
): string {
  const now = new Date().toISOString();
  const id = existingId ? cleanStr(existingId, 120) : makeId('cli');
  const cutoffDate = safeDateIso(input.cutoffDate);
  const rawStatus = cleanStr(input.status, 24);
  const status: ClientStatus = VALID_CLIENT_STATUSES.has(rawStatus)
    ? (rawStatus as ClientStatus)
    : computeClientStatus(cutoffDate);

  const vals = [
    cleanStr(input.firstName, 80) || 'Cliente',
    cleanStr(input.lastName, 80),
    cleanStr(input.cedula, 24).toUpperCase(),
    cleanStr(input.address, 240),
    cleanStr(input.state || 'Delta Amacuro', 80),
    cleanStr(input.municipality, 80),
    cleanStr(input.city, 80),
    cleanStr(input.parish, 100),
    cleanStr(input.sector, 100),
    cleanStr(input.zone || input.sector, 100),
    cleanStr(input.phone, 32),
    cleanStr(input.email, 140),
    cleanStr(input.planName, 80),
    safeNum(input.planSpeedMbps, 0, 0, 100_000),
    safeNum(input.monthlyFeeUsd, 0, 0, 100_000),
    safeDateIso(input.installationDate),
    cutoffDate,
    status,
    safeDateIso(input.lastPaymentDate, ''),
  ];

  if (existingId) {
    db.prepare(
      `UPDATE clients SET
        firstName = ?, lastName = ?, cedula = ?, address = ?, state = ?,
        municipality = ?, city = ?, parish = ?, sector = ?, zone = ?,
        phone = ?, email = ?, planName = ?, planSpeedMbps = ?, monthlyFeeUsd = ?,
        installationDate = ?, cutoffDate = ?, status = ?, lastPaymentDate = ?, updatedAt = ?
       WHERE id = ?`
    ).run(...vals, now, id);
  } else {
    db.prepare(
      `INSERT INTO clients (
        id, firstName, lastName, cedula, address, state,
        municipality, city, parish, sector, zone,
        phone, email, planName, planSpeedMbps, monthlyFeeUsd,
        installationDate, cutoffDate, status, lastPaymentDate,
        createdBy, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, ...vals, uid, now, now);
  }
  return id;
}

export function deleteClient(clientId: string): boolean {
  const res = db.prepare('DELETE FROM clients WHERE id = ?').run(cleanStr(clientId, 120));
  return res.changes > 0;
}

export function bulkImportClients(rows: Record<string, unknown>[], uid: string): number {
  const now = new Date().toISOString();
  const insertStmt = db.prepare(
    `INSERT INTO clients (
      id, firstName, lastName, cedula, address, state,
      municipality, city, parish, sector, zone,
      phone, email, planName, planSpeedMbps, monthlyFeeUsd,
      installationDate, cutoffDate, status, lastPaymentDate,
      createdBy, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)`
  );

  const tx = db.transaction((items: Record<string, unknown>[]) => {
    let inserted = 0;
    for (const row of items) {
      const cutoffDate = safeDateIso(row.cutoffDate);
      const rawStatus = cleanStr(row.status, 24);
      const status: ClientStatus = VALID_CLIENT_STATUSES.has(rawStatus)
        ? (rawStatus as ClientStatus)
        : computeClientStatus(cutoffDate);
      insertStmt.run(
        makeId('cli'),
        cleanStr(row.firstName, 80) || 'Cliente',
        cleanStr(row.lastName, 80),
        cleanStr(row.cedula, 24).toUpperCase(),
        cleanStr(row.address, 240),
        cleanStr(row.state || 'Delta Amacuro', 80),
        cleanStr(row.municipality, 80),
        cleanStr(row.city, 80),
        cleanStr(row.parish, 100),
        cleanStr(row.sector, 100),
        cleanStr(row.zone || row.sector, 100),
        cleanStr(row.phone, 32),
        cleanStr(row.email, 140),
        cleanStr(row.planName, 80),
        safeNum(row.planSpeedMbps, 0, 0, 100_000),
        safeNum(row.monthlyFeeUsd, 0, 0, 100_000),
        safeDateIso(row.installationDate),
        cutoffDate,
        status,
        uid,
        now,
        now
      );
      inserted += 1;
    }
    return inserted;
  });

  return tx(rows);
}

export function bulkImportLegacyCsv(
  payload: {
    newClients: Record<string, unknown>[];
    existingMatches: Record<string, unknown>[];
    payments: Record<string, unknown>[];
  },
  uid: string,
  bcvRate: number,
  includeIncomes: boolean
): {
  clientsCreated: number;
  clientsUpdated: number;
  paymentsCreated: number;
  clientIdMap: Record<string, string>;
} {
  const safeRate = safeNum(bcvRate, 949.22, 0.01, 10_000_000);
  const now = new Date().toISOString();

  const insertClient = db.prepare(
    `INSERT INTO clients (
      id, firstName, lastName, cedula, address, state,
      municipality, city, parish, sector, zone,
      phone, email, planName, planSpeedMbps, monthlyFeeUsd,
      installationDate, cutoffDate, status, lastPaymentDate,
      createdBy, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, 'Delta Amacuro', 'Tucupita', 'Tucupita', '', ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const updateExistingClient = db.prepare(
    `UPDATE clients SET
      cutoffDate = ?, lastPaymentDate = ?, status = ?,
      sector = CASE WHEN sector = '' THEN ? ELSE sector END,
      zone = CASE WHEN zone = '' THEN ? ELSE zone END,
      updatedAt = ?
     WHERE id = ?`
  );

  const insertPayment = db.prepare(
    `INSERT INTO payments (
      id, clientId, clientName, cedula, reference, originBank, payerPhone, payerCedula,
      amountBs, amountUsd, bcvRate, paymentDate, monthCovered, method, status,
      bdvResponseCode, bdvConciliationId, bdvMode, notes, createdBy, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmado', 'CSV', '', 'demo', ?, ?, ?)`
  );

  const insertIncome = db.prepare(
    `INSERT INTO incomes (
      id, description, category, amountUsd, amountBs, bcvRate, date, paymentId, clientName, method, createdBy, createdAt
    ) VALUES (?, ?, 'mensualidad', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    const clientIdMap = new Map<string, string>();
    const clientCedulaMap = new Map<string, string>();
    let clientsCreated = 0;
    let clientsUpdated = 0;
    let paymentsCreated = 0;

    for (const c of payload.newClients) {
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

      insertClient.run(
        id,
        cleanStr(c.firstName, 80) || 'Cliente',
        cleanStr(c.lastName, 80),
        cedula,
        cleanStr(c.address, 240) || 'Delta Amacuro',
        sector,
        sector,
        cleanStr(c.phone, 32),
        cleanStr(c.planName, 80) || 'Fibra Hogar',
        safeNum(c.planSpeedMbps, 0, 0, 100_000),
        safeNum(c.monthlyFeeUsd, 0, 0, 100_000),
        safeDateIso(c.installationDate),
        cutoffDate,
        status,
        safeDateIso(c.lastPaymentDate, ''),
        uid,
        now,
        now
      );
      clientsCreated += 1;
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

      const res = updateExistingClient.run(
        cutoffDate,
        safeDateIso(m.lastPaymentDate, ''),
        status,
        sector,
        sector,
        now,
        existingId
      );
      if (res.changes > 0) clientsUpdated += 1;
    }

    for (const p of payload.payments) {
      const clientKey = cleanStr(p.clientKey, 200);
      const clientId =
        cleanStr(p.existingClientId, 120) || clientIdMap.get(clientKey) || makeId('cli');
      const cedula = cleanStr(p.cedula, 24).toUpperCase() || clientCedulaMap.get(clientKey) || 'P-0000000';
      const amountUsd = safeNum(p.amountUsd, 0, 0, 10_000_000);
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

      insertPayment.run(
        paymentId,
        clientId,
        fullName,
        cedula,
        cleanStr(p.reference, 40) || `MIG-${paymentDate.replace(/-/g, '')}`,
        originBank,
        cleanStr(p.phone, 32),
        cedula,
        amountBs,
        Number(amountUsd.toFixed(2)),
        safeRate,
        paymentDate,
        monthCovered,
        method,
        cleanStr(`Importado CSV anterior · ${rawMethod}`, 240),
        uid,
        now
      );
      paymentsCreated += 1;

      if (includeIncomes) {
        insertIncome.run(
          makeId('inc'),
          cleanStr(`Mensualidad ${monthCovered} — ${fullName}`, 200),
          Number(amountUsd.toFixed(2)),
          amountBs,
          safeRate,
          paymentDate,
          paymentId,
          fullName,
          method,
          uid,
          now
        );
      }
    }

    return {
      clientsCreated,
      clientsUpdated,
      paymentsCreated,
      clientIdMap: Object.fromEntries(clientIdMap.entries()),
    };
  });

  return tx();
}

export function listPayments(maxCount = 2000) {
  const lim = Math.min(10000, Math.max(1, Math.round(safeNum(maxCount, 2000, 1, 10000))));
  const rows = db
    .prepare('SELECT * FROM payments ORDER BY paymentDate DESC, createdAt DESC LIMIT ?')
    .all(lim) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    clientId: String(r.clientId || ''),
    clientName: String(r.clientName || ''),
    cedula: String(r.cedula || ''),
    reference: String(r.reference || ''),
    originBank: String(r.originBank || ''),
    payerPhone: String(r.payerPhone || ''),
    payerCedula: String(r.payerCedula || ''),
    amountBs: Number(r.amountBs) || 0,
    amountUsd: Number(r.amountUsd) || 0,
    bcvRate: Number(r.bcvRate) || 1,
    paymentDate: String(r.paymentDate || todayIso()),
    monthCovered: String(r.monthCovered || ''),
    method: (VALID_PAYMENT_METHODS.has(String(r.method))
      ? String(r.method)
      : 'pago_movil_bdv') as PaymentMethod,
    status: (VALID_PAYMENT_STATUSES.has(String(r.status))
      ? String(r.status)
      : 'confirmado') as PaymentStatus,
    bdvResponseCode: String(r.bdvResponseCode || ''),
    bdvConciliationId: String(r.bdvConciliationId || ''),
    bdvMode: String(r.bdvMode) === 'produccion' ? 'produccion' : 'demo',
    notes: String(r.notes || ''),
    createdBy: String(r.createdBy || ''),
  }));
}

export function recordPaymentAtomic(input: Record<string, unknown>, uid: string): string {
  const clientId = cleanStr(input.clientId, 120);
  const clientRow = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId) as
    | Record<string, unknown>
    | undefined;
  if (!clientRow) {
    throw new Error('Cliente no encontrado.');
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
  const clientName = `${String(clientRow.firstName || '')} ${String(clientRow.lastName || '')}`.trim();
  const paymentId = makeId('pay');
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO payments (
        id, clientId, clientName, cedula, reference, originBank, payerPhone, payerCedula,
        amountBs, amountUsd, bcvRate, paymentDate, monthCovered, method, status,
        bdvResponseCode, bdvConciliationId, bdvMode, notes, createdBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo', ?, ?, ?)`
    ).run(
      paymentId,
      clientId,
      cleanStr(clientName, 160),
      cleanStr(clientRow.cedula, 24),
      cleanStr(input.reference, 40),
      cleanStr(input.originBank, 80),
      cleanStr(input.payerPhone, 32),
      cleanStr(input.payerCedula, 24),
      amountBs,
      amountUsd,
      bcvRate,
      paymentDate,
      monthCovered,
      method,
      status,
      cleanStr(input.bdvResponseCode, 20),
      cleanStr(input.bdvConciliationId, 80),
      cleanStr(input.notes, 240),
      uid,
      now
    );

    if (status === 'confirmado') {
      const currentCutoff = String(clientRow.cutoffDate || todayIso());
      const baseDate = currentCutoff >= todayIso() ? currentCutoff : paymentDate;
      const newCutoff = addOneMonth(baseDate);
      db.prepare(
        `UPDATE clients SET cutoffDate = ?, status = 'activo', lastPaymentDate = ?, updatedAt = ? WHERE id = ?`
      ).run(newCutoff, paymentDate, now, clientId);

      db.prepare(
        `INSERT INTO incomes (
          id, description, category, amountUsd, amountBs, bcvRate, date, paymentId, clientName, method, createdBy, createdAt
        ) VALUES (?, ?, 'mensualidad', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        makeId('inc'),
        cleanStr(`Mensualidad ${monthCovered} — ${clientName}`, 200),
        amountUsd,
        amountBs,
        bcvRate,
        paymentDate,
        paymentId,
        cleanStr(clientName, 160),
        method,
        uid,
        now
      );
    }
  });

  tx();
  return paymentId;
}

export function listInstallations(user: SessionUser, maxCount = 500) {
  const lim = Math.min(2000, Math.max(1, Math.round(safeNum(maxCount, 500, 1, 2000))));
  const rows =
    user.role === 'admin'
      ? (db
          .prepare('SELECT * FROM installations ORDER BY scheduledDate DESC LIMIT ?')
          .all(lim) as Record<string, unknown>[])
      : (db
          .prepare(
            `SELECT * FROM installations
             WHERE status = 'disponible' OR assignedTechId = ?
             ORDER BY scheduledDate DESC LIMIT ?`
          )
          .all(user.uid, lim) as Record<string, unknown>[]);

  return rows.map((r) => ({
    id: String(r.id),
    clientName: String(r.clientName || ''),
    cedula: String(r.cedula || ''),
    phone: String(r.phone || ''),
    address: String(r.address || ''),
    zone: String(r.zone || ''),
    planName: String(r.planName || ''),
    planSpeedMbps: Number(r.planSpeedMbps) || 0,
    scheduledDate: String(r.scheduledDate || todayIso()),
    status: String(r.status || 'disponible') as OrderStatus,
    assignedTechId: String(r.assignedTechId || ''),
    assignedTechName: String(r.assignedTechName || ''),
    notes: String(r.notes || ''),
    ontSerial: String(r.ontSerial || ''),
    powerDbm: String(r.powerDbm || ''),
    completionNotes: String(r.completionNotes || ''),
    createdBy: String(r.createdBy || ''),
  }));
}

export function createInstallation(input: Record<string, unknown>, uid: string): string {
  const id = makeId('ord');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO installations (
      id, clientName, cedula, phone, address, zone, planName, planSpeedMbps, scheduledDate,
      status, assignedTechId, assignedTechName, notes, ontSerial, powerDbm, completionNotes,
      createdBy, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'disponible', '', '', ?, '', '', '', ?, ?, ?)`
  ).run(
    id,
    cleanStr(input.clientName, 160),
    cleanStr(input.cedula, 24).toUpperCase(),
    cleanStr(input.phone, 32),
    cleanStr(input.address, 240),
    cleanStr(input.zone, 100),
    cleanStr(input.planName, 80),
    safeNum(input.planSpeedMbps, 0, 0, 100_000),
    safeDateIso(input.scheduledDate),
    cleanStr(input.notes, 300),
    uid,
    now,
    now
  );
  return id;
}

export function claimInstallation(orderId: string, user: SessionUser): 'ok' | 'not_found' | 'forbidden' {
  const id = cleanStr(orderId, 120);
  const row = db.prepare('SELECT status, assignedTechId FROM installations WHERE id = ?').get(id) as
    | { status: string; assignedTechId: string }
    | undefined;
  if (!row) return 'not_found';
  if (user.role !== 'admin' && row.status !== 'disponible' && row.assignedTechId !== user.uid) {
    return 'forbidden';
  }
  db.prepare(
    `UPDATE installations SET status = 'en_progreso', assignedTechId = ?, assignedTechName = ?, updatedAt = ? WHERE id = ?`
  ).run(user.uid, cleanStr(user.displayName, 120), new Date().toISOString(), id);
  return 'ok';
}

export function releaseInstallation(orderId: string, user: SessionUser): 'ok' | 'not_found' | 'forbidden' {
  const id = cleanStr(orderId, 120);
  const row = db.prepare('SELECT assignedTechId FROM installations WHERE id = ?').get(id) as
    | { assignedTechId: string }
    | undefined;
  if (!row) return 'not_found';
  if (user.role !== 'admin' && row.assignedTechId !== user.uid) {
    return 'forbidden';
  }
  db.prepare(
    `UPDATE installations SET status = 'disponible', assignedTechId = '', assignedTechName = '', updatedAt = ? WHERE id = ?`
  ).run(new Date().toISOString(), id);
  return 'ok';
}

export function completeInstallation(
  orderId: string,
  input: Record<string, unknown>,
  user: SessionUser
): 'ok' | 'not_found' | 'forbidden' {
  const id = cleanStr(orderId, 120);
  const row = db.prepare('SELECT assignedTechId FROM installations WHERE id = ?').get(id) as
    | { assignedTechId: string }
    | undefined;
  if (!row) return 'not_found';
  if (user.role !== 'admin' && row.assignedTechId !== user.uid) {
    return 'forbidden';
  }
  db.prepare(
    `UPDATE installations SET status = 'completada', ontSerial = ?, powerDbm = ?, completionNotes = ?, updatedAt = ? WHERE id = ?`
  ).run(
    cleanStr(input.ontSerial, 64),
    cleanStr(input.powerDbm, 24),
    cleanStr(input.completionNotes, 300),
    new Date().toISOString(),
    id
  );
  return 'ok';
}

export function deleteInstallation(orderId: string): boolean {
  const res = db.prepare('DELETE FROM installations WHERE id = ?').run(cleanStr(orderId, 120));
  return res.changes > 0;
}

export function listIncomes(maxCount = 2000) {
  const lim = Math.min(10000, Math.max(1, Math.round(safeNum(maxCount, 2000, 1, 10000))));
  const rows = db
    .prepare('SELECT * FROM incomes ORDER BY date DESC, createdAt DESC LIMIT ?')
    .all(lim) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    description: String(r.description || ''),
    category: String(r.category || 'otros'),
    amountUsd: Number(r.amountUsd) || 0,
    amountBs: Number(r.amountBs) || 0,
    bcvRate: Number(r.bcvRate) || 1,
    date: String(r.date || todayIso()),
    paymentId: String(r.paymentId || ''),
    clientName: String(r.clientName || ''),
    method: String(r.method || ''),
    createdBy: String(r.createdBy || ''),
  }));
}

export function createIncome(input: Record<string, unknown>, uid: string): string {
  const id = makeId('inc');
  const category = VALID_INCOME_CATEGORIES.has(String(input.category))
    ? String(input.category)
    : 'otros';
  db.prepare(
    `INSERT INTO incomes (
      id, description, category, amountUsd, amountBs, bcvRate, date, paymentId, clientName, method, createdBy, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`
  ).run(
    id,
    cleanStr(input.description, 200),
    category,
    Number(safeNum(input.amountUsd, 0, 0, 10_000_000).toFixed(2)),
    Number(safeNum(input.amountBs, 0, 0, 1_000_000_000).toFixed(2)),
    safeNum(input.bcvRate, 949.22, 0.01, 10_000_000),
    safeDateIso(input.date),
    cleanStr(input.clientName, 160),
    cleanStr(input.method, 40),
    uid,
    new Date().toISOString()
  );
  return id;
}

export function deleteIncome(id: string): boolean {
  return db.prepare('DELETE FROM incomes WHERE id = ?').run(cleanStr(id, 120)).changes > 0;
}

export function listExpenses(maxCount = 1000) {
  const lim = Math.min(10000, Math.max(1, Math.round(safeNum(maxCount, 1000, 1, 10000))));
  const rows = db
    .prepare('SELECT * FROM expenses ORDER BY date DESC, createdAt DESC LIMIT ?')
    .all(lim) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    description: String(r.description || ''),
    category: String(r.category || 'otros'),
    amountUsd: Number(r.amountUsd) || 0,
    amountBs: Number(r.amountBs) || 0,
    bcvRate: Number(r.bcvRate) || 1,
    date: String(r.date || todayIso()),
    paymentMethod: String(r.paymentMethod || ''),
    vendor: String(r.vendor || ''),
    receiptRef: String(r.receiptRef || ''),
    createdBy: String(r.createdBy || ''),
  }));
}

export function createExpense(input: Record<string, unknown>, uid: string): string {
  const id = makeId('exp');
  const category = VALID_EXPENSE_CATEGORIES.has(String(input.category))
    ? String(input.category)
    : 'otros';
  db.prepare(
    `INSERT INTO expenses (
      id, description, category, amountUsd, amountBs, bcvRate, date, paymentMethod, vendor, receiptRef, createdBy, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    cleanStr(input.description, 200),
    category,
    Number(safeNum(input.amountUsd, 0, 0, 10_000_000).toFixed(2)),
    Number(safeNum(input.amountBs, 0, 0, 1_000_000_000).toFixed(2)),
    safeNum(input.bcvRate, 949.22, 0.01, 10_000_000),
    safeDateIso(input.date),
    cleanStr(input.paymentMethod, 40),
    cleanStr(input.vendor, 120),
    cleanStr(input.receiptRef, 60),
    uid,
    new Date().toISOString()
  );
  return id;
}

export function deleteExpense(id: string): boolean {
  return db.prepare('DELETE FROM expenses WHERE id = ?').run(cleanStr(id, 120)).changes > 0;
}

export function listUsers(): SessionUser[] {
  const rows = db
    .prepare('SELECT uid, displayName, email, role, zone FROM users ORDER BY createdAt ASC')
    .all() as SessionUser[];
  return rows;
}

export function updateUserRole(targetUid: string, newRole: UserRole): boolean {
  if (newRole !== 'admin' && newRole !== 'tecnico') return false;
  const res = db
    .prepare('UPDATE users SET role = ? WHERE uid = ?')
    .run(newRole, cleanStr(targetUid, 120));
  if (res.changes > 0) {
    db.prepare('UPDATE sessions SET role = ? WHERE uid = ?').run(newRole, cleanStr(targetUid, 120));
    return true;
  }
  return false;
}

export function clearData(options: { demoOnly: boolean; keepPlans: boolean }): number {
  const tables = options.keepPlans
    ? ['clients', 'payments', 'installations', 'incomes', 'expenses']
    : ['clients', 'payments', 'installations', 'incomes', 'expenses', 'plans'];

  const tx = db.transaction(() => {
    let removed = 0;
    for (const table of tables) {
      if (!options.demoOnly) {
        const res = db.prepare(`DELETE FROM ${table}`).run();
        removed += res.changes;
      } else {
        const ids = db.prepare(`SELECT id FROM ${table}`).all() as { id: string }[];
        const delStmt = db.prepare(`DELETE FROM ${table} WHERE id = ?`);
        for (const row of ids) {
          if (isSeededId(row.id)) {
            removed += delStmt.run(row.id).changes;
          }
        }
      }
    }
    setMeta('demo_seeded', 'cleared');
    return removed;
  });

  return tx();
}

export function migrateLocalSnapshot(
  snapshot: {
    clients?: Record<string, unknown>[];
    payments?: Record<string, unknown>[];
    orders?: Record<string, unknown>[];
    incomes?: Record<string, unknown>[];
    expenses?: Record<string, unknown>[];
    plans?: Record<string, unknown>[];
  },
  uid: string
): { imported: number } {
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    let imported = 0;

    const insertPlan = db.prepare(
      `INSERT OR IGNORE INTO plans (id, name, speedMbps, monthlyFeeUsd, description, active)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const p of snapshot.plans || []) {
      const id = cleanStr(p.id, 120) || makeId('plan');
      if (isSeededId(id)) continue;
      imported += insertPlan.run(
        id,
        cleanStr(p.name, 80),
        safeNum(p.speedMbps, 0, 0, 100_000),
        safeNum(p.monthlyFeeUsd, 0, 0, 100_000),
        cleanStr(p.description, 200),
        p.active === false ? 0 : 1
      ).changes;
    }

    const insertClient = db.prepare(
      `INSERT OR IGNORE INTO clients (
        id, firstName, lastName, cedula, address, state, municipality, city, parish, sector, zone,
        phone, email, planName, planSpeedMbps, monthlyFeeUsd, installationDate, cutoffDate, status,
        lastPaymentDate, createdBy, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const c of snapshot.clients || []) {
      const id = cleanStr(c.id, 120) || makeId('cli');
      if (isSeededId(id)) continue;
      const cutoffDate = safeDateIso(c.cutoffDate);
      imported += insertClient.run(
        id,
        cleanStr(c.firstName, 80) || 'Cliente',
        cleanStr(c.lastName, 80),
        cleanStr(c.cedula, 24).toUpperCase(),
        cleanStr(c.address, 240),
        cleanStr(c.state || 'Delta Amacuro', 80),
        cleanStr(c.municipality, 80),
        cleanStr(c.city, 80),
        cleanStr(c.parish, 100),
        cleanStr(c.sector, 100),
        cleanStr(c.zone || c.sector, 100),
        cleanStr(c.phone, 32),
        cleanStr(c.email, 140),
        cleanStr(c.planName, 80),
        safeNum(c.planSpeedMbps, 0, 0, 100_000),
        safeNum(c.monthlyFeeUsd, 0, 0, 100_000),
        safeDateIso(c.installationDate),
        cutoffDate,
        computeClientStatus(cutoffDate),
        safeDateIso(c.lastPaymentDate, ''),
        uid,
        now,
        now
      ).changes;
    }

    const insertPayment = db.prepare(
      `INSERT OR IGNORE INTO payments (
        id, clientId, clientName, cedula, reference, originBank, payerPhone, payerCedula,
        amountBs, amountUsd, bcvRate, paymentDate, monthCovered, method, status,
        bdvResponseCode, bdvConciliationId, bdvMode, notes, createdBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo', ?, ?, ?)`
    );
    for (const p of snapshot.payments || []) {
      const id = cleanStr(p.id, 120) || makeId('pay');
      if (isSeededId(id)) continue;
      const method = VALID_PAYMENT_METHODS.has(String(p.method))
        ? String(p.method)
        : 'pago_movil_bdv';
      const status = VALID_PAYMENT_STATUSES.has(String(p.status))
        ? String(p.status)
        : 'confirmado';
      imported += insertPayment.run(
        id,
        cleanStr(p.clientId, 120),
        cleanStr(p.clientName, 160),
        cleanStr(p.cedula, 24),
        cleanStr(p.reference, 40),
        cleanStr(p.originBank, 80),
        cleanStr(p.payerPhone, 32),
        cleanStr(p.payerCedula, 24),
        safeNum(p.amountBs, 0, 0, 1_000_000_000),
        safeNum(p.amountUsd, 0, 0, 10_000_000),
        safeNum(p.bcvRate, 949.22, 0.01, 10_000_000),
        safeDateIso(p.paymentDate),
        cleanStr(p.monthCovered, 40),
        method,
        status,
        cleanStr(p.bdvResponseCode, 20),
        cleanStr(p.bdvConciliationId, 80),
        cleanStr(p.notes, 240),
        uid,
        now
      ).changes;
    }

    const insertOrder = db.prepare(
      `INSERT OR IGNORE INTO installations (
        id, clientName, cedula, phone, address, zone, planName, planSpeedMbps, scheduledDate,
        status, assignedTechId, assignedTechName, notes, ontSerial, powerDbm, completionNotes,
        createdBy, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const o of snapshot.orders || []) {
      const id = cleanStr(o.id, 120) || makeId('ord');
      if (isSeededId(id)) continue;
      const status = ['disponible', 'en_progreso', 'completada', 'cancelada'].includes(
        String(o.status)
      )
        ? String(o.status)
        : 'disponible';
      imported += insertOrder.run(
        id,
        cleanStr(o.clientName, 160),
        cleanStr(o.cedula, 24),
        cleanStr(o.phone, 32),
        cleanStr(o.address, 240),
        cleanStr(o.zone, 100),
        cleanStr(o.planName, 80),
        safeNum(o.planSpeedMbps, 0, 0, 100_000),
        safeDateIso(o.scheduledDate),
        status,
        cleanStr(o.assignedTechId, 120),
        cleanStr(o.assignedTechName, 120),
        cleanStr(o.notes, 300),
        cleanStr(o.ontSerial, 64),
        cleanStr(o.powerDbm, 24),
        cleanStr(o.completionNotes, 300),
        uid,
        now,
        now
      ).changes;
    }

    const insertIncome = db.prepare(
      `INSERT OR IGNORE INTO incomes (
        id, description, category, amountUsd, amountBs, bcvRate, date, paymentId, clientName, method, createdBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const inc of snapshot.incomes || []) {
      const id = cleanStr(inc.id, 120) || makeId('inc');
      if (isSeededId(id)) continue;
      const cat = VALID_INCOME_CATEGORIES.has(String(inc.category))
        ? String(inc.category)
        : 'otros';
      imported += insertIncome.run(
        id,
        cleanStr(inc.description, 200),
        cat,
        safeNum(inc.amountUsd, 0, 0, 10_000_000),
        safeNum(inc.amountBs, 0, 0, 1_000_000_000),
        safeNum(inc.bcvRate, 949.22, 0.01, 10_000_000),
        safeDateIso(inc.date),
        cleanStr(inc.paymentId, 120),
        cleanStr(inc.clientName, 160),
        cleanStr(inc.method, 40),
        uid,
        now
      ).changes;
    }

    const insertExpense = db.prepare(
      `INSERT OR IGNORE INTO expenses (
        id, description, category, amountUsd, amountBs, bcvRate, date, paymentMethod, vendor, receiptRef, createdBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const exp of snapshot.expenses || []) {
      const id = cleanStr(exp.id, 120) || makeId('exp');
      if (isSeededId(id)) continue;
      const cat = VALID_EXPENSE_CATEGORIES.has(String(exp.category))
        ? String(exp.category)
        : 'otros';
      imported += insertExpense.run(
        id,
        cleanStr(exp.description, 200),
        cat,
        safeNum(exp.amountUsd, 0, 0, 10_000_000),
        safeNum(exp.amountBs, 0, 0, 1_000_000_000),
        safeNum(exp.bcvRate, 949.22, 0.01, 10_000_000),
        safeDateIso(exp.date),
        cleanStr(exp.paymentMethod, 40),
        cleanStr(exp.vendor, 120),
        cleanStr(exp.receiptRef, 60),
        uid,
        now
      ).changes;
    }

    if (imported > 0) {
      setMeta('demo_seeded', 'true');
    }

    return { imported };
  });

  return tx();
}

export function exportJsonBackup() {
  return {
    exportedAt: new Date().toISOString(),
    engine: 'sqlite',
    settings: getSettings(),
    plans: listPlans(false),
    clients: listClients(10000),
    payments: listPayments(10000),
    installations: db.prepare('SELECT * FROM installations ORDER BY scheduledDate DESC').all(),
    incomes: listIncomes(10000),
    expenses: listExpenses(10000),
  };
}
