import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  authenticateUser,
  bulkImportClients,
  bulkImportLegacyCsv,
  claimInstallation,
  clearData,
  completeInstallation,
  createExpense,
  createIncome,
  createInstallation,
  deleteClient,
  deleteExpense,
  deleteIncome,
  deleteInstallation,
  exportJsonBackup,
  getDbStats,
  getSessionUser,
  getSettings,
  listClients,
  listExpenses,
  listIncomes,
  listInstallations,
  listPayments,
  listPlans,
  listUsers,
  migrateLocalSnapshot,
  recordPaymentAtomic,
  releaseInstallation,
  revokeSession,
  seedDemoRecords,
  updateSettings,
  updateUserRole,
  upsertClient,
  upsertPlan,
} from './server/db.ts';
import type { SessionUser } from './server/db.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// ------------------------------------------------------------------
// In-memory caches to keep public APIs fast & polite
// ------------------------------------------------------------------
interface RatesPayload {
  bcv: { value: number; updatedAt: string; source: string };
  euro: { value: number; updatedAt: string; source: string };
  binance: { value: number; updatedAt: string; source: string; samples: number };
  paralelo: { value: number; updatedAt: string; source: string };
  fetchedAt: string;
}

let ratesCache: { ts: number; data: RatesPayload } | null = null;
const RATES_TTL_MS = 60_000;

interface GeoMunicipality {
  municipio: string;
  capital: string;
  ciudades: string[];
  parroquias: {
    nombre: string;
    sectores: string[];
  }[];
}

let geoCache: { ts: number; data: { estado: string; source: string; municipios: GeoMunicipality[] } } | null = null;
const GEO_TTL_MS = 6 * 60 * 60 * 1000;
const sectorsCache = new Map<string, { ts: number; sectores: string[] }>();

// Official cities and common local sectors for Delta Amacuro parishes
// (merged with live public JSON API from zokeber/venezuela-json and OpenStreetMap Nominatim)
const DELTA_ENRICHMENT: Record<
  string,
  {
    ciudades: string[];
    parroquiasFallback: string[];
    sectoresByParroquia: Record<string, string[]>;
  }
