import { Router } from 'express';
import * as ctrl from './member.controller';
import { requireHmoAuth, requireApiKey, requireHospitalAuth } from '../../middleware/auth.middleware';

const router = Router();

// HMO — manage their members
router.get('/', requireHmoAuth, ctrl.listMembers);
router.post('/', requireHmoAuth, ctrl.createMember);
router.get('/:id', requireHmoAuth, ctrl.getMember);
router.patch('/:id', requireHmoAuth, ctrl.updateMember);
router.delete('/:id', requireHmoAuth, ctrl.deactivateMember);

// Hospital / API — register a member at a hospital (enrolment)
router.post('/enrol', requireApiKey, ctrl.enrolMember);

// Hospital Portal — look up members
router.get('/lookup/:memberNo', requireHospitalAuth, ctrl.lookupByMemberNo);

export default router;
