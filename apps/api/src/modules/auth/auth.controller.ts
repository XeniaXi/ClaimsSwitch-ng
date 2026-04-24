import { Request, Response, NextFunction } from 'express';
import * as authService from './auth.service';
import { sendSuccess, sendCreated, sendError } from '../../utils/response';
import { requireHospitalAuth } from '../../middleware/auth.middleware';

const handleServiceError = (err: unknown, res: Response) => {
  const e = err as { status?: number; message?: string };
  return sendError(res, e.message || 'An error occurred', e.status || 500);
};

// ── HMO Controllers ────────────────────────────────────────────────────────

export const registerHmo = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await authService.registerHmo(req.body);
    sendCreated(res, 'HMO registered successfully. Welcome to ClaimsSwitch!', result);
  } catch (err) { handleServiceError(err, res); }
};

export const loginHmo = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await authService.loginHmo(req.body);
    sendSuccess(res, 'Login successful', result);
  } catch (err) { handleServiceError(err, res); }
};

export const refreshHmoToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) { sendError(res, 'Refresh token required', 400); return; }
    const result = await authService.refreshHmoToken({ refreshToken });
    sendSuccess(res, 'Token refreshed', result);
  } catch (err) { handleServiceError(err, res); }
};

export const logoutHmo = async (req: Request, res: Response): Promise<void> => {
  try {
    await authService.logoutHmo(req.user!.sub);
    sendSuccess(res, 'Logged out successfully');
  } catch (err) { handleServiceError(err, res); }
};

export const getHmoMe = async (req: Request, res: Response): Promise<void> => {
  try {
    const profile = await authService.getHmoProfile(req.user!.sub, req.user!.tenantId);
    sendSuccess(res, 'Profile fetched', profile);
  } catch (err) { handleServiceError(err, res); }
};

// ── Hospital Controllers ───────────────────────────────────────────────────

export const registerHospital = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await authService.registerHospital(req.body);
    sendCreated(res, 'Hospital registered. Save your API keys — they are shown once.', result);
  } catch (err) { handleServiceError(err, res); }
};

export const loginHospital = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await authService.loginHospital(req.body);
    sendSuccess(res, 'Hospital login successful', result);
  } catch (err) { handleServiceError(err, res); }
};

export const getHospitalMe = [
  requireHospitalAuth,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const profile = await authService.getHospitalProfile(req.hospital!.sub);
      sendSuccess(res, 'Hospital profile', profile);
    } catch (err) { handleServiceError(err, res); }
  },
];
