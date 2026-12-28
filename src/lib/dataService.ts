import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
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
import {
  BOOTSTRAP_ADMIN_EMAIL,
  OperationType,
  buildFirestoreErrorInfo,
  db,
  handleFirestoreError,
} from './firebase';
import { addOneMonth, computeClientStatus, currentMonthLabel, sanitizeStr, todayIso } from './format';
import type { LegacyCsvImportResult, ParsedClientImportRow } from './excel';
import {
  DEMO_DB_STORAGE_KEY,
  DEMO_DB_UPDATED_EVENT,
  clearDemoDatabase,
  demoUid,
  extendClientCutoffDemo,
  invalidateDemoMemoryCache,
  isSeededRecordId,
  loadDemoDb,
  resetDemoDb,
  saveDemoDb,
} from './demoStore';

let demoModeActive = false;

export function setDemoMode(active: boolean): void {
  demoModeActive = active;
}

export function isDemoMode(): boolean {
  return demoModeActive;
}

export const DEFAULT_SETTINGS: CompanySettings = {
  companyName: 'Fibrapin',
  rif: 'J-50123456-7',
  bcvRate: 949.22,
  billingDayGrace: 5,
  bdvDemoMode: true,
  bdvMerchantCode: 'FIBRAPIN-DEMO-001',
  bdvPhone: '0414-0000000',
  bdvAccountMasked: '0102-****-****-4821',
};

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string,
  emailVerified: boolean
): Promise<UserProfile> {
  const userRef = doc(db, 'users', uid);
  const isBootstrap = emailVerified && email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();

  let isAdminMarker = false;
  if (emailVerified && !isBootstrap) {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      isAdminMarker = adminSnap.exists();
    } catch {
      isAdminMarker = false;
    }
  }

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data();
      const effectiveRole = isBootstrap || isAdminMarker || data.role === 'admin' ? 'admin' : 'tecnico';
      return {
        uid,
        displayName: String(data.displayName || displayName || email.split('@')[0]),
        email: String(data.email || email),
        role: effectiveRole,
        zone: data.zone ? String(data.zone) : undefined,
      };
    }

    const assignedRole = isBootstrap ? 'admin' : 'tecnico';
    await setDoc(userRef, {
      displayName: sanitizeStr(displayName || email.split('@')[0], 120),
      email: sanitizeStr(email, 160),
      role: assignedRole,
      zone: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      uid,
      displayName: sanitizeStr(displayName || email.split('@')[0], 120),
      email,
      role: isAdminMarker ? 'admin' : assignedRole,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function fetchSettings(): Promise<CompanySettings> {
  if (demoModeActive) return { ...loadDemoDb().settings };
  try {
    const snap = await getDoc(doc(db, 'settings', 'general'));
    if (!snap.exists()) return DEFAULT_SETTINGS;
    const d = snap.data();
    return {
      companyName: String(d.companyName || DEFAULT_SETTINGS.companyName),
      rif: String(d.rif || DEFAULT_SETTINGS.rif),
      bcvRate: Number(d.bcvRate) || DEFAULT_SETTINGS.bcvRate,
      billingDayGrace: Number(d.billingDayGrace) ?? DEFAULT_SETTINGS.billingDayGrace,
      bdvDemoMode: typeof d.bdvDemoMode === 'boolean' ? d.bdvDemoMode : true,
      bdvMerchantCode: String(d.bdvMerchantCode || DEFAULT_SETTINGS.bdvMerchantCode),
      bdvPhone: String(d.bdvPhone || DEFAULT_SETTINGS.bdvPhone),
      bdvAccountMasked: String(d.bdvAccountMasked || DEFAULT_SETTINGS.bdvAccountMasked),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'settings/general');
  }
}

export async function saveSettings(settings: CompanySettings): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.settings = { ...settings };
    saveDemoDb(ddb);
    return;
  }
  try {
    await setDoc(doc(db, 'settings', 'general'), {
      companyName: sanitizeStr(settings.companyName, 80) || 'Fibrapin',
      rif: sanitizeStr(settings.rif, 30),
      bcvRate: Math.max(0.01, Number(settings.bcvRate) || 949.22),
      billingDayGrace: Math.min(31, Math.max(0, Math.round(Number(settings.billingDayGrace) || 5))),
      bdvDemoMode: Boolean(settings.bdvDemoMode),
      bdvMerchantCode: sanitizeStr(settings.bdvMerchantCode, 40),
      bdvPhone: sanitizeStr(settings.bdvPhone, 24),
      bdvAccountMasked: sanitizeStr(settings.bdvAccountMasked, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/general');
  }
}

export async function fetchPlans(activeOnly = false): Promise<InternetPlan[]> {
  if (demoModeActive) {
    const plans = loadDemoDb().plans;
    return (activeOnly ? plans.filter((p) => p.active) : [...plans]).sort(
      (a, b) => a.speedMbps - b.speedMbps
    );
  }
  try {
    const q = activeOnly
      ? query(collection(db, 'plans'), where('active', '==', true), limit(50))
      : query(collection(db, 'plans'), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        name: String(d.data().name),
        speedMbps: Number(d.data().speedMbps) || 0,
        monthlyFeeUsd: Number(d.data().monthlyFeeUsd) || 0,
        description: String(d.data().description || ''),
        active: Boolean(d.data().active),
      }))
      .sort((a, b) => a.speedMbps - b.speedMbps);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'plans');
  }
}