> = {
  Tucupita: {
    ciudades: ['Tucupita', 'San Rafael', 'Paloma', 'La Horqueta', 'Carapal de Guara', 'Volcán'],
    parroquiasFallback: [
      'San José',
      'José Vidal Marcano',
      'Juan Millán',
      'Leonardo Ruiz Pineda',
      'Mariscal Antonio José de Sucre',
      'Monseñor Argimiro García',
      'San Rafael',
      'Virgen del Valle',
    ],
    sectoresByParroquia: {
      'San José': ['Centro', 'Calle Bolívar', 'Calle Pativilca', 'Calle Tucupita', 'Las Mercedes', 'El Torno', 'Calle Petión'],
      'José Vidal Marcano': ['Carapal de Guara', 'Hacienda del Medio', 'Los Cocos', 'Brisas del Orinoco', 'San Juan', 'Cocuina'],
      'Juan Millán': ['Boca de Macareo', 'Palo Blanco', 'Las Parcelas', 'El Caigual', 'Guara'],
      'Leonardo Ruiz Pineda': ['Paloma', 'Villa Bolivariana', 'Urbanización Las Lomas', 'El Garcero', 'Brisas del Aeropuerto', 'Santa Cruz'],
      'Mariscal Antonio José de Sucre': ['Delfín Mendoza', 'Calle 19 de Abril', 'La Perimetral', 'Los Chaguaramos', 'Ciudadela', 'Barrio Libertad'],
      'Monseñor Argimiro García': ['Urbanización San Rafael', 'Los Cedros', 'El Samán', 'Rómulo Gallegos', 'La Manga', 'El Progreso'],
      'San Rafael': ['San Rafael Centro', 'Carretera Nacional', 'Pinto Salinas', 'Alí Primera', '23 de Enero', 'El Zamuro'],
      'Virgen del Valle': ['La Horqueta', 'Los Güires', 'El Moriche', 'Vuelta Larga', 'La Florida', 'Cocalito'],
    },
  },
  Casacoima: {
    ciudades: ['Sierra Imataca', 'El Triunfo', 'Piacoa', 'Santa Catalina', 'Río Grande'],
    parroquiasFallback: [
      'Imataca',
      'Juan Bautista Arismendi',
      'Manuel Piar',
      'Rómulo Gallegos',
    ],
    sectoresByParroquia: {
      Imataca: ['Sierra Imataca Centro', 'Las Brisas', 'El Mirador', 'Moruca', 'Los Pinos', 'Calle Principal'],
      'Juan Bautista Arismendi': ['Piacoa Centro', 'La Isla', 'El Caño', 'San Salvador', 'Sector La Plaza'],
      'Manuel Piar': ['El Triunfo', 'Santa Catalina', 'La Esperanza', 'El Calvario', 'Sector El Estadio'],
      'Rómulo Gallegos': ['Santa Catalina', 'Boca de Caño', 'Río Grande', 'La Fortuna'],
    },
  },
  Pedernales: {
    ciudades: ['Pedernales', 'Capure', 'Isla de Plata'],
    parroquiasFallback: ['Pedernales', 'Luis Beltrán Prieto Figueroa'],
    sectoresByParroquia: {
      Pedernales: ['Pedernales Centro', 'Sector El Muelle', 'La Playa', 'El Centro Cívico', 'Los Cocos'],
      'Luis Beltrán Prieto Figueroa': ['Capure', 'Boca de Serpiente', 'El Caño Capure', 'Sector La Iglesia'],
    },
  },
  'Antonio Díaz': {
    ciudades: ['Curiapo', 'San Francisco de Guayo', 'Araguaimujo', 'Manoa', 'Boca de Cuyubini'],
    parroquiasFallback: [
      'Curiapo',
      'Almirante Luis Brión',
      'Francisco Aniceto Lugo',
      'Manuel Renaud',
      'Padre Barral',
      'Santos de Abelgas',
    ],
    sectoresByParroquia: {
      Curiapo: ['Curiapo Centro', 'Sector El Muelle', 'Guamal', 'Los Mangos'],
      'Almirante Luis Brión': ['Manoa', 'El Toro', 'Sacupana'],
      'Francisco Aniceto Lugo': ['Boca de Cuyubini', 'Nabasanuka', 'San José de Amacuro'],
      'Manuel Renaud': ['Araguabisi', 'Guayo', 'Murako'],
      'Padre Barral': ['San Francisco de Guayo', 'Murako', 'Jobure'],
      'Santos de Abelgas': ['Araguaimujo', 'Winikina', 'Barranquilla'],
    },
  },
};

function normalizeParishName(raw: string, municipio: string): string {
  const clean = raw
    .replace(/\s*\(.*?\)\s*/g, '')
    .replace(/\s+Caparal de Guara/i, '')
    .replace(/\s+Paloma/i, '')
    .replace(/\s+San Rafael$/i, '')
    .replace(/\s+Moruca/i, '')
    .replace(/\s+Piacoa/i, '')
    .replace(/\s+Santa Catalina/i, '')
    .replace(/\s+Boca de Cuyubini/i, '')
    .replace(/\s*Ruíz\s*/i, ' Ruiz ')
    .trim();
  if (municipio === 'Tucupita' && clean.toLowerCase().startsWith('monseñor argimiro')) {
    return 'Monseñor Argimiro García';
  }
  return clean || raw.trim();
}

