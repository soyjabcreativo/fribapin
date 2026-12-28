import type { UserProfile } from '../types';

export interface SqliteDbStats {
  engine: 'sqlite';
  ephemeral?: boolean;
  fileName: string;
  sizeBytes: number;
  counts: {
    clients: number;
    payments: number;
    orders: number;
    incomes: number;
    expenses: number;
    plans: number;
    users: number;
  };
}

// Keep Bearer token strictly in JS memory (never localStorage).
// HttpOnly cookie handles session persistence across reloads and PWA restarts.
let memoryToken = '';

export function setSqliteToken(token: string): void {
  memoryToken = token;
}

export function clearSqliteToken(): void {
  memoryToken = '';
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  if (!res.ok) {
    let message = `Error HTTP ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export async function loginWithSqlite(
  username: string,
  password: string
): Promise<{ token: string; user: UserProfile }> {
  const data = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  setSqliteToken(data.token);
  return data;
}

export async function restoreSqliteSession(): Promise<UserProfile | null> {
  try {
    const data = await apiRequest<{ user: UserProfile }>('/api/auth/me');
    return data.user || null;
  } catch {
    return null;
  }
}

export async function logoutSqliteSession(): Promise<void> {
  try {
    await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  } catch {
    // Ignore logout network failure
  } finally {
    clearSqliteToken();
  }
}

export async function fetchSqliteStatus(): Promise<SqliteDbStats> {
  return apiRequest<SqliteDbStats>('/api/db/status');
}

export async function downloadSqliteBackup(): Promise<void> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch('/api/db/backup', {
    headers,
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw new Error('No se pudo generar el respaldo.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const datePart = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `fibrapin-respaldo-${datePart}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
