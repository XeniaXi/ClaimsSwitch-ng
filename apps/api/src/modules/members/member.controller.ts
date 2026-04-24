import { Request, Response } from 'express';
import * as svc from './member.service';
import { sendSuccess, sendCreated, sendError } from '../../utils/response';

const handleErr = (err: unknown, res: Response) => {
  const e = err as { status?: number; message?: string };
  return sendError(res, e.message || 'Error', e.status || 500);
};

export const listMembers = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await svc.listMembers(req.user!.tenantId, {
      search: req.query.search as string,
      status: req.query.status as string,
      schemeId: req.query.schemeId as string,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
    });
    sendSuccess(res, 'Members fetched', result.members, 200, result.pagination);
  } catch (err) { handleErr(err, res); }
};

export const getMember = async (req: Request, res: Response): Promise<void> => {
  try {
    const member = await svc.getMember(req.params.id, req.user!.tenantId);
    sendSuccess(res, 'Member fetched', member);
  } catch (err) { handleErr(err, res); }
};

export const createMember = async (req: Request, res: Response): Promise<void> => {
  try {
    const member = await svc.createMember(req.body, req.user!.tenantId);
    sendCreated(res, 'Member enrolled successfully', member);
  } catch (err) { handleErr(err, res); }
};

export const updateMember = async (req: Request, res: Response): Promise<void> => {
  try {
    const member = await svc.updateMember(req.params.id, req.user!.tenantId, req.body);
    sendSuccess(res, 'Member updated', member);
  } catch (err) { handleErr(err, res); }
};

export const deactivateMember = async (req: Request, res: Response): Promise<void> => {
  try {
    await svc.deactivateMember(req.params.id, req.user!.tenantId);
    sendSuccess(res, 'Member deactivated');
  } catch (err) { handleErr(err, res); }
};

export const enrolMember = async (req: Request, res: Response): Promise<void> => {
  try {
    const { tenantId, hospitalId } = req.apiKeyRecord!;
    if (!tenantId) { sendError(res, 'API key must belong to an HMO tenant', 403); return; }
    const member = await svc.enrolMember(req.body, tenantId, hospitalId || '');
    sendCreated(res, 'Member enrolled', member);
  } catch (err) { handleErr(err, res); }
};

export const lookupByMemberNo = async (req: Request, res: Response): Promise<void> => {
  try {
    const member = await svc.lookupByMemberNo(req.params.memberNo);
    sendSuccess(res, 'Member found', member);
  } catch (err) { handleErr(err, res); }
};
