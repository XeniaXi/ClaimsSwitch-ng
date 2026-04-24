import { Router } from 'express';
import * as ctrl from './eligibility.controller';
import { requireApiKey, requireHospitalAuth } from '../../middleware/auth.middleware';

const router = Router();

// API-key based (MediSeen integration point)
router.post('/check', requireApiKey, ctrl.checkEligibility);

// Hospital Portal UI
router.post('/verify', requireHospitalAuth, ctrl.verifyEligibility);

export default router;
