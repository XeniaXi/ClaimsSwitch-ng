import { Router } from 'express';
import * as ctrl from './auth.controller';
import { requireHmoAuth } from '../../middleware/auth.middleware';

const router = Router();

// HMO Tenant Registration & Auth
router.post('/hmo/register', ctrl.registerHmo);
router.post('/hmo/login', ctrl.loginHmo);
router.post('/hmo/refresh', ctrl.refreshHmoToken);
router.post('/hmo/logout', requireHmoAuth, ctrl.logoutHmo);
router.get('/hmo/me', requireHmoAuth, ctrl.getHmoMe);

// Hospital Registration & Auth
router.post('/hospital/register', ctrl.registerHospital);
router.post('/hospital/login', ctrl.loginHospital);
router.get('/hospital/me', ctrl.getHospitalMe);

export default router;
