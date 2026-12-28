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
  if (!token) {
    res.status(401).json({ error: 'Token de autenticación inválido.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.uid || !decoded.email) {
      res.status(401).json({ error: 'La cuenta debe tener correo electrónico válido.' });
      return;
    }
    req.firebaseUser = decoded;
    let profile = await getUserRoleByUid(decoded.uid);
    if (!profile) {
      profile = await syncFirebaseUser({
        uid: decoded.uid,
        email: decoded.email,
        displayName: String(decoded.name || decoded.email.split('@')[0]),
        emailVerified: Boolean(decoded.email_verified),
      });
    } else if (
      decoded.email_verified &&
      decoded.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
      profile.role !== 'admin'
    ) {
      profile = await syncFirebaseUser({
        uid: decoded.uid,
        email: decoded.email,
        displayName: String(decoded.name || profile.displayName),
        emailVerified: true,
      });
    }
    req.pgUser = profile;
    next();
  } catch (error) {
    console.error('[Firebase Auth Error]', error);
    res.status(401).json({ error: 'Sesión de Google no válida o expirada.' });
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