export async function savePlan(plan: Omit<InternetPlan, 'id'>, existingId?: string): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    if (existingId) {
      ddb.plans = ddb.plans.map((p) => (p.id === existingId ? { ...plan, id: existingId } : p));
    } else {
      ddb.plans.push({ ...plan, id: demoUid('demo_plan') });
    }
    saveDemoDb(ddb);
    return;
  }
  try {
    if (existingId) {
      await updateDoc(doc(db, 'plans', existingId), {
        name: sanitizeStr(plan.name, 80),
        speedMbps: Math.max(1, Number(plan.speedMbps)),
        monthlyFeeUsd: Math.max(1, Number(plan.monthlyFeeUsd)),
        description: sanitizeStr(plan.description, 200),
        active: Boolean(plan.active),
      });
    } else {
      await addDoc(collection(db, 'plans'), {
        name: sanitizeStr(plan.name, 80),
        speedMbps: Math.max(1, Number(plan.speedMbps)),
        monthlyFeeUsd: Math.max(1, Number(plan.monthlyFeeUsd)),
        description: sanitizeStr(plan.description, 200),
        active: Boolean(plan.active),
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'plans');
  }
}

export async function fetchClients(maxCount = 3000): Promise<ClientRecord[]> {
  if (demoModeActive) {
    return loadDemoDb()
      .clients.map((c) => ({
        ...c,
        status: computeClientStatus(c.cutoffDate, c.status),
      }))
      .sort((a, b) => a.cutoffDate.localeCompare(b.cutoffDate))
      .slice(0, maxCount);
  }
  try {
    const q = query(collection(db, 'clients'), orderBy('cutoffDate', 'asc'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const cutoffDate = String(data.cutoffDate || todayIso());
      const rawStatus = (data.status as ClientRecord['status']) || 'activo';
      return {
        id: d.id,
        firstName: String(data.firstName || ''),
        lastName: String(data.lastName || ''),
        cedula: String(data.cedula || ''),
        address: String(data.address || ''),
        state: String(data.state || 'Delta Amacuro'),
        municipality: String(data.municipality || ''),
        city: String(data.city || ''),
        parish: String(data.parish || ''),
        sector: String(data.sector || ''),
        zone: String(data.zone || ''),
        phone: String(data.phone || ''),
        email: String(data.email || ''),
        planName: String(data.planName || ''),
        planSpeedMbps: Number(data.planSpeedMbps) || 0,
        monthlyFeeUsd: Number(data.monthlyFeeUsd) || 0,
        installationDate: String(data.installationDate || todayIso()),
        cutoffDate,
        status: computeClientStatus(cutoffDate, rawStatus),
        lastPaymentDate: String(data.lastPaymentDate || ''),
        createdBy: String(data.createdBy || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'clients');
  }
}

export async function saveClient(
  payload: Omit<ClientRecord, 'id' | 'createdBy'>,
  uid: string,
  existingId?: string
): Promise<string> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    const id = existingId || demoUid('demo_cli');
    const clean: ClientRecord = {
      id,
      firstName: sanitizeStr(payload.firstName, 80),
      lastName: sanitizeStr(payload.lastName, 80),
      cedula: sanitizeStr(payload.cedula, 24).toUpperCase(),
      address: sanitizeStr(payload.address, 240),
      state: sanitizeStr(payload.state || 'Delta Amacuro', 80),
      municipality: sanitizeStr(payload.municipality || '', 80),
      city: sanitizeStr(payload.city || '', 80),
      parish: sanitizeStr(payload.parish || '', 100),
      sector: sanitizeStr(payload.sector || '', 100),
      zone: sanitizeStr(payload.zone || payload.sector || '', 100),
      phone: sanitizeStr(payload.phone, 32),
      email: sanitizeStr(payload.email, 140),
      planName: sanitizeStr(payload.planName, 80),
      planSpeedMbps: Math.max(0, Number(payload.planSpeedMbps) || 0),
      monthlyFeeUsd: Math.max(0, Number(payload.monthlyFeeUsd) || 0),
      installationDate: payload.installationDate,
      cutoffDate: payload.cutoffDate,
      status: payload.status,
      lastPaymentDate: sanitizeStr(payload.lastPaymentDate, 20),
      createdBy: uid,
    };
    if (existingId) {
      ddb.clients = ddb.clients.map((c) => (c.id === existingId ? clean : c));
    } else {
      ddb.clients.unshift(clean);
    }
    saveDemoDb(ddb);
    return id;
  }
  try {
    const clean = {
      firstName: sanitizeStr(payload.firstName, 80),
      lastName: sanitizeStr(payload.lastName, 80),
      cedula: sanitizeStr(payload.cedula, 24).toUpperCase(),
      address: sanitizeStr(payload.address, 240),
      state: sanitizeStr(payload.state || 'Delta Amacuro', 80),
      municipality: sanitizeStr(payload.municipality || '', 80),
      city: sanitizeStr(payload.city || '', 80),
      parish: sanitizeStr(payload.parish || '', 100),
      sector: sanitizeStr(payload.sector || '', 100),
      zone: sanitizeStr(payload.zone || payload.sector || '', 100),
      phone: sanitizeStr(payload.phone, 32),
      email: sanitizeStr(payload.email, 140),
      planName: sanitizeStr(payload.planName, 80),
      planSpeedMbps: Math.max(0, Number(payload.planSpeedMbps) || 0),
      monthlyFeeUsd: Math.max(0, Number(payload.monthlyFeeUsd) || 0),
      installationDate: payload.installationDate,
      cutoffDate: payload.cutoffDate,
      status: payload.status,
      lastPaymentDate: sanitizeStr(payload.lastPaymentDate, 20),
    };
    if (existingId) {
      await updateDoc(doc(db, 'clients', existingId), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
      return existingId;
    }
    const ref = await addDoc(collection(db, 'clients'), {
      ...clean,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'clients');
  }
}

export async function removeClient(clientId: string): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.clients = ddb.clients.filter((c) => c.id !== clientId);
    saveDemoDb(ddb);
    return;
  }
  try {
    await deleteDoc(doc(db, 'clients', clientId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `clients/${clientId}`);
  }
}

export async function batchImportClients(
  rows: ParsedClientImportRow[],
  uid: string,
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    rows.forEach((row) => {
      ddb.clients.push({
        id: demoUid('demo_cli'),
        firstName: sanitizeStr(row.firstName, 80),
        lastName: sanitizeStr(row.lastName, 80),
        cedula: sanitizeStr(row.cedula, 24).toUpperCase(),
        address: sanitizeStr(row.address, 240),
        state: sanitizeStr(row.state || 'Delta Amacuro', 80),
        municipality: sanitizeStr(row.municipality || '', 80),
        city: sanitizeStr(row.city || '', 80),
        parish: sanitizeStr(row.parish || '', 100),
        sector: sanitizeStr(row.sector || '', 100),
        zone: sanitizeStr(row.zone || row.sector || '', 100),
        phone: sanitizeStr(row.phone, 32),
        email: sanitizeStr(row.email, 140),
        planName: sanitizeStr(row.planName, 80),
        planSpeedMbps: Math.max(0, Number(row.planSpeedMbps) || 0),
        monthlyFeeUsd: Math.max(0, Number(row.monthlyFeeUsd) || 0),
        installationDate: row.installationDate,
        cutoffDate: row.cutoffDate,
        status: row.status,
        lastPaymentDate: '',
        createdBy: uid,
      });
    });
    saveDemoDb(ddb);
    onProgress?.(rows.length, rows.length);
    return rows.length;
  }
  const CHUNK_SIZE = 350;
  let imported = 0;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((row) => {
      const ref = doc(collection(db, 'clients'));
      batch.set(ref, {
        firstName: sanitizeStr(row.firstName, 80),
        lastName: sanitizeStr(row.lastName, 80),
        cedula: sanitizeStr(row.cedula, 24).toUpperCase(),
        address: sanitizeStr(row.address, 240),
        state: sanitizeStr(row.state || 'Delta Amacuro', 80),
        municipality: sanitizeStr(row.municipality || '', 80),
        city: sanitizeStr(row.city || '', 80),
        parish: sanitizeStr(row.parish || '', 100),
        sector: sanitizeStr(row.sector || '', 100),
        zone: sanitizeStr(row.zone || row.sector || '', 100),
        phone: sanitizeStr(row.phone, 32),
        email: sanitizeStr(row.email, 140),
        planName: sanitizeStr(row.planName, 80),
        planSpeedMbps: Math.max(0, Number(row.planSpeedMbps) || 0),
        monthlyFeeUsd: Math.max(0, Number(row.monthlyFeeUsd) || 0),
        installationDate: row.installationDate,
        cutoffDate: row.cutoffDate,
        status: row.status,
        lastPaymentDate: '',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    try {
      await batch.commit();
      imported += chunk.length;
      onProgress?.(imported, rows.length);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'clients');
    }
  }
  return imported;
}

export async function batchImportLegacyCsv(
  data: LegacyCsvImportResult,
  uid: string,
  bcvRate: number,
  includeIncomes: boolean,
  onProgress?: (done: number, total: number) => void
): Promise<{ clientsCreated: number; clientsUpdated: number; paymentsCreated: number }> {
  const safeRate = Math.max(0.01, Number(bcvRate) || 949.22);
  const totalOps =
    data.newClients.length +
    data.existingMatches.length +
    data.payments.length +
    (includeIncomes ? data.payments.length : 0);

  if (demoModeActive) {
    const ddb = loadDemoDb();
    const clientIdMap = new Map<string, string>();
    const clientCedulaMap = new Map<string, string>();

    data.newClients.forEach((c) => {
      const id = demoUid('demo_cli');
      clientIdMap.set(c.clientKey, id);
      clientCedulaMap.set(c.clientKey, c.cedula);
      ddb.clients.unshift({
        id,
        firstName: sanitizeStr(c.firstName, 80),
        lastName: sanitizeStr(c.lastName, 80),
        cedula: sanitizeStr(c.cedula, 24).toUpperCase(),
        address: sanitizeStr(c.address, 240),
        state: 'Delta Amacuro',
        municipality: 'Tucupita',
        city: 'Tucupita',
        parish: '',
        sector: sanitizeStr(c.sector, 100),
        zone: sanitizeStr(c.sector, 100),
        phone: sanitizeStr(c.phone, 32),
        email: '',
        planName: sanitizeStr(c.planName, 80),
        planSpeedMbps: Math.max(0, Number(c.planSpeedMbps) || 0),
        monthlyFeeUsd: Math.max(0, Number(c.monthlyFeeUsd) || 0),
        installationDate: c.installationDate,
        cutoffDate: c.cutoffDate,
        status: c.status,
        lastPaymentDate: c.lastPaymentDate,
        createdBy: uid,
      });
    });

    data.existingMatches.forEach((m) => {
      if (!m.existingClientId) return;
      clientIdMap.set(m.clientKey, m.existingClientId);
      clientCedulaMap.set(m.clientKey, m.cedula);
      ddb.clients = ddb.clients.map((c) =>
        c.id === m.existingClientId
          ? {
              ...c,
              cutoffDate: m.cutoffDate,
              lastPaymentDate: m.lastPaymentDate,
              status: m.status,
              sector: c.sector || m.sector,
              zone: c.zone || m.sector,
            }
          : c
      );
    });

    data.payments.forEach((p) => {
      const clientId = p.existingClientId || clientIdMap.get(p.clientKey) || demoUid('demo_cli');
      const cedula = clientCedulaMap.get(p.clientKey) || 'P-0000000';
      const amountBs = Number((p.amountUsd * safeRate).toFixed(2));
      const paymentId = demoUid('demo_pay');
      ddb.payments.unshift({
        id: paymentId,
        clientId,
        clientName: sanitizeStr(p.fullName, 160),
        cedula: sanitizeStr(cedula, 24),
        reference: sanitizeStr(p.reference, 40),
        originBank: p.method === 'pago_movil_bdv' || p.method === 'transferencia_bdv' ? 'Sistema anterior (CSV)' : '',
        payerPhone: sanitizeStr(p.phone, 32),
        payerCedula: sanitizeStr(cedula, 24),
        amountBs,
        amountUsd: p.amountUsd,
        bcvRate: safeRate,
        paymentDate: p.paymentDate,
        monthCovered: sanitizeStr(p.monthCovered, 40),
        method: p.method,
        status: 'confirmado',
        bdvResponseCode: 'CSV',
        bdvConciliationId: '',
        bdvMode: 'demo',
        notes: sanitizeStr(`Importado CSV anterior · ${p.rawMethod}`, 240),
        createdBy: uid,
      });

      if (includeIncomes) {
        ddb.incomes.unshift({
          id: demoUid('demo_inc'),
          description: sanitizeStr(`Mensualidad ${p.monthCovered} — ${p.fullName}`, 200),
          category: 'mensualidad',
          amountUsd: p.amountUsd,
          amountBs,
          bcvRate: safeRate,
          date: p.paymentDate,
          paymentId,
          clientName: sanitizeStr(p.fullName, 160),
          method: p.method,
          createdBy: uid,
        });
      }
    });

    saveDemoDb(ddb);
    onProgress?.(totalOps, totalOps);
    return {
      clientsCreated: data.newClients.length,
      clientsUpdated: data.existingMatches.length,
      paymentsCreated: data.payments.length,
    };
  }

  // Firestore mode: pre-generate client document refs so payments point to real IDs
  const clientIdMap = new Map<string, string>();
  const clientCedulaMap = new Map<string, string>();

  const operations: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];

  data.newClients.forEach((c) => {
    const ref = doc(collection(db, 'clients'));
    clientIdMap.set(c.clientKey, ref.id);
    clientCedulaMap.set(c.clientKey, c.cedula);
    operations.push((batch) => {
      batch.set(ref, {
        firstName: sanitizeStr(c.firstName, 80) || 'Cliente',
        lastName: sanitizeStr(c.lastName, 80) || 'Cliente',
        cedula: sanitizeStr(c.cedula, 24).toUpperCase(),
        address: sanitizeStr(c.address, 240) || 'Delta Amacuro',
        state: 'Delta Amacuro',
        municipality: 'Tucupita',
        city: 'Tucupita',
        parish: '',
        sector: sanitizeStr(c.sector, 100),
        zone: sanitizeStr(c.sector, 100),
        phone: sanitizeStr(c.phone, 32) || '0000-0000000',
        email: '',
        planName: sanitizeStr(c.planName, 80) || 'Fibra Hogar',
        planSpeedMbps: Math.max(0, Number(c.planSpeedMbps) || 0),
        monthlyFeeUsd: Math.max(0, Number(c.monthlyFeeUsd) || 0),
        installationDate: c.installationDate,
        cutoffDate: c.cutoffDate,
        status: c.status,
        lastPaymentDate: sanitizeStr(c.lastPaymentDate, 20),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  });

  data.existingMatches.forEach((m) => {
    if (!m.existingClientId) return;
    clientIdMap.set(m.clientKey, m.existingClientId);
    clientCedulaMap.set(m.clientKey, m.cedula);
    operations.push((batch) => {
      batch.update(doc(db, 'clients', m.existingClientId!), {
        cutoffDate: m.cutoffDate,
        lastPaymentDate: sanitizeStr(m.lastPaymentDate, 20),
        status: m.status,
        updatedAt: serverTimestamp(),
      });
    });
  });

  data.payments.forEach((p) => {
    const clientId = p.existingClientId || clientIdMap.get(p.clientKey);
    if (!clientId) return;
    const cedula = clientCedulaMap.get(p.clientKey) || 'P-0000000';
    const amountBs = Math.max(0, Number((p.amountUsd * safeRate).toFixed(2)));
    const paymentRef = doc(collection(db, 'payments'));

    operations.push((batch) => {
      batch.set(paymentRef, {
        clientId,
        clientName: sanitizeStr(p.fullName, 160) || 'Cliente',
        cedula: sanitizeStr(cedula, 24),
        reference: sanitizeStr(p.reference, 40) || `MIG-${p.paymentDate.replace(/-/g, '')}`,
        originBank: sanitizeStr(p.rawMethod || 'Sistema anterior', 80),
        payerPhone: sanitizeStr(p.phone, 32),
        payerCedula: sanitizeStr(cedula, 24),
        amountBs,
        amountUsd: Math.max(0, Number(p.amountUsd.toFixed(2))),
        bcvRate: safeRate,
        paymentDate: p.paymentDate,
        monthCovered: sanitizeStr(p.monthCovered, 40) || 'Mensualidad',
        method: p.method,
        status: 'confirmado',
        bdvResponseCode: 'CSV',
        bdvConciliationId: '',
        bdvMode: 'demo',
        notes: sanitizeStr(`Importado CSV anterior · ${p.rawMethod}`, 240),
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    });

    if (includeIncomes) {
      const incomeRef = doc(collection(db, 'incomes'));
      operations.push((batch) => {
        batch.set(incomeRef, {
          description: sanitizeStr(`Mensualidad ${p.monthCovered} — ${p.fullName}`, 200),
          category: 'mensualidad',
          amountUsd: Math.max(0, Number(p.amountUsd.toFixed(2))),
          amountBs,
          bcvRate: safeRate,
          date: p.paymentDate,
          paymentId: paymentRef.id,
          clientName: sanitizeStr(p.fullName, 160),
          method: p.method,
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
      });
    }
  });

  const CHUNK_SIZE = 350;
  let done = 0;
  for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
    const slice = operations.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    slice.forEach((fn) => fn(batch));
    try {
      await batch.commit();
      done += slice.length;
      onProgress?.(done, operations.length);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'clients/payments/incomes');
    }
  }

  return {
    clientsCreated: data.newClients.length,
    clientsUpdated: data.existingMatches.length,
    paymentsCreated: data.payments.length,
  };
}

export async function fetchPayments(maxCount = 300): Promise<PaymentRecord[]> {
  if (demoModeActive) {
    return [...loadDemoDb().payments]
      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate))
      .slice(0, maxCount);
  }
  try {
    const q = query(collection(db, 'payments'), orderBy('paymentDate', 'desc'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        clientId: String(data.clientId || ''),
        clientName: String(data.clientName || ''),
        cedula: String(data.cedula || ''),
        reference: String(data.reference || ''),
        originBank: String(data.originBank || ''),
        payerPhone: String(data.payerPhone || ''),
        payerCedula: String(data.payerCedula || ''),
        amountBs: Number(data.amountBs) || 0,
        amountUsd: Number(data.amountUsd) || 0,
        bcvRate: Number(data.bcvRate) || 1,
        paymentDate: String(data.paymentDate || todayIso()),
        monthCovered: String(data.monthCovered || ''),
        method: data.method as PaymentRecord['method'],
        status: data.status as PaymentRecord['status'],
        bdvResponseCode: String(data.bdvResponseCode || ''),
        bdvConciliationId: String(data.bdvConciliationId || ''),
        bdvMode: (data.bdvMode as 'demo' | 'produccion') || 'demo',
        notes: String(data.notes || ''),
        createdBy: String(data.createdBy || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'payments');
  }
}

export async function recordConfirmedPaymentAtomic(params: {
  client: ClientRecord;
  reference: string;
  originBank: string;
  payerPhone: string;
  payerCedula: string;
  amountBs: number;
  amountUsd: number;
  bcvRate: number;
  paymentDate: string;
  monthCovered: string;
  method: PaymentRecord['method'];
  status: PaymentRecord['status'];
  bdvResponseCode: string;
  bdvConciliationId: string;
  notes: string;
  uid: string;
}): Promise<string> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    const paymentId = demoUid('demo_pay');
    const clientName = `${params.client.firstName} ${params.client.lastName}`;
    ddb.payments.unshift({
      id: paymentId,
      clientId: params.client.id,
      clientName: sanitizeStr(clientName, 160),
      cedula: sanitizeStr(params.client.cedula, 24),
      reference: sanitizeStr(params.reference, 40),
      originBank: sanitizeStr(params.originBank, 80),
      payerPhone: sanitizeStr(params.payerPhone, 32),
      payerCedula: sanitizeStr(params.payerCedula, 24),
      amountBs: Math.max(0, Number(params.amountBs.toFixed(2))),
      amountUsd: Math.max(0, Number(params.amountUsd.toFixed(2))),
      bcvRate: Math.max(0.01, Number(params.bcvRate)),
      paymentDate: params.paymentDate,
      monthCovered: sanitizeStr(params.monthCovered, 40),
      method: params.method,
      status: params.status,
      bdvResponseCode: sanitizeStr(params.bdvResponseCode, 20),
      bdvConciliationId: sanitizeStr(params.bdvConciliationId, 80),
      bdvMode: 'demo',
      notes: sanitizeStr(params.notes, 240),
      createdBy: params.uid,
    });
    if (params.status === 'confirmado') {
      const newCutoff = extendClientCutoffDemo(params.client, params.paymentDate);
      ddb.clients = ddb.clients.map((c) =>
        c.id === params.client.id
          ? { ...c, cutoffDate: newCutoff, status: 'activo', lastPaymentDate: params.paymentDate }
          : c
      );
      ddb.incomes.unshift({
        id: demoUid('demo_inc'),
        description: sanitizeStr(`Mensualidad ${params.monthCovered} — ${clientName}`, 200),
        category: 'mensualidad',
        amountUsd: Math.max(0, Number(params.amountUsd.toFixed(2))),
        amountBs: Math.max(0, Number(params.amountBs.toFixed(2))),
        bcvRate: Math.max(0.01, Number(params.bcvRate)),
        date: params.paymentDate,
        paymentId,
        clientName: sanitizeStr(clientName, 160),
        method: sanitizeStr(params.method, 40),
        createdBy: params.uid,
      });
    }
    saveDemoDb(ddb);
    return paymentId;
  }
  try {
    const batch = writeBatch(db);
    const paymentRef = doc(collection(db, 'payments'));
    const clientName = `${params.client.firstName} ${params.client.lastName}`;

    batch.set(paymentRef, {
      clientId: params.client.id,
      clientName: sanitizeStr(clientName, 160),
      cedula: sanitizeStr(params.client.cedula, 24),
      reference: sanitizeStr(params.reference, 40),
      originBank: sanitizeStr(params.originBank, 80),
      payerPhone: sanitizeStr(params.payerPhone, 32),
      payerCedula: sanitizeStr(params.payerCedula, 24),
      amountBs: Math.max(0, Number(params.amountBs.toFixed(2))),
      amountUsd: Math.max(0, Number(params.amountUsd.toFixed(2))),
      bcvRate: Math.max(0.01, Number(params.bcvRate)),
      paymentDate: params.paymentDate,
      monthCovered: sanitizeStr(params.monthCovered, 40),
      method: params.method,
      status: params.status,
      bdvResponseCode: sanitizeStr(params.bdvResponseCode, 20),
      bdvConciliationId: sanitizeStr(params.bdvConciliationId, 80),
      bdvMode: 'demo',
      notes: sanitizeStr(params.notes, 240),
      createdBy: params.uid,
      createdAt: serverTimestamp(),
    });

    if (params.status === 'confirmado') {
      // Extend client cutoff date by 1 month and activate service
      const baseDate = params.client.cutoffDate >= todayIso() ? params.client.cutoffDate : params.paymentDate;
      const newCutoff = addOneMonth(baseDate);
      batch.update(doc(db, 'clients', params.client.id), {
        cutoffDate: newCutoff,
        status: 'activo',
        lastPaymentDate: params.paymentDate,
        updatedAt: serverTimestamp(),
      });

      // Automatically record in company Income ledger
      const incomeRef = doc(collection(db, 'incomes'));
      batch.set(incomeRef, {
        description: sanitizeStr(`Mensualidad ${params.monthCovered} — ${clientName}`, 200),
        category: 'mensualidad',
        amountUsd: Math.max(0, Number(params.amountUsd.toFixed(2))),
        amountBs: Math.max(0, Number(params.amountBs.toFixed(2))),
        bcvRate: Math.max(0.01, Number(params.bcvRate)),
        date: params.paymentDate,
        paymentId: paymentRef.id,
        clientName: sanitizeStr(clientName, 160),
        method: sanitizeStr(params.method, 40),
        createdBy: params.uid,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return paymentRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'payments');
  }
}

export async function fetchInstallationsAdmin(maxCount = 200): Promise<InstallationOrder[]> {
  if (demoModeActive) {
    return [...loadDemoDb().orders]
      .sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate))
      .slice(0, maxCount);
  }
  try {
    const q = query(collection(db, 'installations'), orderBy('scheduledDate', 'desc'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map(mapOrderDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'installations');
  }
}

export async function fetchInstallationsForTechnician(uid: string): Promise<InstallationOrder[]> {
  if (demoModeActive) {
    return loadDemoDb()
      .orders.filter((o) => o.status === 'disponible' || o.assignedTechId === uid)
      .sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate));
  }
  try {
    // Two scoped queries to satisfy strict Firestore list rules without blanket reads
    const availQ = query(
      collection(db, 'installations'),
      where('status', '==', 'disponible'),
      limit(100)
    );
    const mineQ = query(
      collection(db, 'installations'),
      where('assignedTechId', '==', uid),
      limit(100)
    );
    const [availSnap, mineSnap] = await Promise.all([getDocs(availQ), getDocs(mineQ)]);
    const map = new Map<string, InstallationOrder>();
    availSnap.docs.forEach((d) => map.set(d.id, mapOrderDoc(d)));
    mineSnap.docs.forEach((d) => map.set(d.id, mapOrderDoc(d)));
    return Array.from(map.values()).sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'installations');
  }
}

function mapOrderDoc(d: { id: string; data: () => Record<string, unknown> }): InstallationOrder {
  const data = d.data();
  return {
    id: d.id,
    clientName: String(data.clientName || ''),
    cedula: String(data.cedula || ''),
    phone: String(data.phone || ''),
    address: String(data.address || ''),
    zone: String(data.zone || ''),
    planName: String(data.planName || ''),
    planSpeedMbps: Number(data.planSpeedMbps) || 0,
    scheduledDate: String(data.scheduledDate || todayIso()),
    status: (data.status as InstallationOrder['status']) || 'disponible',
    assignedTechId: String(data.assignedTechId || ''),
    assignedTechName: String(data.assignedTechName || ''),
    notes: String(data.notes || ''),
    ontSerial: String(data.ontSerial || ''),
    powerDbm: String(data.powerDbm || ''),
    completionNotes: String(data.completionNotes || ''),
    createdBy: String(data.createdBy || ''),
  };
}

export async function createInstallationOrder(
  order: Omit<InstallationOrder, 'id' | 'createdBy' | 'assignedTechId' | 'assignedTechName' | 'status'>,
  uid: string
): Promise<string> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    const id = demoUid('demo_ord');
    ddb.orders.unshift({
      id,
      clientName: sanitizeStr(order.clientName, 160),
      cedula: sanitizeStr(order.cedula, 24).toUpperCase(),
      phone: sanitizeStr(order.phone, 32),
      address: sanitizeStr(order.address, 240),
      zone: sanitizeStr(order.zone, 100),
      planName: sanitizeStr(order.planName, 80),
      planSpeedMbps: Math.max(0, Number(order.planSpeedMbps) || 0),
      scheduledDate: order.scheduledDate,
      status: 'disponible',
      assignedTechId: '',
      assignedTechName: '',
      notes: sanitizeStr(order.notes, 300),
      ontSerial: '',
      powerDbm: '',
      completionNotes: '',
      createdBy: uid,
    });
    saveDemoDb(ddb);
    return id;
  }
  try {
    const ref = await addDoc(collection(db, 'installations'), {
      clientName: sanitizeStr(order.clientName, 160),
      cedula: sanitizeStr(order.cedula, 24).toUpperCase(),
      phone: sanitizeStr(order.phone, 32),
      address: sanitizeStr(order.address, 240),
      zone: sanitizeStr(order.zone, 100),
      planName: sanitizeStr(order.planName, 80),
      planSpeedMbps: Math.max(0, Number(order.planSpeedMbps) || 0),
      scheduledDate: order.scheduledDate,
      status: 'disponible',
      assignedTechId: '',
      assignedTechName: '',
      notes: sanitizeStr(order.notes, 300),
      ontSerial: '',
      powerDbm: '',
      completionNotes: '',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'installations');
  }
}

export async function claimInstallationOrder(orderId: string, uid: string, techName: string): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.orders = ddb.orders.map((o) =>
      o.id === orderId
        ? { ...o, status: 'en_progreso', assignedTechId: uid, assignedTechName: sanitizeStr(techName, 120) }
        : o
    );
    saveDemoDb(ddb);
    return;
  }
  try {
    await updateDoc(doc(db, 'installations', orderId), {
      status: 'en_progreso',
      assignedTechId: uid,
      assignedTechName: sanitizeStr(techName, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `installations/${orderId}`);
  }
}

export async function releaseInstallationOrder(orderId: string): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.orders = ddb.orders.map((o) =>
      o.id === orderId ? { ...o, status: 'disponible', assignedTechId: '', assignedTechName: '' } : o
    );
    saveDemoDb(ddb);
    return;
  }
  try {
    await updateDoc(doc(db, 'installations', orderId), {
      status: 'disponible',
      assignedTechId: '',
      assignedTechName: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `installations/${orderId}`);
  }
}

export async function completeInstallationOrder(
  orderId: string,
  ontSerial: string,
  powerDbm: string,
  completionNotes: string
): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.orders = ddb.orders.map((o) =>
      o.id === orderId
        ? {
            ...o,
            status: 'completada',
            ontSerial: sanitizeStr(ontSerial, 64),
            powerDbm: sanitizeStr(powerDbm, 24),
            completionNotes: sanitizeStr(completionNotes, 300),
          }
        : o
    );
    saveDemoDb(ddb);
    return;
  }
  try {
    await updateDoc(doc(db, 'installations', orderId), {
      status: 'completada',
      ontSerial: sanitizeStr(ontSerial, 64),
      powerDbm: sanitizeStr(powerDbm, 24),
      completionNotes: sanitizeStr(completionNotes, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `installations/${orderId}`);
  }
}

export async function deleteInstallationOrder(orderId: string): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.orders = ddb.orders.filter((o) => o.id !== orderId);
    saveDemoDb(ddb);
    return;
  }
  try {
    await deleteDoc(doc(db, 'installations', orderId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `installations/${orderId}`);
  }
}

export async function fetchIncomes(maxCount = 500): Promise<IncomeEntry[]> {
  if (demoModeActive) {
    return [...loadDemoDb().incomes]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, maxCount);
  }
  try {
    const q = query(collection(db, 'incomes'), orderBy('date', 'desc'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        description: String(data.description || ''),
        category: (data.category as IncomeEntry['category']) || 'otros',
        amountUsd: Number(data.amountUsd) || 0,
        amountBs: Number(data.amountBs) || 0,
        bcvRate: Number(data.bcvRate) || 1,
        date: String(data.date || todayIso()),
        paymentId: String(data.paymentId || ''),
        clientName: String(data.clientName || ''),
        method: String(data.method || ''),
        createdBy: String(data.createdBy || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'incomes');
  }
}

export async function createIncome(
  entry: Omit<IncomeEntry, 'id' | 'createdBy'>,
  uid: string
): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.incomes.unshift({
      id: demoUid('demo_inc'),
      description: sanitizeStr(entry.description, 200),
      category: entry.category,
      amountUsd: Math.max(0, Number(entry.amountUsd.toFixed(2))),
      amountBs: Math.max(0, Number(entry.amountBs.toFixed(2))),
      bcvRate: Math.max(0.01, Number(entry.bcvRate)),
      date: entry.date,
      clientName: sanitizeStr(entry.clientName, 160),
      method: sanitizeStr(entry.method, 40),
      createdBy: uid,
    });
    saveDemoDb(ddb);
    return;
  }
  try {
    await addDoc(collection(db, 'incomes'), {
      description: sanitizeStr(entry.description, 200),
      category: entry.category,
      amountUsd: Math.max(0, Number(entry.amountUsd.toFixed(2))),
      amountBs: Math.max(0, Number(entry.amountBs.toFixed(2))),
      bcvRate: Math.max(0.01, Number(entry.bcvRate)),
      date: entry.date,
      clientName: sanitizeStr(entry.clientName, 160),
      method: sanitizeStr(entry.method, 40),
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'incomes');
  }
}

export async function deleteIncome(id: string): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.incomes = ddb.incomes.filter((i) => i.id !== id);
    saveDemoDb(ddb);
    return;
  }
  try {
    await deleteDoc(doc(db, 'incomes', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `incomes/${id}`);
  }
}

export async function fetchExpenses(maxCount = 500): Promise<ExpenseEntry[]> {
  if (demoModeActive) {
    return [...loadDemoDb().expenses]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, maxCount);
  }
  try {
    const q = query(collection(db, 'expenses'), orderBy('date', 'desc'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        description: String(data.description || ''),
        category: (data.category as ExpenseEntry['category']) || 'otros',
        amountUsd: Number(data.amountUsd) || 0,
        amountBs: Number(data.amountBs) || 0,
        bcvRate: Number(data.bcvRate) || 1,
        date: String(data.date || todayIso()),
        paymentMethod: String(data.paymentMethod || ''),
        vendor: String(data.vendor || ''),
        receiptRef: String(data.receiptRef || ''),
        createdBy: String(data.createdBy || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'expenses');
  }
}

export async function createExpense(
  entry: Omit<ExpenseEntry, 'id' | 'createdBy'>,
  uid: string
): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.expenses.unshift({
      id: demoUid('demo_exp'),
      description: sanitizeStr(entry.description, 200),
      category: entry.category,
      amountUsd: Math.max(0, Number(entry.amountUsd.toFixed(2))),
      amountBs: Math.max(0, Number(entry.amountBs.toFixed(2))),
      bcvRate: Math.max(0.01, Number(entry.bcvRate)),
      date: entry.date,
      paymentMethod: sanitizeStr(entry.paymentMethod, 40),
      vendor: sanitizeStr(entry.vendor, 120),
      receiptRef: sanitizeStr(entry.receiptRef, 60),
      createdBy: uid,
    });
    saveDemoDb(ddb);
    return;
  }
  try {
    await addDoc(collection(db, 'expenses'), {
      description: sanitizeStr(entry.description, 200),
      category: entry.category,
      amountUsd: Math.max(0, Number(entry.amountUsd.toFixed(2))),
      amountBs: Math.max(0, Number(entry.amountBs.toFixed(2))),
      bcvRate: Math.max(0.01, Number(entry.bcvRate)),
      date: entry.date,
      paymentMethod: sanitizeStr(entry.paymentMethod, 40),
      vendor: sanitizeStr(entry.vendor, 120),
      receiptRef: sanitizeStr(entry.receiptRef, 60),
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'expenses');
  }
}

export async function deleteExpense(id: string): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.expenses = ddb.expenses.filter((e) => e.id !== id);
    saveDemoDb(ddb);
    return;
  }
  try {
    await deleteDoc(doc(db, 'expenses', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `expenses/${id}`);
  }
}

export async function fetchAllUsersAdmin(): Promise<UserProfile[]> {
  if (demoModeActive) return [...loadDemoDb().users];
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(100)));
    return snap.docs.map(mapUserDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function updateUserRoleAdmin(
  targetUser: UserProfile,
  newRole: 'admin' | 'tecnico',
  adminUid: string
): Promise<void> {
  if (demoModeActive) {
    const ddb = loadDemoDb();
    ddb.users = ddb.users.map((u) => (u.uid === targetUser.uid ? { ...u, role: newRole } : u));
    saveDemoDb(ddb);
    return;
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', targetUser.uid), {
      role: newRole,
      updatedAt: serverTimestamp(),
    });
    if (newRole === 'admin') {
      batch.set(doc(db, 'admins', targetUser.uid), {
        email: targetUser.email,
        grantedBy: adminUid,
        grantedAt: serverTimestamp(),
      });
    } else {
      batch.delete(doc(db, 'admins', targetUser.uid));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${targetUser.uid}`);
  }
}

function mapSettingsData(d: Record<string, unknown>): CompanySettings {
  return {
    companyName: String(d.companyName || DEFAULT_SETTINGS.companyName),
    rif: String(d.rif || DEFAULT_SETTINGS.rif),
    bcvRate: Number(d.bcvRate) || DEFAULT_SETTINGS.bcvRate,
    billingDayGrace: Number(d.billingDayGrace) ?? DEFAULT_SETTINGS.billingDayGrace,
    bdvDemoMode: typeof d.bdvDemoMode === 'boolean' ? d.bdvDemoMode : true,
    bdvMerchantCode: String(d.bdvMerchantCode || DEFAULT_SETTINGS.bdvMerchantCode),
    bdvPhone: String(d.bdvPhone || DEFAULT_SETTINGS.bdvPhone),
    bdvAccountMasked: String(d.bdvAccountMasked || DEFAULT_SETTINGS.bdvAccountMasked),
  };
}

function mapPlanDoc(d: { id: string; data: () => Record<string, unknown> }): InternetPlan {
  const data = d.data();
  return {
    id: d.id,
    name: String(data.name || ''),
    speedMbps: Number(data.speedMbps) || 0,
    monthlyFeeUsd: Number(data.monthlyFeeUsd) || 0,
    description: String(data.description || ''),
    active: Boolean(data.active),
  };
}

function mapClientDoc(d: { id: string; data: () => Record<string, unknown> }): ClientRecord {
  const data = d.data();
  const cutoffDate = String(data.cutoffDate || todayIso());
  const rawStatus = (data.status as ClientRecord['status']) || 'activo';
  return {
    id: d.id,
    firstName: String(data.firstName || ''),
    lastName: String(data.lastName || ''),
    cedula: String(data.cedula || ''),
    address: String(data.address || ''),
    state: String(data.state || 'Delta Amacuro'),
    municipality: String(data.municipality || ''),
    city: String(data.city || ''),
    parish: String(data.parish || ''),
    sector: String(data.sector || ''),
    zone: String(data.zone || ''),
    phone: String(data.phone || ''),
    email: String(data.email || ''),
    planName: String(data.planName || ''),
    planSpeedMbps: Number(data.planSpeedMbps) || 0,
    monthlyFeeUsd: Number(data.monthlyFeeUsd) || 0,
    installationDate: String(data.installationDate || todayIso()),
    cutoffDate,
    status: computeClientStatus(cutoffDate, rawStatus),
    lastPaymentDate: String(data.lastPaymentDate || ''),
    createdBy: String(data.createdBy || ''),
  };
}

function mapPaymentDoc(d: { id: string; data: () => Record<string, unknown> }): PaymentRecord {
  const data = d.data();
  return {
    id: d.id,
    clientId: String(data.clientId || ''),
    clientName: String(data.clientName || ''),
    cedula: String(data.cedula || ''),
    reference: String(data.reference || ''),
    originBank: String(data.originBank || ''),
    payerPhone: String(data.payerPhone || ''),
    payerCedula: String(data.payerCedula || ''),
    amountBs: Number(data.amountBs) || 0,
    amountUsd: Number(data.amountUsd) || 0,
    bcvRate: Number(data.bcvRate) || 1,
    paymentDate: String(data.paymentDate || todayIso()),
    monthCovered: String(data.monthCovered || ''),
    method: data.method as PaymentRecord['method'],
    status: data.status as PaymentRecord['status'],
    bdvResponseCode: String(data.bdvResponseCode || ''),
    bdvConciliationId: String(data.bdvConciliationId || ''),
    bdvMode: (data.bdvMode as 'demo' | 'produccion') || 'demo',
    notes: String(data.notes || ''),
    createdBy: String(data.createdBy || ''),
  };
}

function mapIncomeDoc(d: { id: string; data: () => Record<string, unknown> }): IncomeEntry {
  const data = d.data();
  return {
    id: d.id,
    description: String(data.description || ''),
    category: (data.category as IncomeEntry['category']) || 'otros',
    amountUsd: Number(data.amountUsd) || 0,
    amountBs: Number(data.amountBs) || 0,
    bcvRate: Number(data.bcvRate) || 1,
    date: String(data.date || todayIso()),
    paymentId: String(data.paymentId || ''),
    clientName: String(data.clientName || ''),
    method: String(data.method || ''),
    createdBy: String(data.createdBy || ''),
  };
}

function mapExpenseDoc(d: { id: string; data: () => Record<string, unknown> }): ExpenseEntry {
  const data = d.data();
  return {
    id: d.id,
    description: String(data.description || ''),
    category: (data.category as ExpenseEntry['category']) || 'otros',
    amountUsd: Number(data.amountUsd) || 0,
    amountBs: Number(data.amountBs) || 0,
    bcvRate: Number(data.bcvRate) || 1,
    date: String(data.date || todayIso()),
    paymentMethod: String(data.paymentMethod || ''),
    vendor: String(data.vendor || ''),
    receiptRef: String(data.receiptRef || ''),
    createdBy: String(data.createdBy || ''),
  };
}

function mapUserDoc(d: { id: string; data: () => Record<string, unknown> }): UserProfile {
  const data = d.data();
  return {
    uid: d.id,
    displayName: String(data.displayName || ''),
    email: String(data.email || ''),
    role: (data.role as UserProfile['role']) || 'tecnico',
    zone: String(data.zone || ''),
  };
}

export interface WorkspaceSubscriptionCallbacks {
  onSettings: (settings: CompanySettings) => void;
  onPlans: (plans: InternetPlan[]) => void;
  onClients: (clients: ClientRecord[]) => void;
  onPayments: (payments: PaymentRecord[]) => void;
  onOrders: (orders: InstallationOrder[]) => void;
  onIncomes: (incomes: IncomeEntry[]) => void;
  onExpenses: (expenses: ExpenseEntry[]) => void;
  onUsers: (users: UserProfile[]) => void;
  onFirstSynced?: () => void;
  onError?: (error: Error, path: string) => void;
}

export function subscribeWorkspaceData(
  profile: UserProfile,
  callbacks: WorkspaceSubscriptionCallbacks
): Unsubscribe {
  if (demoModeActive) {
    const emitDemo = () => {
      const ddb = loadDemoDb();
      if (profile.role === 'admin') {
        callbacks.onSettings({ ...ddb.settings });
        callbacks.onPlans([...ddb.plans].sort((a, b) => a.speedMbps - b.speedMbps));
        callbacks.onClients(
          ddb.clients
            .map((c) => ({ ...c, status: computeClientStatus(c.cutoffDate, c.status) }))
            .sort((a, b) => a.cutoffDate.localeCompare(b.cutoffDate))
        );
        callbacks.onPayments([...ddb.payments].sort((a, b) => b.paymentDate.localeCompare(a.paymentDate)));
        callbacks.onOrders([...ddb.orders].sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate)));
        callbacks.onIncomes([...ddb.incomes].sort((a, b) => b.date.localeCompare(a.date)));
        callbacks.onExpenses([...ddb.expenses].sort((a, b) => b.date.localeCompare(a.date)));
        callbacks.onUsers([...ddb.users]);
      } else {
        callbacks.onPlans(
          ddb.plans.filter((p) => p.active).sort((a, b) => a.speedMbps - b.speedMbps)
        );
        callbacks.onOrders(
          ddb.orders
            .filter((o) => o.status === 'disponible' || o.assignedTechId === profile.uid)
            .sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate))
        );
        callbacks.onClients([]);
        callbacks.onPayments([]);
        callbacks.onIncomes([]);
        callbacks.onExpenses([]);
      }
      callbacks.onFirstSynced?.();
    };

    emitDemo();

    const onStorage = (e: StorageEvent) => {
      if (e.key === DEMO_DB_STORAGE_KEY) {
        invalidateDemoMemoryCache();
        emitDemo();
      }
    };
    const onLocalUpdate = () => emitDemo();

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', onStorage);
      window.addEventListener(DEMO_DB_UPDATED_EVENT, onLocalUpdate);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
        window.removeEventListener(DEMO_DB_UPDATED_EVENT, onLocalUpdate);
      }
    };
  }

  const unsubs: Unsubscribe[] = [];
  const pending = new Set<string>();
  let syncedNotified = false;

  const markSynced = (key: string) => {
    pending.delete(key);
    if (!syncedNotified && pending.size === 0) {
      syncedNotified = true;
      callbacks.onFirstSynced?.();
    }
  };

  const handleSnapError = (key: string, op: OperationType, path: string, err: unknown) => {
    const info = buildFirestoreErrorInfo(err, op, path);
    console.error('Firestore Realtime Error: ', JSON.stringify(info));
    markSynced(key);
    callbacks.onError?.(new Error(JSON.stringify(info)), path);
  };

  if (profile.role === 'admin') {
    ['settings', 'plans', 'clients', 'payments', 'installations', 'incomes', 'expenses', 'users'].forEach(
      (k) => pending.add(k)
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'settings', 'general'),
        (snap) => {
          callbacks.onSettings(snap.exists() ? mapSettingsData(snap.data()) : DEFAULT_SETTINGS);
          markSynced('settings');
        },
        (err) => handleSnapError('settings', OperationType.GET, 'settings/general', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'plans'), limit(50)),
        (snap) => {
          callbacks.onPlans(snap.docs.map(mapPlanDoc).sort((a, b) => a.speedMbps - b.speedMbps));
          markSynced('plans');
        },
        (err) => handleSnapError('plans', OperationType.LIST, 'plans', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'clients'), orderBy('cutoffDate', 'asc'), limit(3000)),
        (snap) => {
          callbacks.onClients(snap.docs.map(mapClientDoc));
          markSynced('clients');
        },
        (err) => handleSnapError('clients', OperationType.LIST, 'clients', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'payments'), orderBy('paymentDate', 'desc'), limit(2000)),
        (snap) => {
          callbacks.onPayments(snap.docs.map(mapPaymentDoc));
          markSynced('payments');
        },
        (err) => handleSnapError('payments', OperationType.LIST, 'payments', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'installations'), orderBy('scheduledDate', 'desc'), limit(500)),
        (snap) => {
          callbacks.onOrders(snap.docs.map(mapOrderDoc));
          markSynced('installations');
        },
        (err) => handleSnapError('installations', OperationType.LIST, 'installations', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'incomes'), orderBy('date', 'desc'), limit(2000)),
        (snap) => {
          callbacks.onIncomes(snap.docs.map(mapIncomeDoc));
          markSynced('incomes');
        },
        (err) => handleSnapError('incomes', OperationType.LIST, 'incomes', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'expenses'), orderBy('date', 'desc'), limit(1000)),
        (snap) => {
          callbacks.onExpenses(snap.docs.map(mapExpenseDoc));
          markSynced('expenses');
        },
        (err) => handleSnapError('expenses', OperationType.LIST, 'expenses', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'users'), limit(100)),
        (snap) => {
          callbacks.onUsers(snap.docs.map(mapUserDoc));
          markSynced('users');
        },
        (err) => handleSnapError('users', OperationType.LIST, 'users', err)
      )
    );
  } else {
    // Strict technician isolation: never subscribe to financial or client collections
    callbacks.onClients([]);
    callbacks.onPayments([]);
    callbacks.onIncomes([]);
    callbacks.onExpenses([]);

    ['plans', 'installations_avail', 'installations_mine'].forEach((k) => pending.add(k));

    unsubs.push(
      onSnapshot(
        query(collection(db, 'plans'), where('active', '==', true), limit(50)),
        (snap) => {
          callbacks.onPlans(snap.docs.map(mapPlanDoc).sort((a, b) => a.speedMbps - b.speedMbps));
          markSynced('plans');
        },
        (err) => handleSnapError('plans', OperationType.LIST, 'plans', err)
      )
    );

    let availOrders: InstallationOrder[] = [];
    let mineOrders: InstallationOrder[] = [];
    const emitMergedOrders = () => {
      const merged = new Map<string, InstallationOrder>();
      availOrders.forEach((o) => merged.set(o.id, o));
      mineOrders.forEach((o) => merged.set(o.id, o));
      callbacks.onOrders(
        Array.from(merged.values()).sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate))
      );
    };

    unsubs.push(
      onSnapshot(
        query(collection(db, 'installations'), where('status', '==', 'disponible'), limit(100)),
        (snap) => {
          availOrders = snap.docs.map(mapOrderDoc);
          emitMergedOrders();
          markSynced('installations_avail');
        },
        (err) => handleSnapError('installations_avail', OperationType.LIST, 'installations', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'installations'), where('assignedTechId', '==', profile.uid), limit(100)),
        (snap) => {
          mineOrders = snap.docs.map(mapOrderDoc);
          emitMergedOrders();
          markSynced('installations_mine');
        },
        (err) => handleSnapError('installations_mine', OperationType.LIST, 'installations', err)
      )
    );
  }

  return () => {
    unsubs.forEach((fn) => fn());
  };
}

/**
 * Seeds a curated, compact demonstration dataset (explicit user action only)
 * with <= 10 clients per quota efficiency rules.
 */
export async function seedDemoDataset(uid: string, bcvRate: number): Promise<void> {
  if (demoModeActive) {
    resetDemoDb();
    return;
  }
  try {
    const sentinelRef = doc(db, 'meta', 'demo_seed');
    const sentinelSnap = await getDoc(sentinelRef);
    if (sentinelSnap.exists() && sentinelSnap.data().seeded) {
      return;
    }

    const batch = writeBatch(db);

    // Settings
    batch.set(doc(db, 'settings', 'general'), {
      ...DEFAULT_SETTINGS,
      bcvRate,
      updatedAt: serverTimestamp(),
    });

    // Plans
    const plansData = [
      { name: 'Fibra Hogar 100 Mbps', speedMbps: 100, monthlyFeeUsd: 20, description: 'Navegación, streaming HD y teletrabajo.' },
      { name: 'Fibra Familia 200 Mbps', speedMbps: 200, monthlyFeeUsd: 25, description: 'Plan recomendado para hogares conectados.' },
      { name: 'Fibra Pro 300 Mbps', speedMbps: 300, monthlyFeeUsd: 35, description: 'Simétrico para gaming y oficinas pequeñas.' },
      { name: 'Fibra Pyme 500 Mbps', speedMbps: 500, monthlyFeeUsd: 55, description: 'Prioridad empresarial y soporte dedicado.' },
    ];
    plansData.forEach((p, idx) => {
      batch.set(doc(db, 'plans', `plan_seed_${idx + 1}`), {
        ...p,
        active: true,
        createdAt: serverTimestamp(),
      });
    });

    // 8 realistic Venezuelan clients covering activo, por_vencer, suspendido
    const now = new Date();
    const fmt = (offsetDays: number) => {
      const d = new Date(now);
      d.setDate(d.getDate() + offsetDays);
      return d.toISOString().slice(0, 10);
    };

    const clientsSeed = [
      { firstName: 'Alejandro', lastName: 'Rojas', cedula: 'V-18452310', address: 'Calle Bolívar, Edif. Delta Piso 2', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Tucupita', parish: 'San José', sector: 'Calle Bolívar', zone: 'Calle Bolívar', phone: '0414-2390145', planName: 'Fibra Familia 200 Mbps', planSpeedMbps: 200, monthlyFeeUsd: 25, installationDate: fmt(-180), cutoffDate: fmt(18), status: 'activo', lastPaymentDate: fmt(-12) },
      { firstName: 'Valentina', lastName: 'Salazar', cedula: 'V-24819022', address: 'Urb. San Rafael, Calle 4 Casa 12', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'San Rafael', parish: 'Monseñor Argimiro García', sector: 'Urbanización San Rafael', zone: 'Urbanización San Rafael', phone: '0424-8821930', planName: 'Fibra Pro 300 Mbps', planSpeedMbps: 300, monthlyFeeUsd: 35, installationDate: fmt(-120), cutoffDate: fmt(3), status: 'por_vencer', lastPaymentDate: fmt(-27) },
      { firstName: 'Luis', lastName: 'Herrera', cedula: 'V-15203891', address: 'Calle Pativilca, Local Comercial 8', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Tucupita', parish: 'San José', sector: 'Centro', zone: 'Centro', phone: '0412-5598123', planName: 'Fibra Pyme 500 Mbps', planSpeedMbps: 500, monthlyFeeUsd: 55, installationDate: fmt(-240), cutoffDate: fmt(21), status: 'activo', lastPaymentDate: fmt(-9) },
      { firstName: 'Gabriela', lastName: 'Méndez', cedula: 'V-20912405', address: 'Sector Paloma, Calle Principal Casa 19', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Paloma', parish: 'Leonardo Ruiz Pineda', sector: 'Paloma', zone: 'Paloma', phone: '0416-7412980', planName: 'Fibra Hogar 100 Mbps', planSpeedMbps: 100, monthlyFeeUsd: 20, installationDate: fmt(-95), cutoffDate: fmt(-4), status: 'suspendido', lastPaymentDate: fmt(-34) },
      { firstName: 'José', lastName: 'Castillo', cedula: 'V-13984220', address: 'Sierra Imataca, Calle Las Brisas Casa 7', state: 'Delta Amacuro', municipality: 'Casacoima', city: 'Sierra Imataca', parish: 'Imataca', sector: 'Las Brisas', zone: 'Las Brisas', phone: '0414-3918821', planName: 'Fibra Familia 200 Mbps', planSpeedMbps: 200, monthlyFeeUsd: 25, installationDate: fmt(-60), cutoffDate: fmt(14), status: 'activo', lastPaymentDate: fmt(-16) },
      { firstName: 'Mariana', lastName: 'Paredes', cedula: 'V-27410985', address: 'Av. La Perimetral, Res. Orinoco Apto 3A', state: 'Delta Amacuro', municipality: 'Tucupita', city: 'Tucupita', parish: 'Mariscal Antonio José de Sucre', sector: 'La Perimetral', zone: 'La Perimetral', phone: '0424-6120933', planName: 'Fibra Pro 300 Mbps', planSpeedMbps: 300, monthlyFeeUsd: 35, installationDate: fmt(-145), cutoffDate: fmt(2), status: 'por_vencer', lastPaymentDate: fmt(-28) },
      { firstName: 'Ricardo', lastName: 'Peña', cedula: 'J-40912834-5', address: 'Carretera Nacional vía El Triunfo, Galpón 4', state: 'Delta Amacuro', municipality: 'Casacoima', city: 'El Triunfo', parish: 'Manuel Piar', sector: 'El Triunfo', zone: 'El Triunfo', phone: '0412-9013482', planName: 'Fibra Pyme 500 Mbps', planSpeedMbps: 500, monthlyFeeUsd: 55, installationDate: fmt(-300), cutoffDate: fmt(25), status: 'activo', lastPaymentDate: fmt(-5) },
      { firstName: 'Sofía', lastName: 'Navarro', cedula: 'V-21330841', address: 'Sector El Muelle, Casa 14', state: 'Delta Amacuro', municipality: 'Pedernales', city: 'Pedernales', parish: 'Pedernales', sector: 'Sector El Muelle', zone: 'Sector El Muelle', phone: '0414-7745120', planName: 'Fibra Hogar 100 Mbps', planSpeedMbps: 100, monthlyFeeUsd: 20, installationDate: fmt(-45), cutoffDate: fmt(-2), status: 'suspendido', lastPaymentDate: fmt(-32) },
    ];

    clientsSeed.forEach((c, idx) => {
      batch.set(doc(db, 'clients', `client_seed_${idx + 1}`), {
        ...c,
        email: '',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    // 4 installation work orders (3 available, 1 completed)
    const ordersSeed = [
      {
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
      },
      {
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
      },
      {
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
      },
      {
        clientName: 'Héctor Guzmán',
        cedula: 'V-17654321',
        phone: '0414-9981203',
        address: 'Piacoa Centro, Calle Principal Casa 11',
        zone: 'Casacoima · Juan Bautista Arismendi',
        planName: 'Fibra Hogar 100 Mbps',
        planSpeedMbps: 100,
        scheduledDate: fmt(-2),
        status: 'completada',
        assignedTechId: uid,
        assignedTechName: 'Equipo Técnico',
        notes: 'Instalación estándar residencial.',
        ontSerial: 'HWTC9482A11F',
        powerDbm: '-17.8 dBm',
        completionNotes: 'Señal óptima y prueba de velocidad verificada.',
      },
    ];
    ordersSeed.forEach((o, idx) => {
      batch.set(doc(db, 'installations', `order_seed_${idx + 1}`), {
        ontSerial: '',
        powerDbm: '',
        completionNotes: '',
        ...o,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    // Multi-month sample incomes & expenses for rich initial financial charts
    const monthOffsetIso = (monthsAgo: number, day: number) => {
      const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, day);
      return d.toISOString().slice(0, 10);
    };

    const incomesSeed = [
      { description: 'Lote cobranzas mensualidades — Octubre', category: 'mensualidad', amountUsd: 4250, date: monthOffsetIso(2, 18), method: 'pago_movil_bdv' },
      { description: 'Instalaciones nuevas — Octubre', category: 'instalacion', amountUsd: 640, date: monthOffsetIso(2, 24), method: 'transferencia_bdv' },
      { description: 'Lote cobranzas mensualidades — Noviembre', category: 'mensualidad', amountUsd: 4680, date: monthOffsetIso(1, 15), method: 'pago_movil_bdv' },
      { description: 'Venta de routers WiFi 6 — Noviembre', category: 'equipo_router', amountUsd: 520, date: monthOffsetIso(1, 22), method: 'efectivo_usd' },
      { description: `Mensualidad ${currentMonthLabel()} — Cobros BDV`, category: 'mensualidad', amountUsd: 5120, date: monthOffsetIso(0, 10), method: 'pago_movil_bdv' },
      { description: 'Instalaciones nuevas y reconexiones', category: 'instalacion', amountUsd: 780, date: monthOffsetIso(0, 14), method: 'transferencia_bdv' },
    ];
    incomesSeed.forEach((inc, idx) => {
      batch.set(doc(db, 'incomes', `income_seed_${idx + 1}`), {
        ...inc,
        amountBs: Number((inc.amountUsd * bcvRate).toFixed(2)),
        bcvRate,
        paymentId: '',
        clientName: 'Cartera Fibrapin',
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    });

    const expensesSeed = [
      { description: 'Enlace troncal dedicado 10 Gbps — Carrier', category: 'enlace_troncal', amountUsd: 1650, date: monthOffsetIso(2, 10), vendor: 'NetCarrier VE', paymentMethod: 'transferencia_bdv', receiptRef: 'FAC-2901' },
      { description: 'Nómina cuadrilla técnica y soporte', category: 'nomina', amountUsd: 1480, date: monthOffsetIso(2, 28), vendor: 'Equipo Fibrapin', paymentMethod: 'pago_movil_bdv', receiptRef: 'NOM-10' },
      { description: 'Enlace troncal dedicado 10 Gbps — Carrier', category: 'enlace_troncal', amountUsd: 1650, date: monthOffsetIso(1, 10), vendor: 'NetCarrier VE', paymentMethod: 'transferencia_bdv', receiptRef: 'FAC-3018' },
      { description: 'Compra bobinas fibra drop y cajas NAP', category: 'fibra_materiales', amountUsd: 920, date: monthOffsetIso(1, 19), vendor: 'Distribuidora Óptica C.A.', paymentMethod: 'efectivo_usd', receiptRef: 'FAC-881' },
      { description: 'Enlace troncal + energía nodo central', category: 'enlace_troncal', amountUsd: 1890, date: monthOffsetIso(0, 8), vendor: 'NetCarrier VE', paymentMethod: 'transferencia_bdv', receiptRef: 'FAC-3144' },
      { description: 'Compra 30 equipos ONT GPON Dual Band', category: 'equipos_ont', amountUsd: 840, date: monthOffsetIso(0, 12), vendor: 'TechImport Caracas', paymentMethod: 'zelle', receiptRef: 'INV-4490' },
    ];
    expensesSeed.forEach((exp, idx) => {
      batch.set(doc(db, 'expenses', `expense_seed_${idx + 1}`), {
        ...exp,
        amountBs: Number((exp.amountUsd * bcvRate).toFixed(2)),
        bcvRate,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    });

    // Confirmed sample payments
    const paymentsSeed = [
      { clientId: 'client_seed_1', clientName: 'Alejandro Rojas', cedula: 'V-18452310', reference: '88412093', originBank: '0102 - Banco de Venezuela', payerPhone: '0414-2390145', payerCedula: 'V-18452310', amountUsd: 25, paymentDate: fmt(-12), method: 'pago_movil_bdv', status: 'confirmado', bdvResponseCode: '00', bdvConciliationId: 'BDV-DEMO-20261216-412093-512' },
      { clientId: 'client_seed_3', clientName: 'Luis Herrera', cedula: 'V-15203891', reference: '72901844', originBank: '0134 - Banesco', payerPhone: '0412-5598123', payerCedula: 'V-15203891', amountUsd: 55, paymentDate: fmt(-9), method: 'pago_movil_bdv', status: 'confirmado', bdvResponseCode: '00', bdvConciliationId: 'BDV-DEMO-20261219-901844-219' },
      { clientId: 'client_seed_7', clientName: 'Ricardo Peña', cedula: 'J-40912834-5', reference: '90218477', originBank: '0102 - Banco de Venezuela', payerPhone: '0412-9013482', payerCedula: 'J-40912834-5', amountUsd: 55, paymentDate: fmt(-5), method: 'transferencia_bdv', status: 'confirmado', bdvResponseCode: '00', bdvConciliationId: 'BDV-DEMO-20261223-218477-804' },
    ];
    paymentsSeed.forEach((pay, idx) => {
      batch.set(doc(db, 'payments', `payment_seed_${idx + 1}`), {
        ...pay,
        amountBs: Number((pay.amountUsd * bcvRate).toFixed(2)),
        bcvRate,
        monthCovered: currentMonthLabel(),
        bdvMode: 'demo',
        notes: 'Conciliado en demo BDV',
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    });

    batch.set(sentinelRef, {
      seeded: true,
      seededAt: serverTimestamp(),
      seededBy: uid,
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'meta/demo_seed');
  }
}

export async function clearAllOrDemoData(options: {
  demoOnly: boolean;
  keepPlans: boolean;
}): Promise<{ removedCount: number }> {
  if (demoModeActive) {
    const res = clearDemoDatabase(options);
    return { removedCount: res.removedCount };
  }

  const targetCollections = options.keepPlans
    ? ['clients', 'payments', 'installations', 'incomes', 'expenses']
    : ['clients', 'payments', 'installations', 'incomes', 'expenses', 'plans'];

  const refsToDelete: ReturnType<typeof doc>[] = [];

  try {
    for (const colName of targetCollections) {
      const snap = await getDocs(collection(db, colName));
      snap.docs.forEach((d) => {
        if (!options.demoOnly || isSeededRecordId(d.id)) {
          refsToDelete.push(doc(db, colName, d.id));
        }
      });
    }

    // Clear demo seed sentinel so user can optionally re-seed later if needed
    refsToDelete.push(doc(db, 'meta', 'demo_seed'));

    const CHUNK_SIZE = 350;
    for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
      const slice = refsToDelete.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      slice.forEach((ref) => batch.delete(ref));
      await batch.commit();
    }

    // Exclude the sentinel doc from the user-facing deleted count
    return { removedCount: Math.max(0, refsToDelete.length - 1) };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'cleanup');
  }
}
