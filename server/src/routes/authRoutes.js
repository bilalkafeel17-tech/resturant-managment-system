import express from 'express';
import { authController } from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter, loginLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

router.post('/register-restaurant', authLimiter, authController.registerRestaurant);
router.post('/login', loginLimiter, authController.login);
router.post('/admin/login', loginLimiter, authController.adminLogin);
router.post('/logout', authenticate, authController.logout);
router.post('/forgot-password', loginLimiter, authController.forgotPassword);
router.post('/reset-password', loginLimiter, authController.resetPassword);
router.get('/me', authenticate, authController.getMe);
router.put('/profile', authenticate, authController.updateProfile);

export default router;