async function fetchJsonWithTimeout(url: string, init?: RequestInit, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function getLiveRates(forceRefresh = false): Promise<RatesPayload> {
  if (!forceRefresh && ratesCache && Date.now() - ratesCache.ts < RATES_TTL_MS) {
    return ratesCache.data;
  }

  const nowIso = new Date().toISOString();
  const [bcvRes, eurRes, parRes, binanceRes] = await Promise.allSettled([
    fetchJsonWithTimeout('https://ve.dolarapi.com/v1/dolares/oficial'),
    fetchJsonWithTimeout('https://ve.dolarapi.com/v1/euros/oficial'),
    fetchJsonWithTimeout('https://ve.dolarapi.com/v1/dolares/paralelo'),
    fetchJsonWithTimeout('https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; Fibrapin/1.0)',
      },
      body: JSON.stringify({
        asset: 'USDT',
        fiat: 'VES',
        merchantCheck: false,
        page: 1,
        payTypes: [],
        publisherType: null,
        rows: 8,
        tradeType: 'BUY',
      }),
    }),
  ]);

  const bcvVal =
    bcvRes.status === 'fulfilled' && Number(bcvRes.value?.promedio) > 0
      ? Number(bcvRes.value.promedio)
      : ratesCache?.data.bcv.value || 949.22;

  const eurVal =
    eurRes.status === 'fulfilled' && Number(eurRes.value?.promedio) > 0
      ? Number(eurRes.value.promedio)
      : ratesCache?.data.euro.value || 1012.83;

  const parVal =
    parRes.status === 'fulfilled' && Number(parRes.value?.promedio) > 0
      ? Number(parRes.value.promedio)
      : ratesCache?.data.paralelo.value || 1095.99;

  let binanceVal = parVal;
  let binanceSource = 'Paralelo (respaldo DolarApi)';
  let binanceSamples = 0;

  if (binanceRes.status === 'fulfilled' && Array.isArray(binanceRes.value?.data)) {
    const prices = binanceRes.value.data
      .map((ad: { adv?: { price?: string } }) => Number(ad?.adv?.price))
      .filter((n: number) => Number.isFinite(n) && n > 0)
      .slice(0, 5);
    if (prices.length > 0) {
      binanceVal = prices.reduce((s: number, p: number) => s + p, 0) / prices.length;
      binanceSource = 'Binance P2P USDT/VES';
      binanceSamples = prices.length;
    }
  } else if (ratesCache?.data.binance.value) {
    binanceVal = ratesCache.data.binance.value;
    binanceSource = ratesCache.data.binance.source;
    binanceSamples = ratesCache.data.binance.samples;
  }

  const data: RatesPayload = {
    bcv: {
      value: Number(bcvVal.toFixed(2)),
      updatedAt:
        bcvRes.status === 'fulfilled' ? String(bcvRes.value?.fechaActualizacion || nowIso) : nowIso,
      source: 'BCV Oficial (DolarApi)',
    },
    euro: {
      value: Number(eurVal.toFixed(2)),
      updatedAt:
        eurRes.status === 'fulfilled' ? String(eurRes.value?.fechaActualizacion || nowIso) : nowIso,
      source: 'EUR Oficial (DolarApi)',
    },
    binance: {
      value: Number(binanceVal.toFixed(2)),
      updatedAt: nowIso,
      source: binanceSource,
      samples: binanceSamples,
    },
    paralelo: {
      value: Number(parVal.toFixed(2)),
      updatedAt:
        parRes.status === 'fulfilled' ? String(parRes.value?.fechaActualizacion || nowIso) : nowIso,
      source: 'Paralelo (DolarApi)',
    },
    fetchedAt: nowIso,
  };

  ratesCache = { ts: Date.now(), data };
  return data;
}

