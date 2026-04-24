import { Request, Response } from 'express';
import * as svc from './eligibility.service';
import { sendSuccess, sendError } from '../../utils/response';

const handleErr = (err: unknown, res: Response) => {
  const e = err as { status?: number; message?: string };
  sendError(res, e.message || 'Error', e.status || 500);
};

export const checkEligibility = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await svc.checkEligibility(req.body);
    // Always return 200 — eligible/ineligible is in the response body
    sendSuccess(res, result.message, result);
  } catch (err) { handleErr(err, res); }
};

export const verifyEligibility = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await svc.checkEligibility(req.body);
    sendSuccess(res, result.message, result);
  } catch (err) { handleErr(err, res); }
};
