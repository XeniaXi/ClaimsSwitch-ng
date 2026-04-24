import { Router } from 'express';
import { requireHmoAuth, requireHospitalAuth } from '../../middleware/auth.middleware';
import { Request, Response } from 'express';
import * as svc from './settlement.service';
import { sendSuccess, sendError } from '../../utils/response';

const router = Router();

const handleErr = (err: unknown, res: Response) => {
  const e = err as { status?: number; message?: string };
  sendError(res, e.message || 'Error', e.status || 500);
};

router.get('/', requireHmoAuth, async (req: Request, res: Response) => {
  try {
    const result = await svc.listSettlements(req.user!.tenantId, {
      status: req.query.status as string,
      hospitalId: req.query.hospitalId as string,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
      isSandbox: req.query.isSandbox === 'true',
    });
    sendSuccess(res, 'Settlements fetched', result.settlements, 200, { ...result.pagination, totalPaid: result.totalPaid });
  } catch (err) { handleErr(err, res); }
});

router.get('/hospital', requireHospitalAuth, async (req: Request, res: Response) => {
  try {
    const result = await svc.listHospitalSettlements(req.hospital!.sub, {
      status: req.query.status as string,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
    });
    sendSuccess(res, 'Settlements fetched', result.settlements, 200, { ...result.pagination, totalReceived: result.totalReceived });
  } catch (err) { handleErr(err, res); }
});

export default router;