async function getDeltaAmacuroGeo(): Promise<{
  estado: string;
  source: string;
  municipios: GeoMunicipality[];
}> {
  if (geoCache && Date.now() - geoCache.ts < GEO_TTL_MS) {
    return geoCache.data;
  }

  let source = 'Catálogo oficial INE Delta Amacuro';
  let municipiosRaw: { municipio: string; capital: string; parroquias: string[] }[] = [];

  try {
    const allStates = await fetchJsonWithTimeout(
      'https://raw.githubusercontent.com/zokeber/venezuela-json/master/venezuela.json',
      undefined,
      6500
    );
    if (Array.isArray(allStates)) {
      const delta = allStates.find(
        (s: { estado?: string }) =>
          String(s?.estado || '').toLowerCase().includes('delta amacuro')
      );
      if (delta && Array.isArray(delta.municipios)) {
        municipiosRaw = delta.municipios;
        source = 'API Pública Venezuela JSON (GitHub) + INE';
      }
    }
  } catch {
    // Fallback to built-in official Delta Amacuro list
  }

  const orderedNames = ['Tucupita', 'Casacoima', 'Pedernales', 'Antonio Díaz'];
  const municipios: GeoMunicipality[] = orderedNames.map((munName) => {
    const enrich = DELTA_ENRICHMENT[munName];
    const fromApi = municipiosRaw.find(
      (m) => m.municipio.toLowerCase() === munName.toLowerCase()
    );

    const parishSet = new Set<string>();
    const rawList = fromApi?.parroquias?.length ? fromApi.parroquias : enrich.parroquiasFallback;
    rawList.forEach((p) => {
      const norm = normalizeParishName(p, munName);
      if (norm && !norm.toLowerCase().includes('cinco de julio')) {
        parishSet.add(norm);
      }
    });
    enrich.parroquiasFallback.forEach((p) => parishSet.add(p));

    const parroquias = Array.from(parishSet).map((nombre) => ({
      nombre,
      sectores: enrich.sectoresByParroquia[nombre] || ['Centro', 'Casco Principal', 'Sector Norte', 'Sector Sur'],
    }));

    return {
      municipio: munName,
      capital: fromApi?.capital || enrich.ciudades[0],
      ciudades: enrich.ciudades,
      parroquias,
    };
  });

  const payload = { estado: 'Delta Amacuro', source, municipios };
  geoCache = { ts: Date.now(), data: payload };
  return payload;
}

