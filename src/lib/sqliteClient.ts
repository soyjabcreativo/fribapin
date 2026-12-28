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
  headers.set('X-Requested-With', 'Fibrapin-App');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  const rawText = await res.text();
  let parsedJson: unknown = null;
  if (rawText) {
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      parsedJson = null;
    }
  }

  if (!res.ok) {
    const errPayload = parsedJson as { error?: string } | null;
    if (errPayload?.error) {
      throw new Error(errPayload.error);
    }
    if (res.status === 413) {
      throw new Error('El lote supera el límite de tamaño del servidor.');
    }
    throw new Error(`Error HTTP ${res.status} al comunicarse con SQLite.`);
  }

  if (parsedJson === null) {
    throw new Error('El servidor devolvió una respuesta inesperada en lugar de datos SQLite.');
  }

  return parsedJson as T;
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
