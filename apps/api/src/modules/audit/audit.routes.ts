import { Router } from 'express';
import { requireHmoAuth } from '../../middleware/auth.middleware';
import prisma from '../../config/database';
import { sendSuccess } from '../../utils/response';
import { Request, Response } from 'express';

const router = Router();

router.get('/', requireHmoAuth, async (req: Request, res: Response) => {
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 50;
  const where: Record<string, unknown> = { tenantId: req.user!.tenantId };

  if (req.query.resource) where.resource = req.query.resource;
  if (req.query.from || req.query.to) {
    where.createdAt = {
      ...(req.query.from ? { gte: new Date(req.query.from as string) } : {}),
      ...(req.query.to ? { lte: new Date(req.query.to as string) } : {}),
    };
  }

  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: { user: { select: { firstName: true, lastName: true, email: true } } },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.auditLog.count({ where }),
  ]);

  sendSuccess(res, 'Audit logs fetched', logs, 200, { page, limit, total, pages: Math.ceil(total / limit) });
});

export default router;