const SESSION_COOKIE_NAME = 'fibrapin_session';

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function extractSessionToken(req: Request): string {
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || '';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isSecure =
    req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
  const maxAge = 30 * 24 * 60 * 60;
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isSecure =
    req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

interface AuthedRequest extends Request {
  sessionUser?: SessionUser;
  sessionToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractSessionToken(req);
  const user = getSessionUser(token);
  if (!user) {
    res.status(401).json({ error: 'Sesión no válida o expirada.' });
    return;
  }
  req.sessionUser = user;
  req.sessionToken = token;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (req.sessionUser?.role !== 'admin') {
      res.status(403).json({ error: 'Se requieren permisos de administrador.' });
      return;
    }
    next();
  });
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  // ------------------------------------------------------------------
  // Authentication & Session Endpoints (SQLite-backed)
  // ------------------------------------------------------------------
  app.post('/api/auth/login', (req, res) => {
    const username = String(req.body?.username || '');
    const password = String(req.body?.password || '');
    const result = authenticateUser(username, password);
    if (!result) {
      res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
      return;
    }
    setSessionCookie(req, res, result.token);
    res.json({ token: result.token, user: result.user });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractSessionToken(req);
    if (token) {
      revokeSession(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.sessionUser });
  });

  // ------------------------------------------------------------------
  // SQLite Database Endpoints (strictly parameterized & RBAC checked)
  // ------------------------------------------------------------------
  app.get('/api/db/status', requireAdmin, (_req, res) => {
    res.json(getDbStats());
  });

  app.get('/api/db/backup', requireAdmin, (_req, res) => {
    const payload = exportJsonBackup();
    const datePart = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="fibrapin-respaldo-${datePart}.json"`
    );
    res.send(JSON.stringify(payload, null, 2));
  });

  app.get('/api/db/settings', requireAdmin, (_req, res) => {
    res.json(getSettings());
  });

  app.put('/api/db/settings', requireAdmin, (req, res) => {
    if (!req.body || typeof req.body !== 'object') {
      res.status(400).json({ error: 'Datos inválidos.' });
      return;
    }
    updateSettings(req.body as Record<string, unknown>);
    res.json({ ok: true });
  });

  app.get('/api/db/plans', requireAuth, (req, res) => {
    const activeOnly = req.query.active === '1';
    res.json(listPlans(activeOnly));
  });

  app.post('/api/db/plans', requireAdmin, (req, res) => {
    if (!req.body || !String(req.body.name || '').trim()) {
      res.status(400).json({ error: 'El nombre del plan es obligatorio.' });
      return;
    }
    const id = upsertPlan(req.body as Record<string, unknown>);
    res.status(201).json({ id });
  });

  app.put('/api/db/plans/:id', requireAdmin, (req, res) => {
    const id = upsertPlan((req.body || {}) as Record<string, unknown>, req.params.id);
    res.json({ id });
  });

  app.get('/api/db/clients', requireAdmin, (req, res) => {
    const lim = Number(req.query.limit) || 5000;
    res.json(listClients(lim));
  });

  app.post('/api/db/clients', requireAdmin, (req: AuthedRequest, res) => {
    if (!req.body || typeof req.body !== 'object') {
      res.status(400).json({ error: 'Datos de cliente inválidos.' });
      return;
    }
    const id = upsertClient(req.body as Record<string, unknown>, req.sessionUser!.uid);
    res.status(201).json({ id });
  });

  app.put('/api/db/clients/:id', requireAdmin, (req: AuthedRequest, res) => {
    const id = upsertClient(
      (req.body || {}) as Record<string, unknown>,
      req.sessionUser!.uid,
      req.params.id
    );
    res.json({ id });
  });

  app.delete('/api/db/clients/:id', requireAdmin, (req, res) => {
    const removed = deleteClient(req.params.id);
    res.json({ ok: removed });
  });

  app.post('/api/db/clients/import', requireAdmin, (req: AuthedRequest, res) => {
    const rows = req.body?.rows;
    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'No se recibieron filas para importar.' });
      return;
    }
    if (rows.length > 5000) {
      res.status(400).json({ error: 'Máximo 5000 registros por lote.' });
      return;
    }
    const imported = bulkImportClients(rows as Record<string, unknown>[], req.sessionUser!.uid);
    res.json({ imported });
  });

  app.post('/api/db/clients/import-legacy', requireAdmin, (req: AuthedRequest, res) => {
    const newClients = Array.isArray(req.body?.newClients) ? req.body.newClients : [];
    const existingMatches = Array.isArray(req.body?.existingMatches)
      ? req.body.existingMatches
      : [];
    const payments = Array.isArray(req.body?.payments) ? req.body.payments : [];
    const bcvRate = Number(req.body?.bcvRate) || 949.22;
    const includeIncomes = Boolean(req.body?.includeIncomes);

    if (newClients.length + existingMatches.length + payments.length > 12000) {
      res.status(400).json({ error: 'El lote supera el límite permitido.' });
      return;
    }

    const result = bulkImportLegacyCsv(
      { newClients, existingMatches, payments },
      req.sessionUser!.uid,
      bcvRate,
      includeIncomes
    );
    res.json(result);
  });

  app.post('/api/db/clients/migrate-local', requireAdmin, (req: AuthedRequest, res) => {
    if (!req.body || typeof req.body !== 'object') {
      res.status(400).json({ error: 'Datos de migración inválidos.' });
      return;
    }
    const result = migrateLocalSnapshot(req.body, req.sessionUser!.uid);
    res.json(result);
  });

  app.get('/api/db/payments', requireAdmin, (req, res) => {
    const lim = Number(req.query.limit) || 2000;
    res.json(listPayments(lim));
  });

  app.post('/api/db/payments/atomic', requireAdmin, (req: AuthedRequest, res) => {
    try {
      const id = recordPaymentAtomic((req.body || {}) as Record<string, unknown>, req.sessionUser!.uid);
      res.status(201).json({ id });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo registrar el pago.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/db/installations', requireAuth, (req: AuthedRequest, res) => {
    const lim = Number(req.query.limit) || 500;
    res.json(listInstallations(req.sessionUser!, lim));
  });

  app.post('/api/db/installations', requireAdmin, (req: AuthedRequest, res) => {
    const id = createInstallation((req.body || {}) as Record<string, unknown>, req.sessionUser!.uid);
    res.status(201).json({ id });
  });

  app.delete('/api/db/installations/:id', requireAdmin, (req, res) => {
    res.json({ ok: deleteInstallation(req.params.id) });
  });

  app.post('/api/db/installations/:id/claim', requireAuth, (req: AuthedRequest, res) => {
    const result = claimInstallation(req.params.id, req.sessionUser!);
    if (result === 'not_found') {
      res.status(404).json({ error: 'Orden no encontrada.' });
      return;
    }
    if (result === 'forbidden') {
      res.status(403).json({ error: 'No tienes permisos sobre esta orden.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/db/installations/:id/release', requireAuth, (req: AuthedRequest, res) => {
    const result = releaseInstallation(req.params.id, req.sessionUser!);
    if (result === 'not_found') {
      res.status(404).json({ error: 'Orden no encontrada.' });
      return;
    }
    if (result === 'forbidden') {
      res.status(403).json({ error: 'No tienes permisos sobre esta orden.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/db/installations/:id/complete', requireAuth, (req: AuthedRequest, res) => {
    const result = completeInstallation(
      req.params.id,
      (req.body || {}) as Record<string, unknown>,
      req.sessionUser!
    );
    if (result === 'not_found') {
      res.status(404).json({ error: 'Orden no encontrada.' });
      return;
    }
    if (result === 'forbidden') {
      res.status(403).json({ error: 'No tienes permisos sobre esta orden.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/db/incomes', requireAdmin, (req, res) => {
    const lim = Number(req.query.limit) || 2000;
    res.json(listIncomes(lim));
  });

  app.post('/api/db/incomes', requireAdmin, (req: AuthedRequest, res) => {
    const id = createIncome((req.body || {}) as Record<string, unknown>, req.sessionUser!.uid);
    res.status(201).json({ id });
  });

  app.delete('/api/db/incomes/:id', requireAdmin, (req, res) => {
    res.json({ ok: deleteIncome(req.params.id) });
  });

  app.get('/api/db/expenses', requireAdmin, (req, res) => {
    const lim = Number(req.query.limit) || 1000;
    res.json(listExpenses(lim));
  });

  app.post('/api/db/expenses', requireAdmin, (req: AuthedRequest, res) => {
    const id = createExpense((req.body || {}) as Record<string, unknown>, req.sessionUser!.uid);
    res.status(201).json({ id });
  });

  app.delete('/api/db/expenses/:id', requireAdmin, (req, res) => {
    res.json({ ok: deleteExpense(req.params.id) });
  });

  app.get('/api/db/users', requireAdmin, (_req, res) => {
    res.json(listUsers());
  });

  app.put('/api/db/users/:uid/role', requireAdmin, (req: AuthedRequest, res) => {
    const newRole = req.body?.role;
    if (newRole !== 'admin' && newRole !== 'tecnico') {
      res.status(400).json({ error: 'Rol inválido.' });
      return;
    }
    if (req.params.uid === req.sessionUser!.uid) {
      res.status(400).json({ error: 'No puedes cambiar tu propio rol.' });
      return;
    }
    const ok = updateUserRole(req.params.uid, newRole);
    res.json({ ok });
  });

  app.post('/api/db/cleanup', requireAdmin, (req, res) => {
    const demoOnly = Boolean(req.body?.demoOnly);
    const keepPlans = req.body?.keepPlans !== false;
    const removedCount = clearData({ demoOnly, keepPlans });
    res.json({ removedCount });
  });

  app.post('/api/db/seed-demo', requireAdmin, (req: AuthedRequest, res) => {
    const bcvRate = Number(req.body?.bcvRate) || 949.22;
    seedDemoRecords(req.sessionUser!.uid, bcvRate);
    res.json({ ok: true });
  });

  // Live Venezuelan Exchange Rates: BCV USD, BCV EUR, Binance P2P USDT/VES, Paralelo
  app.get('/api/rates', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const data = await getLiveRates(force);
      res.json(data);
    } catch (err) {
      res.status(502).json({ error: 'No se pudieron obtener las tasas en vivo.' });
    }
  });

  // Live Delta Amacuro geographic hierarchy (Municipios, Ciudades, Parroquias, Sectores)
  app.get('/api/geo/delta-amacuro', async (_req, res) => {
    try {
      const data = await getDeltaAmacuroGeo();
      res.json(data);
    } catch {
      res.status(502).json({ error: 'Error cargando geografía de Delta Amacuro.' });
    }
  });

  // Live sector/neighborhood lookup via OpenStreetMap Nominatim scoped to Delta Amacuro
  app.get('/api/geo/sectors', async (req, res) => {
    const municipio = String(req.query.municipio || 'Tucupita').trim();
    const parroquia = String(req.query.parroquia || '').trim();
    const q = String(req.query.q || '').trim();
    const cacheKey = `${municipio}|${parroquia}|${q}`.toLowerCase();

    const cached = sectorsCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < GEO_TTL_MS) {
      res.json({ sectores: cached.sectores, source: 'OpenStreetMap Nominatim (cache)' });
      return;
    }

    const baseGeo = await getDeltaAmacuroGeo();
    const munObj = baseGeo.municipios.find(
      (m) => m.municipio.toLowerCase() === municipio.toLowerCase()
    );
    const parObj = munObj?.parroquias.find(
      (p) => p.nombre.toLowerCase() === parroquia.toLowerCase()
    );
    const combined = new Set<string>(parObj?.sectores || []);

    try {
      const searchQuery = [q || parroquia || municipio, municipio, 'Delta Amacuro', 'Venezuela']
        .filter(Boolean)
        .join(', ');
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
        searchQuery
      )}&format=json&addressdetails=1&limit=15&viewbox=-62.61,10.12,-59.80,7.76&bounded=1`;
      const results = await fetchJsonWithTimeout(
        url,
        { headers: { 'User-Agent': 'FibrapinISP/1.0 (contact@fibrapin.ve)' } },
        5000
      );
      if (Array.isArray(results)) {
        results.forEach((item: { name?: string; address?: Record<string, string> }) => {
          const addr = item.address || {};
          const candidates = [
            addr.neighbourhood,
            addr.suburb,
            addr.quarter,
            addr.hamlet,
            addr.village,
            item.name,
          ];
          candidates.forEach((c) => {
            const clean = String(c || '').trim();
            if (
              clean &&
              clean.length >= 3 &&
              clean.toLowerCase() !== 'delta amacuro' &&
              clean.toLowerCase() !== 'venezuela' &&
              clean.toLowerCase() !== municipio.toLowerCase()
            ) {
              combined.add(clean);
            }
          });
        });
      }
    } catch {
      // Keep local verified sectors when Nominatim is unavailable
    }

    const sectores = Array.from(combined).slice(0, 40);
    sectorsCache.set(cacheKey, { ts: Date.now(), sectores });
    res.json({ sectores, source: 'OpenStreetMap + Catálogo Delta Amacuro' });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Fibrapin server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp();
