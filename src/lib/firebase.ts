import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { isSupabaseAuthConfigured, supabase } from './supabase';

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAP_ADMIN_EMAIL = 'jabcreativo@gmail.com';

async function resolveBearerToken(): Promise<string> {
  if (isSupabaseAuthConfigured && supabase) {
    const { data, error } = await supabase.auth.getSession();
    if (!error && data.session?.access_token) {
      return data.session.access_token;
    }
  }

  await auth.authStateReady();
  const user = auth.currentUser;
  if (user) {
    return user.getIdToken();
  }

  throw new Error('Debes iniciar sesión para continuar.');
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = await resolveBearerToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'fibrapin');

  return fetch(input, {
    ...init,
    headers,
    credentials: 'same-origin',
  });
}

export async function pgApiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authFetch(path, init);
  const rawText = await res.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const errMsg =
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Error de servidor (${res.status}).`;
    throw new Error(errMsg);
  }

  if (parsed === null && rawText) {
    throw new Error('Respuesta inesperada del servidor.');
  }

  return parsed as T;
}
