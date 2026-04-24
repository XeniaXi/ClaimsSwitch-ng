import { Router } from 'express';
import { requireHmoAuth, requireHospitalAuth } from '../../middleware/auth.middleware';
import prisma from '../../config/database';
import { sendSuccess } from '../../utils/response';
import { Request, Response } from 'express';

const router = Router();

// HMO — list & verify hospitals
router.get('/', requireHmoAuth, async (req: Request, res: Response) => {
  const hospitals = await prisma.hospital.findMany({
    where: { isActive: true },
    select: { id: true, name: true, email: true, phone: true, city: true, state: true, nhisCode: true, isVerified: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });
  sendSuccess(res, 'Hospitals fetched', hospitals);
});

router.get('/:id', requireHmoAuth, async (req: Request, res: Response) => {
  const hospital = await prisma.hospital.findUnique({
    where: { id: req.params.id },
    include: { _count: { select: { claims: true, members: true } } },
  });
  if (!hospital) { sendSuccess(res, 'Not found', null, 404); return; }
  sendSuccess(res, 'Hospital fetched', hospital);
});

// Hospital self-service — update profile
router.patch('/me', requireHospitalAuth, async (req: Request, res: Response) => {
  const allowed = ['address', 'phone', 'city', 'state', 'bankName', 'accountNo', 'accountName'];
  const data = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
  const hospital = await prisma.hospital.update({ where: { id: req.hospital!.sub }, data });
  const { password: _p, ...safe } = hospital;
  sendSuccess(res, 'Hospital profile updated', safe);
});

// Hospital self-service — Dashboard Stats
router.get('/me/stats', requireHospitalAuth, async (req: Request, res: Response) => {
  const hospitalId = req.hospital!.sub;
  const isSandbox = req.query.isSandbox === 'true';

  const [totalClaims, totalPaid, rejectedClaims] = await Promise.all([
    prisma.claim.count({ where: { hospitalId, isSandbox } }),
    prisma.settlement.aggregate({ where: { hospitalId, isSandbox, status: 'COMPLETED' }, _sum: { amount: true } }),
    prisma.claim.count({ where: { hospitalId, isSandbox, status: 'REJECTED' } })
  ]);

  sendSuccess(res, 'Stats fetched', {
    totalClaims,
    totalPaid: totalPaid._sum.amount || 0,
    rejectedClaims
  });
});

// Hospital API Keys
router.get('/me/api-keys', requireHospitalAuth, async (req: Request, res: Response) => {
  const keys = await prisma.apiKey.findMany({
    where: { hospitalId: req.hospital!.sub, isActive: true },
    select: { id: true, name: true, isSandbox: true, lastUsedAt: true, createdAt: true }
  });
  sendSuccess(res, 'API Keys fetched', keys);
});

import { generateApiKey } from '../../utils/generators';
import crypto from 'crypto';

router.post('/me/api-keys/regenerate', requireHospitalAuth, async (req: Request, res: Response) => {
  const { isSandbox } = req.body;
  const hospitalId = req.hospital!.sub;
  
  // Deactivate old keys
  await prisma.apiKey.updateMany({
    where: { hospitalId, isSandbox, isActive: true },
    data: { isActive: false }
  });

  // Generate new key
  const rawKey = generateApiKey(isSandbox);
  const hashKey = crypto.createHash('sha256').update(rawKey).digest('hex');

  await prisma.apiKey.create({
    data: {
      hospitalId,
      isSandbox,
      key: hashKey,
      name: isSandbox ? 'Sandbox Key' : 'Live Key'
    }
  });

  sendSuccess(res, 'API Key regenerated. Save this key, it will not be shown again.', { apiKey: rawKey });
});

export default router;
