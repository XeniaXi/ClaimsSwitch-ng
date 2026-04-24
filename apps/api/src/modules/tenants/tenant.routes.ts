import { Router } from 'express';
import { requireHmoAuth } from '../../middleware/auth.middleware';
import prisma from '../../config/database';
import { sendSuccess } from '../../utils/response';
import { Request, Response } from 'express';
import * as tenantSvc from './tenant.service';

const router = Router();

// Get tenant profile + stats
router.get('/me', requireHmoAuth, async (req: Request, res: Response) => {
  const tenant = await tenantSvc.getTenantProfile(req.user!.tenantId);
  sendSuccess(res, 'Tenant profile', tenant);
});

router.patch('/me', requireHmoAuth, async (req: Request, res: Response) => {
  const tenant = await tenantSvc.updateTenant(req.user!.tenantId, req.body);
  sendSuccess(res, 'Tenant updated', tenant);
});

router.get('/me/stats', requireHmoAuth, async (req: Request, res: Response) => {
  const isSandbox = req.query.isSandbox === 'true';
  const stats = await tenantSvc.getDashboardStats(req.user!.tenantId, isSandbox);
  sendSuccess(res, 'Dashboard stats', stats);
});

// Schemes
router.get('/me/schemes', requireHmoAuth, async (req: Request, res: Response) => {
  const schemes = await prisma.hmoScheme.findMany({ where: { tenantId: req.user!.tenantId }, orderBy: { createdAt: 'desc' } });
  sendSuccess(res, 'Schemes fetched', schemes);
});

router.post('/me/schemes', requireHmoAuth, async (req: Request, res: Response) => {
  const scheme = await tenantSvc.createScheme(req.user!.tenantId, req.body);
  sendSuccess(res, 'Scheme created', scheme, 201);
});

router.patch('/me/schemes/:id', requireHmoAuth, async (req: Request, res: Response) => {
  const scheme = await tenantSvc.updateScheme(req.params.id, req.user!.tenantId, req.body);
  sendSuccess(res, 'Scheme updated', scheme);
});

// Users
router.get('/me/users', requireHmoAuth, async (req: Request, res: Response) => {
  const users = await prisma.tenantUser.findMany({
    where: { tenantId: req.user!.tenantId },
    select: { id: true, email: true, firstName: true, lastName: true, role: true, isActive: true, lastLoginAt: true, createdAt: true },
  });
  sendSuccess(res, 'Users fetched', users);
});

router.post('/me/users', requireHmoAuth, async (req: Request, res: Response) => {
  const user = await tenantSvc.inviteUser(req.user!.tenantId, req.body);
  sendSuccess(res, 'User created', user, 201);
});

// API Keys
router.get('/me/api-keys', requireHmoAuth, async (req: Request, res: Response) => {
  const keys = await prisma.apiKey.findMany({
    where: { tenantId: req.user!.tenantId },
    select: { id: true, key: true, name: true, isSandbox: true, isActive: true, lastUsedAt: true, createdAt: true },
  });
  sendSuccess(res, 'API keys fetched', keys);
});

export default router;
