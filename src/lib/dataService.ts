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
import { pgApiRequest } from './firebase';
import type { LegacyCsvImportResult, ParsedClientImportRow } from './excel';
import { isSeededRecordId, loadDemoDb } from './demoStore';
import { apiRequest } from './sqliteClient';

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

function prefixBase(): '/api/db' | '/api/pg' {
  return demoModeActive ? '/api/db' : '/api/pg';
}

async function requestDb<T>(path: string, init: RequestInit = {}): Promise<T> {
  const fullPath = `${prefixBase()}${path}`;
  return demoModeActive ? apiRequest<T>(fullPath, init) : pgApiRequest<T>(fullPath, init);
}

export async function ensureUserProfile(
  _uid: string,
  _email: string,
  _displayName: string,
  _emailVerified: boolean
): Promise<UserProfile> {
  const res = await pgApiRequest<{ user: UserProfile }>('/api/pg/session', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return res.user;
}

export async function fetchSettings(): Promise<CompanySettings> {
  return requestDb<CompanySettings>('/settings');
}

export async function saveSettings(settings: CompanySettings): Promise<void> {
  await requestDb('/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

export async function fetchPlans(activeOnly = false): Promise<InternetPlan[]> {
  return requestDb<InternetPlan[]>(`/plans${activeOnly ? '?active=1' : ''}`);
}

export async function savePlan(plan: Omit<InternetPlan, 'id'>, existingId?: string): Promise<void> {
  if (existingId) {
    await requestDb(`/plans/${encodeURIComponent(existingId)}`, {
      method: 'PUT',
      body: JSON.stringify(plan),
    });
  } else {
    await requestDb('/plans', {
      method: 'POST',
      body: JSON.stringify(plan),
    });
  }
}

export async function fetchClients(maxCount = 3000): Promise<ClientRecord[]> {
  return requestDb<ClientRecord[]>(`/clients?limit=${encodeURIComponent(String(maxCount))}`);
}

export async function saveClient(
  payload: Omit<ClientRecord, 'id' | 'createdBy'>,
  _uid: string,
  existingId?: string
): Promise<string> {
  if (existingId) {
    const res = await requestDb<{ id: string }>(
      `/clients/${encodeURIComponent(existingId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
    return res.id;
  }
  const res = await requestDb<{ id: string }>('/clients', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.id;
}

export async function removeClient(clientId: string): Promise<void> {
  await requestDb(`/clients/${encodeURIComponent(clientId)}`, {
    method: 'DELETE',
  });
}

export async function batchImportClients(
  rows: ParsedClientImportRow[],
  _uid: string,
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  const CHUNK_SIZE = 300;
  let importedTotal = 0;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    const res = await requestDb<{ imported: number }>('/clients/import', {
      method: 'POST',
      body: JSON.stringify({ rows: chunk }),
    });
    importedTotal += res.imported;
    onProgress?.(Math.min(i + chunk.length, rows.length), rows.length);
  }
  return importedTotal;
}

export async function batchImportLegacyCsv(
  data: LegacyCsvImportResult,
  _uid: string,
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

  const CLIENT_CHUNK = 250;
  const PAYMENT_CHUNK = 300;
  let clientsCreated = 0;
  let clientsUpdated = 0;
  let paymentsCreated = 0;
  let doneOps = 0;
  const resolvedClientIds: Record<string, string> = {};
  const resolvedCedulas: Record<string, string> = {};

  data.existingMatches.forEach((m) => {
    if (m.clientKey && m.existingClientId) {
      resolvedClientIds[m.clientKey] = m.existingClientId;
      resolvedCedulas[m.clientKey] = m.cedula || 'P-0000000';
    }
  });
  data.newClients.forEach((c) => {
    if (c.clientKey) {
      resolvedCedulas[c.clientKey] = c.cedula || 'P-0000000';
    }
  });

  for (let i = 0; i < data.newClients.length; i += CLIENT_CHUNK) {
    const slice = data.newClients.slice(i, i + CLIENT_CHUNK);
    const res = await requestDb<{
      clientsCreated: number;
      clientsUpdated: number;
      paymentsCreated: number;
      clientIdMap?: Record<string, string>;
    }>('/clients/import-legacy', {
      method: 'POST',
      body: JSON.stringify({
        newClients: slice,
        existingMatches: [],
        payments: [],
        bcvRate: safeRate,
        includeIncomes: false,
      }),
    });
    clientsCreated += res.clientsCreated;
    if (res.clientIdMap) {
      Object.assign(resolvedClientIds, res.clientIdMap);
    }
    doneOps += slice.length;
    onProgress?.(doneOps, Math.max(1, totalOps));
  }

  for (let i = 0; i < data.existingMatches.length; i += CLIENT_CHUNK) {
    const slice = data.existingMatches.slice(i, i + CLIENT_CHUNK);
    const res = await requestDb<{
      clientsCreated: number;
      clientsUpdated: number;
      paymentsCreated: number;
    }>('/clients/import-legacy', {
      method: 'POST',
      body: JSON.stringify({
        newClients: [],
        existingMatches: slice,
        payments: [],
        bcvRate: safeRate,
        includeIncomes: false,
      }),
    });
    clientsUpdated += res.clientsUpdated;
    doneOps += slice.length;
    onProgress?.(doneOps, Math.max(1, totalOps));
  }

  for (let i = 0; i < data.payments.length; i += PAYMENT_CHUNK) {
    const slice = data.payments.slice(i, i + PAYMENT_CHUNK).map((p) => ({
      ...p,
      existingClientId: p.existingClientId || resolvedClientIds[p.clientKey] || undefined,
      cedula: resolvedCedulas[p.clientKey] || 'P-0000000',
    }));
    const res = await requestDb<{
      clientsCreated: number;
      clientsUpdated: number;
      paymentsCreated: number;
    }>('/clients/import-legacy', {
      method: 'POST',
      body: JSON.stringify({
        newClients: [],
        existingMatches: [],
        payments: slice,
        bcvRate: safeRate,
        includeIncomes,
      }),
    });
    paymentsCreated += res.paymentsCreated;
    doneOps += slice.length * (includeIncomes ? 2 : 1);
    onProgress?.(doneOps, Math.max(1, totalOps));
  }

  onProgress?.(Math.max(1, totalOps), Math.max(1, totalOps));
  return { clientsCreated, clientsUpdated, paymentsCreated };
}

export async function fetchPayments(maxCount = 300): Promise<PaymentRecord[]> {
  return requestDb<PaymentRecord[]>(`/payments?limit=${encodeURIComponent(String(maxCount))}`);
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
  const res = await requestDb<{ id: string }>('/payments/atomic', {
    method: 'POST',
    body: JSON.stringify({
      clientId: params.client.id,
      reference: params.reference,
      originBank: params.originBank,
      payerPhone: params.payerPhone,
      payerCedula: params.payerCedula,
      amountBs: params.amountBs,
      amountUsd: params.amountUsd,
      bcvRate: params.bcvRate,
      paymentDate: params.paymentDate,
      monthCovered: params.monthCovered,
      method: params.method,
      status: params.status,
      bdvResponseCode: params.bdvResponseCode,
      bdvConciliationId: params.bdvConciliationId,
      notes: params.notes,
    }),
  });
  return res.id;
}

export async function fetchInstallationsAdmin(maxCount = 200): Promise<InstallationOrder[]> {
  return requestDb<InstallationOrder[]>(
    `/installations?limit=${encodeURIComponent(String(maxCount))}`
  );
}

export async function fetchInstallationsForTechnician(_uid: string): Promise<InstallationOrder[]> {
  return requestDb<InstallationOrder[]>('/installations?limit=200');
}

export async function createInstallationOrder(
  order: Omit<InstallationOrder, 'id' | 'createdBy' | 'assignedTechId' | 'assignedTechName' | 'status'>,
  _uid: string
): Promise<string> {
  const res = await requestDb<{ id: string }>('/installations', {
    method: 'POST',
    body: JSON.stringify(order),
  });
  return res.id;
}

export async function claimInstallationOrder(
  orderId: string,
  _uid: string,
  _techName: string
): Promise<void> {
  await requestDb(`/installations/${encodeURIComponent(orderId)}/claim`, {
    method: 'POST',
  });
}

export async function releaseInstallationOrder(orderId: string): Promise<void> {
  await requestDb(`/installations/${encodeURIComponent(orderId)}/release`, {
    method: 'POST',
  });
}

export async function completeInstallationOrder(
  orderId: string,
  ontSerial: string,
  powerDbm: string,
  completionNotes: string
): Promise<void> {
  await requestDb(`/installations/${encodeURIComponent(orderId)}/complete`, {
    method: 'POST',
    body: JSON.stringify({ ontSerial, powerDbm, completionNotes }),
  });
}

export async function deleteInstallationOrder(orderId: string): Promise<void> {
  await requestDb(`/installations/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
  });
}

export async function fetchIncomes(maxCount = 500): Promise<IncomeEntry[]> {
  return requestDb<IncomeEntry[]>(`/incomes?limit=${encodeURIComponent(String(maxCount))}`);
}

export async function createIncome(
  entry: Omit<IncomeEntry, 'id' | 'createdBy'>,
  _uid: string
): Promise<void> {
  await requestDb('/incomes', {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}

export async function deleteIncome(id: string): Promise<void> {
  await requestDb(`/incomes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function fetchExpenses(maxCount = 500): Promise<ExpenseEntry[]> {
  return requestDb<ExpenseEntry[]>(`/expenses?limit=${encodeURIComponent(String(maxCount))}`);
}

export async function createExpense(
  entry: Omit<ExpenseEntry, 'id' | 'createdBy'>,
  _uid: string
): Promise<void> {
  await requestDb('/expenses', {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}

export async function deleteExpense(id: string): Promise<void> {
  await requestDb(`/expenses/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function fetchAllUsersAdmin(): Promise<UserProfile[]> {
  return requestDb<UserProfile[]>('/users');
}

export async function updateUserRoleAdmin(
  targetUser: UserProfile,
  newRole: 'admin' | 'tecnico',
  _adminUid: string
): Promise<void> {
  await requestDb(`/users/${encodeURIComponent(targetUser.uid)}/role`, {
    method: 'PUT',
    body: JSON.stringify({ role: newRole }),
  });
}

export async function seedDemoDataset(_uid: string, bcvRate: number): Promise<void> {
  await requestDb('/seed-demo', {
    method: 'POST',
    body: JSON.stringify({ bcvRate }),
  });
}

export async function clearAllOrDemoData(options: {
  demoOnly: boolean;
  keepPlans: boolean;
}): Promise<{ removedCount: number }> {
  return requestDb<{ removedCount: number }>('/cleanup', {
    method: 'POST',
    body: JSON.stringify(options),
  });
}

export function getLocalMigrationSummary(): {
  realClients: number;
  realPayments: number;
  totalReal: number;
} {
  try {
    const raw = localStorage.getItem('fibrapin_demo_data_v2');
    if (!raw) return { realClients: 0, realPayments: 0, totalReal: 0 };
    const ddb = loadDemoDb();
    const realClients = ddb.clients.filter((c) => !isSeededRecordId(c.id)).length;
    const realPayments = ddb.payments.filter((p) => !isSeededRecordId(p.id)).length;
    const realOrders = ddb.orders.filter((o) => !isSeededRecordId(o.id)).length;
    const realIncomes = ddb.incomes.filter((i) => !isSeededRecordId(i.id)).length;
    const realExpenses = ddb.expenses.filter((e) => !isSeededRecordId(e.id)).length;
    return {
      realClients,
      realPayments,
      totalReal: realClients + realPayments + realOrders + realIncomes + realExpenses,
    };
  } catch {
    return { realClients: 0, realPayments: 0, totalReal: 0 };
  }
}

export async function migrateLocalDataToSqlite(): Promise<{ imported: number }> {
  const ddb = loadDemoDb();
  return apiRequest<{ imported: number }>('/api/db/clients/migrate-local', {
    method: 'POST',
    body: JSON.stringify({
      clients: ddb.clients.filter((c) => !isSeededRecordId(c.id)),
      payments: ddb.payments.filter((p) => !isSeededRecordId(p.id)),
      orders: ddb.orders.filter((o) => !isSeededRecordId(o.id)),
      incomes: ddb.incomes.filter((i) => !isSeededRecordId(i.id)),
      expenses: ddb.expenses.filter((e) => !isSeededRecordId(e.id)),
      plans: ddb.plans.filter((p) => !isSeededRecordId(p.id)),
    }),
  });
}
