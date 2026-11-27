import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Session } from '../models/Session.js';
import { Branch } from '../models/Branch.js';
import { ROLES, STAFF_ROLES } from '../config/constants.js';

/**
 * Authentication Middleware
 * Validates JWT from HTTP-only cookie (preferred) or Bearer header,
 * verifies active non-revoked server-side Session, and enforces tenant/branch isolation.
 */
export const authenticate = async (req, res, next) => {
  try {
    let token = null;
    const authHeader = req.headers.authorization;

    if (req.cookies && req.cookies.servora_token) {
      token = req.cookies.servora_token;
    } else if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. Please log in to continue.',
      });
    }

    const secret = process.env.JWT_SECRET || 'servora_development_jwt_super_secret_key_2026';
    const decoded = jwt.verify(token, secret);

    if (!decoded.jti) {
      return res.status(401).json({
        success: false,
        message: 'Invalid session token format. Please log in again.',
      });
    }

    // Verify active server-side session (ensures logout & revocation take immediate effect)
    const session = await Session.findOne({
      sessionId: decoded.jti,
      userId: decoded.id,
      isRevoked: false,
      expiresAt: { $gt: new Date() },
    });

    if (!session) {
      return res.status(401).json({
        success: false,
        message: 'Your session has been invalidated or expired. Please log in again.',
      });
    }

    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'The account associated with this session no longer exists.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Your account has been deactivated. Please contact your administrator.',
      });
    }

    // Invalidate tokens issued prior to a password change
    if (user.passwordChangedAt && decoded.iat) {
      const changedTimestamp = Math.floor(user.passwordChangedAt.getTime() / 1000);
      if (decoded.iat < changedTimestamp) {
        return res.status(401).json({
          success: false,
          message: 'Password was recently changed. Please log in again.',
        });
      }
    }

    req.user = user;
    req.session = session;

    // Set effective tenant context
    if (user.role === ROLES.SUPERADMIN) {
      const headerRestaurantId = req.headers['x-restaurant-id'] || req.query.restaurantId;
      req.restaurantId = headerRestaurantId || user.restaurantId || null;
    } else {
      // Strict tenant isolation: always bind to user's assigned restaurant
      req.restaurantId = user.restaurantId;
    }

    // Branch context with cross-tenant / cross-branch validation
    const requestedBranchId = req.headers['x-branch-id'] || req.query.branchId;
    if (requestedBranchId) {
      if (!mongoose.Types.ObjectId.isValid(requestedBranchId)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid branch identifier.',
        });
      }

      // Cashier and kitchen staff are locked to their assigned branch
      if (
        (user.role === ROLES.CASHIER || user.role === ROLES.KITCHEN) &&
        user.branchId &&
        user.branchId.toString() !== requestedBranchId.toString()
      ) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: You are not authorized to access another branch.',
        });
      }

      // Verify requested branch belongs to the active restaurant tenant
      if (req.restaurantId) {
        const branchExists = await Branch.exists({
          _id: requestedBranchId,
          restaurantId: req.restaurantId,
        });
        if (!branchExists) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Branch does not belong to your restaurant.',
          });
        }
      }

      req.branchId = requestedBranchId;
    } else {
      req.branchId = user.branchId || null;
    }

    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ success: false, message: 'Invalid session token. Please log in again.' });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Your session has expired. Please log in again.' });
    }
    next(error);
  }
};

/**
 * Role-Based Authorization Middleware
 * @param  {...string} roles Allowed roles for this endpoint
 */
export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    if (req.user.role === ROLES.SUPERADMIN) {
      return next();
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: Access restricted to [${roles.join(', ')}] roles.`,
      });
    }

    next();
  };
};

/**
 * Strict Staff-Only or Portal Guard helper
 */
export const requireAdminPortal = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Authentication required.' });
  }
  if (STAFF_ROLES.includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Admin Portal access is restricted to authorized administrators.',
    });
  }
  next();
};

/**
 * Tenant Isolation Enforcement Middleware
 */
export const requireTenant = (req, res, next) => {
  if (!req.restaurantId && req.user?.role !== ROLES.SUPERADMIN) {
    return res.status(400).json({
      success: false,
      message: 'Active restaurant tenant context is required.',
    });
  }
  next();
};
