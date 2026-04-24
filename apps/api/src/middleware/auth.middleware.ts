import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import prisma from '../config/database';
import env from '../config/env';
import { sendUnauthorized, sendForbidden } from '../utils/response';

export interface AuthPayload {
  sub: string;           // TenantUser id
  tenantId: string;
  role: string;
  type: 'hmo_user';
}

export interface HospitalAuthPayload {
  sub: string;           // Hospital id
  email: string;
  type: 'hospital';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
      hospital?: HospitalAuthPayload;
      apiKeyRecord?: { hospitalId?: string; tenantId?: string; isSandbox: boolean };
    }
  }
}

// ── JWT Auth — HMO Users ───────────────────────────────────────────────────

export const requireHmoAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    sendUnauthorized(res, 'Missing or invalid Authorization header');
    return;
  }

  const token = authHeader.slice(7);
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as AuthPayload;
    if (payload.type !== 'hmo_user') {
      sendUnauthorized(res, 'Invalid token type');
      return;
    }
    req.user = payload;
    next();
  } catch {
    sendUnauthorized(res, 'Token expired or invalid');
  }
};

// ── JWT Auth — Hospitals ───────────────────────────────────────────────────

export const requireHospitalAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    sendUnauthorized(res, 'Missing or invalid Authorization header');
    return;
  }

  const token = authHeader.slice(7);
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as HospitalAuthPayload;
    if (payload.type !== 'hospital') {
      sendUnauthorized(res, 'Invalid token type');
      return;
    }
    req.hospital = payload;
    next();
  } catch {
    sendUnauthorized(res, 'Token expired or invalid');
  }
};

// ── API Key Auth — for programmatic access (e.g. MediSeen) ────────────────

import crypto from 'crypto';

export const requireApiKey = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const apiKeyRaw = req.headers['x-api-key'] as string || req.headers['authorization']?.replace('ApiKey ', '');

  if (!apiKeyRaw) {
    sendUnauthorized(res, 'API key required. Provide via X-Api-Key header or Authorization: ApiKey <key>');
    return;
  }

  const apiKey = crypto.createHash('sha256').update(apiKeyRaw).digest('hex');

  const record = await prisma.apiKey.findUnique({ where: { key: apiKey } });
  if (!record || !record.isActive) {
    sendUnauthorized(res, 'Invalid or inactive API key');
    return;
  }

  if (record.expiresAt && record.expiresAt < new Date()) {
    sendUnauthorized(res, 'API key has expired');
    return;
  }

  // Update last used
  await prisma.apiKey.update({
    where: { id: record.id },
    data: { lastUsedAt: new Date() },
  });

  req.apiKeyRecord = {
    hospitalId: record.hospitalId || undefined,
    tenantId: record.tenantId || undefined,
    isSandbox: record.isSandbox,
  };

  next();
};

// ── Role Guard ─────────────────────────────────────────────────────────────

export const requireRole = (...roles: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      sendUnauthorized(res);
      return;
    }
    if (!roles.includes(req.user.role)) {
      sendForbidden(res, `Requires role: ${roles.join(' or ')}`);
      return;
    }
    next();
  };
};
