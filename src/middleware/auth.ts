import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  getUserRoleByUid,
  syncFirebaseUser,
  type PgUserProfile,
} from '../db/repository.ts';

export interface FirebaseAuthedRequest extends Request {
  firebaseUser?: DecodedIdToken;
  pgUser?: PgUserProfile;
}

interface VerifiedAuthIdentity {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  firebaseDecoded?: DecodedIdToken;
}

function getConfiguredSupabaseAuth(): { url: string; apiKey: string } | null {
  const rawUrl = String(
    process.env['SUPABASE_URL'] || process.env['VITE_SUPABASE_URL'] || ''
  ).trim();
  const apiKey = String(
    process.env['SUPABASE_SERVICE_ROLE_KEY'] ||
      process.env['SUPABASE_ANON_KEY'] ||
      process.env['VITE_SUPABASE_ANON_KEY'] ||
      ''
  ).trim();

  if (!rawUrl || !apiKey) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.')
    ) {
      return null;
    }
    return { url: parsed.origin, apiKey };
  } catch {
    return null;
  }
}

function readJwtIssuerHint(token: string): string {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) return '';
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as { iss?: unknown };
    return typeof parsed.iss === 'string' ? parsed.iss : '';
  } catch {
    return '';
  }
}

async function verifySupabaseJwt(
  token: string,
  config: { url: string; apiKey: string }
): Promise<VerifiedAuthIdentity> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${config.url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: config.apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Supabase Auth HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      id?: string;
      email?: string;
      email_confirmed_at?: string | null;
      confirmed_at?: string | null;
      user_metadata?: { full_name?: string; name?: string };
    };
    if (!data?.id || !data?.email) {
      throw new Error('Supabase Auth sin correo válido.');
    }
    const rawName = data.user_metadata?.full_name || data.user_metadata?.name || '';
    return {
      uid: String(data.id),
      email: String(data.email),
      displayName: String(rawName || data.email.split('@')[0]),
      emailVerified: Boolean(data.email_confirmed_at || data.confirmed_at),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function requireFirebaseAuth(
  req: FirebaseAuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Token de autenticación requerido.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 8192) {
    res.status(401).json({ error: 'Token de autenticación inválido.' });
    return;
  }

  try {
    const supabaseCfg = getConfiguredSupabaseAuth();
    const issuerHint = readJwtIssuerHint(token);
    let identity: VerifiedAuthIdentity;

    if (supabaseCfg && issuerHint === `${supabaseCfg.url}/auth/v1`) {
      identity = await verifySupabaseJwt(token, supabaseCfg);
    } else {
      const decoded = await adminAuth.verifyIdToken(token);
      if (!decoded.uid || !decoded.email) {
        res.status(401).json({ error: 'La cuenta debe tener correo electrónico válido.' });
        return;
      }
      identity = {
        uid: decoded.uid,
        email: decoded.email,
        displayName: String(decoded.name || decoded.email.split('@')[0]),
        emailVerified: Boolean(decoded.email_verified),
        firebaseDecoded: decoded,
      };
    }

    if (identity.firebaseDecoded) {
      req.firebaseUser = identity.firebaseDecoded;
    }

    let profile = await getUserRoleByUid(identity.uid);
    if (!profile) {
      profile = await syncFirebaseUser({
        uid: identity.uid,
        email: identity.email,
        displayName: identity.displayName,
        emailVerified: identity.emailVerified,
      });
    } else if (
      identity.emailVerified &&
      identity.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
      profile.role !== 'admin'
    ) {
      profile = await syncFirebaseUser({
        uid: identity.uid,
        email: identity.email,
        displayName: identity.displayName || profile.displayName,
        emailVerified: true,
      });
    }
    req.pgUser = profile;
    next();
  } catch (error) {
    console.error('[Auth Verification Error]', error);
    res.status(401).json({ error: 'Sesión no válida o expirada.' });
  }
}

export async function requireFirebaseAdmin(
  req: FirebaseAuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireFirebaseAuth(req, res, () => {
    if (req.pgUser?.role !== 'admin') {
      res.status(403).json({ error: 'Se requieren permisos de administrador.' });
      return;
    }
    next();
  });
}
