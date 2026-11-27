import express from 'express';
import { adminController } from '../controllers/adminController.js';
import { authenticate, authorize, requireAdminPortal } from '../middleware/auth.js';
import { ROLES } from '../config/constants.js';

const router = express.Router();

// All Admin Portal routes require authentication, non-staff portal role, and admin/superadmin authorization
router.use(authenticate, requireAdminPortal, authorize(ROLES.ADMIN, ROLES.SUPERADMIN));

router.get('/overview', adminController.getOverview);
router.get('/restaurants', adminController.getRestaurants);
router.post('/restaurants', authorize(ROLES.SUPERADMIN), adminController.createRestaurant);
router.patch('/restaurants/:id/status', authorize(ROLES.SUPERADMIN), adminController.toggleRestaurantStatus);

router.get('/branches', adminController.getBranches);
router.get('/users', adminController.getUsers);
router.post('/users', adminController.createUser);
router.put('/users/:id', adminController.updateUser);

router.get('/sessions', adminController.getSessions);
router.delete('/sessions/:sessionId', adminController.revokeSession);

router.get('/audit-logs', adminController.getAuditLogs);
router.get('/permissions', adminController.getPermissionsMatrix);

export default router;
