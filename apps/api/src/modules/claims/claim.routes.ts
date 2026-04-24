import { Router } from 'express';
import * as ctrl from './claim.controller';
import { requireHmoAuth, requireHospitalAuth, requireApiKey } from '../../middleware/auth.middleware';

import rateLimit from 'express-rate-limit';

const router = Router();

const submitLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 50,
  message: { success: false, message: 'Too many claims submitted. Please wait a minute.' },
});

// ── Hospital / API — submit claims ─────────────────────────────────────────
router.post('/', requireApiKey, submitLimiter, ctrl.submitClaim);
router.get('/hospital', requireHospitalAuth, ctrl.listHospitalClaims);
router.get('/status/:claimNo', requireApiKey, ctrl.getClaimStatus);

// ── HMO — review & manage claims ──────────────────────────────────────────
router.get('/', requireHmoAuth, ctrl.listHmoClaims);
router.get('/:id', requireHmoAuth, ctrl.getClaimDetail);
router.post('/:id/approve', requireHmoAuth, ctrl.approveClaim);
router.post('/:id/reject', requireHmoAuth, ctrl.rejectClaim);
router.post('/:id/review', requireHmoAuth, ctrl.markUnderReview);
router.post('/:id/cancel', requireHospitalAuth, ctrl.cancelClaim);

export default router;
