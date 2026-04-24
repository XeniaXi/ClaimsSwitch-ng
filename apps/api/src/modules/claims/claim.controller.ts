import { Request, Response } from 'express';
import * as svc from './claim.service';
import { sendSuccess, sendCreated, sendError } from '../../utils/response';

const handleErr = (err: unknown, res: Response) => {
  const e = err as { status?: number; message?: string };
  sendError(res, e.message || 'Error', e.status || 500);
};

// Hospital / API
export const submitClaim = async (req: Request, res: Response): Promise<void> => {
  try {
    const hospitalId = req.apiKeyRecord?.hospitalId;
    if (!hospitalId) { sendError(res, 'API key must belong to a hospital', 403); return; }
    const result = await svc.submitClaim(req.body, hospitalId, req.apiKeyRecord?.isSandbox);
    sendCreated(res, 'Claim submitted successfully', result);
  } catch (err) { handleErr(err, res); }
};

export const getClaimStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const hospitalId = req.apiKeyRecord?.hospitalId;
    if (!hospitalId) { sendError(res, 'API key must belong to a hospital', 403); return; }
    const result = await svc.getClaimStatusByNo(req.params.claimNo, hospitalId);
    sendSuccess(res, 'Claim status retrieved', result);
  } catch (err) { handleErr(err, res); }
};

export const listHospitalClaims = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await svc.listHospitalClaims(req.hospital!.sub, {
      status: req.query.status as string,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
    });
    sendSuccess(res, 'Claims fetched', result.claims, 200, result.pagination);
  } catch (err) { handleErr(err, res); }
};

// HMO
export const listHmoClaims = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await svc.listHmoClaims(req.user!.tenantId, {
      status: req.query.status as string,
      hospitalId: req.query.hospitalId as string,
      from: req.query.from as string,
      to: req.query.to as string,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
      search: req.query.search as string,
      isSandbox: req.query.isSandbox === 'true',
    });
    sendSuccess(res, 'Claims fetched', result.claims, 200, { ...result.pagination, stats: result.stats });
  } catch (err) { handleErr(err, res); }
};

export const getClaimDetail = async (req: Request, res: Response): Promise<void> => {
  try {
    const claim = await svc.getClaimDetail(req.params.id, req.user!.tenantId);
    sendSuccess(res, 'Claim detail retrieved', claim);
  } catch (err) { handleErr(err, res); }
};

export const approveClaim = async (req: Request, res: Response): Promise<void> => {
  try {
    const claim = await svc.approveClaim(req.params.id, req.user!.tenantId, req.user!.sub, req.body);
    sendSuccess(res, 'Claim approved successfully', claim);
  } catch (err) { handleErr(err, res); }
};

export const rejectClaim = async (req: Request, res: Response): Promise<void> => {
  try {
    const claim = await svc.rejectClaim(req.params.id, req.user!.tenantId, req.user!.sub, req.body);
    sendSuccess(res, 'Claim rejected', claim);
  } catch (err) { handleErr(err, res); }
};

export const markUnderReview = async (req: Request, res: Response): Promise<void> => {
  try {
    const claim = await svc.markUnderReview(req.params.id, req.user!.tenantId, req.user!.sub);
    sendSuccess(res, 'Claim marked for review', claim);
  } catch (err) { handleErr(err, res); }
};

export const cancelClaim = async (req: Request, res: Response): Promise<void> => {
  try {
    const claim = await svc.cancelClaim(req.params.id, req.hospital!.sub);
    sendSuccess(res, 'Claim cancelled', claim);
  } catch (err) { handleErr(err, res); }
};
