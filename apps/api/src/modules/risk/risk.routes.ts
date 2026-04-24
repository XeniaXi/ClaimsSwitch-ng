import { Router } from 'express';
import * as ctrl from './risk.controller';
import { requireHmoAuth } from '../../middleware/auth.middleware';

const router = Router();

router.get('/:claimId/score', requireHmoAuth, ctrl.getRiskScore);
router.post('/:claimId/rescore', requireHmoAuth, ctrl.rescoreClaim);
router.get('/flags', requireHmoAuth, ctrl.listFlags);
router.patch('/flags/:flagId/resolve', requireHmoAuth, ctrl.resolveFlag);

export default router;
