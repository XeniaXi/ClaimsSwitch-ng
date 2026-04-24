import { Request, Response } from 'express';
import { applyRiskScore, scoreClaimRisk } from './risk.engine';
import prisma from '../../config/database';
import { sendSuccess, sendError } from '../../utils/response';

const handleErr = (err: unknown, res: Response) => {
  const e = err as { status?: number; message?: string };
  sendError(res, e.message || 'Error', e.status || 500);
};

export const getRiskScore = async (req: Request, res: Response): Promise<void> => {
  try {
    const score = await prisma.riskScore.findUnique({
      where: { claimId: req.params.claimId },
      include: { claim: { select: { claimNo: true, status: true } } },
    });
    if (!score) { sendError(res, 'Risk score not yet computed for this claim', 404); return; }
    sendSuccess(res, 'Risk score retrieved', score);
  } catch (err) { handleErr(err, res); }
};

export const rescoreClaim = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await applyRiskScore(req.params.claimId);
    sendSuccess(res, 'Claim rescored successfully', result);
  } catch (err) { handleErr(err, res); }
};

export const listFlags = async (req: Request, res: Response): Promise<void> => {
  try {
    const flags = await prisma.claimFlag.findMany({
      where: {
        claim: { tenantId: req.user!.tenantId, isSandbox: req.query.isSandbox === 'true' },
        ...(req.query.unresolved === 'true' ? { isResolved: false } : {}),
        ...(req.query.severity ? { severity: req.query.severity as string } : {}),
      },
      include: { claim: { select: { claimNo: true, status: true, hospital: { select: { name: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    sendSuccess(res, 'Flags retrieved', flags);
  } catch (err) { handleErr(err, res); }
};

export const resolveFlag = async (req: Request, res: Response): Promise<void> => {
  try {
    const flag = await prisma.claimFlag.update({
      where: { id: req.params.flagId },
      data: { isResolved: true, resolvedAt: new Date(), resolvedBy: req.user!.sub },
    });
    sendSuccess(res, 'Flag resolved', flag);
  } catch (err) { handleErr(err, res); }
};
