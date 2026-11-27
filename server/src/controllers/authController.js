import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { Session } from '../models/Session.js';
import { Restaurant } from '../models/Restaurant.js';
import { Branch } from '../models/Branch.js';
import { Category } from '../models/Category.js';
import { AuditLog } from '../models/AuditLog.js';
import { ROLES, ADMIN_ROLES, STAFF_ROLES, RESTAURANT_TYPES } from '../config/constants.js';
import { isValidEmail, validatePasswordStrength } from '../utils/sanitize.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const getCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  maxAge: SESSION_DURATION_MS,
  path: '/',
});

const createSessionAndToken = async (user, portal, req) => {
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  await Session.create({
    sessionId,
    userId: user._id,
    restaurantId: user.restaurantId || null,
    role: user.role,
    portal,
    ipAddress: req.ip || req.connection?.remoteAddress || '',
    userAgent: req.headers['user-agent'] || '',
    expiresAt,
  });

  const secret = process.env.JWT_SECRET || 'servora_development_jwt_super_secret_key_2026';
  const expiresIn = process.env.JWT_EXPIRES_IN || '7d';

  const token = jwt.sign(
    {
      id: user._id,
      jti: sessionId,
      role: user.role,
      portal,
      restaurantId: user.restaurantId || null,
    },
    secret,
    { expiresIn }
  );

  return { token, sessionId };
};

const handlePortalLogin = async (req, res, next, portal) => {
  try {
    const { email, password } = req.body;

    if (!email || !password || !isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address and password.',
      });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() }).select(
      '+password +failedLoginAttempts +lockUntil'
    );

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Your account is deactivated. Please contact your administrator.',
      });
    }

    // Brute-force lockout check
    if (user.isLocked()) {
      const minutesLeft = Math.ceil((user.lockUntil.getTime() - Date.now()) / 60000);
      return res.status(423).json({
        success: false,
        message: `Account temporarily locked due to multiple failed login attempts. Try again in ${minutesLeft} minute(s).`,
      });
    }

    // Strict portal separation BEFORE revealing password validity or issuing session
    if (portal === 'staff' && ADMIN_ROLES.includes(user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Administrators must sign in through the dedicated Admin Portal.',
      });
    }

    if (portal === 'admin' && STAFF_ROLES.includes(user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. This portal is restricted to authorized administrators.',
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
      if (user.failedLoginAttempts >= MAX_FAILED_ATTEMPTS) {
        user.lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
        await AuditLog.create({
          restaurantId: user.restaurantId || null,
          userId: user._id,
          userName: user.name,
          action: 'ACCOUNT_LOCKED_BRUTE_FORCE',
          resource: 'User',
          resourceId: user._id.toString(),
          details: { portal, attempts: user.failedLoginAttempts },
          ipAddress: req.ip || '',
          userAgent: req.headers['user-agent'] || '',
        });
      }
      await user.save();

      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    // Check restaurant active status for non-superadmin users
    let restaurant = null;
    let branches = [];
    if (user.restaurantId) {
      restaurant = await Restaurant.findById(user.restaurantId);
      if (restaurant && !restaurant.isActive) {
        return res.status(403).json({
          success: false,
          message: 'This restaurant workspace is currently suspended. Contact platform support.',
        });
      }
      branches = await Branch.find({ restaurantId: user.restaurantId, isActive: true });
    }

    // Reset failed attempts & record login
    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    user.lastLogin = new Date();
    await user.save();

    const { token } = await createSessionAndToken(user, portal, req);

    await AuditLog.create({
      restaurantId: user.restaurantId || null,
      userId: user._id,
      userName: user.name,
      action: portal === 'admin' ? 'ADMIN_LOGIN' : 'STAFF_LOGIN',
      resource: 'Session',
      resourceId: user._id.toString(),
      details: { role: user.role, portal },
      ipAddress: req.ip || '',
      userAgent: req.headers['user-agent'] || '',
    });

    res.cookie('servora_token', token, getCookieOptions());

    res.status(200).json({
      success: true,
      message: 'Logged in successfully.',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        restaurantId: user.restaurantId,
        branchId: user.branchId,
      },
      restaurant,
      branches,
    });
  } catch (error) {
    next(error);
  }
};

export const authController = {
  /**
   * Onboard a new Restaurant, main branch, and Owner Admin account
   */
  async registerRestaurant(req, res, next) {
    try {
      const {
        restaurantName,
        restaurantType = RESTAURANT_TYPES.CASUAL_DINING,
        currency = 'PKR',
        taxRate = 16,
        branchName = 'Main Branch',
        branchAddress = 'Main Boulevard',
        branchCity = 'Lahore',
        branchPhone = '0300-1234567',
        adminName,
        adminEmail,
        adminPassword,
        adminPhone = '',
      } = req.body;

      if (!restaurantName || !adminName || !adminEmail || !adminPassword) {
        return res.status(400).json({
          success: false,
          message: 'Please provide restaurant name, admin name, email, and password.',
        });
      }

      if (!isValidEmail(adminEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address.',
        });
      }

      const passwordError = validatePasswordStrength(adminPassword);
      if (passwordError) {
        return res.status(400).json({
          success: false,
          message: passwordError,
        });
      }

      const existingUser = await User.findOne({ email: adminEmail.toLowerCase().trim() });
      if (existingUser) {
        return res.status(409).json({
          success: false,
          message: 'An account with this email address already exists.',
        });
      }

      const slug =
        restaurantName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)+/g, '') +
        '-' +
        Math.floor(1000 + Math.random() * 9000);

      const restaurant = await Restaurant.create({
        name: restaurantName,
        slug,
        type: restaurantType,
        currency,
        taxRate: Number(taxRate) || 16,
        contact: {
          email: adminEmail.toLowerCase().trim(),
          phone: branchPhone,
          address: `${branchAddress}, ${branchCity}`,
        },
      });

      const branch = await Branch.create({
        restaurantId: restaurant._id,
        name: branchName,
        code: 'MAIN',
        address: branchAddress,
        city: branchCity,
        phone: branchPhone,
        isMain: true,
      });

      const defaultCategories = [
        { name: 'Main Courses', slug: 'main-courses', sortOrder: 1, iconName: 'Utensils' },
        { name: 'Appetizers & Starters', slug: 'starters', sortOrder: 2, iconName: 'Soup' },
        { name: 'Beverages & Chai', slug: 'beverages', sortOrder: 3, iconName: 'Coffee' },
        { name: 'Desserts', slug: 'desserts', sortOrder: 4, iconName: 'Cake' },
      ];

      for (const cat of defaultCategories) {
        await Category.create({
          restaurantId: restaurant._id,
          name: cat.name,
          slug: cat.slug,
          sortOrder: cat.sortOrder,
          iconName: cat.iconName,
        });
      }

      const adminUser = await User.create({
        name: adminName,
        email: adminEmail.toLowerCase().trim(),
        password: adminPassword,
        role: ROLES.ADMIN,
        restaurantId: restaurant._id,
        branchId: branch._id,
        phone: adminPhone,
      });

      const { token } = await createSessionAndToken(adminUser, 'admin', req);

      await AuditLog.create({
        restaurantId: restaurant._id,
        userId: adminUser._id,
        userName: adminUser.name,
        action: 'RESTAURANT_ONBOARDED',
        resource: 'Restaurant',
        resourceId: restaurant._id.toString(),
        details: { restaurantName, email: adminEmail },
        ipAddress: req.ip || '',
        userAgent: req.headers['user-agent'] || '',
      });

      res.cookie('servora_token', token, getCookieOptions());

      res.status(201).json({
        success: true,
        message: 'Restaurant registered successfully!',
        token,
        user: {
          id: adminUser._id,
          name: adminUser.name,
          email: adminUser.email,
          role: adminUser.role,
          restaurantId: adminUser.restaurantId,
          branchId: adminUser.branchId,
        },
        restaurant,
        branch,
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Staff Login (Rejects Admin & Superadmin accounts)
   */
  async login(req, res, next) {
    return handlePortalLogin(req, res, next, 'staff');
  },

  /**
   * Admin Login (Rejects non-admin staff accounts)
   */
  async adminLogin(req, res, next) {
    return handlePortalLogin(req, res, next, 'admin');
  },

  /**
   * Logout & Invalidate Server-Side Session + Clear HTTP-only Cookie
   */
  async logout(req, res, next) {
    try {
      if (req.session) {
        req.session.isRevoked = true;
        req.session.revokedAt = new Date();
        await req.session.save();

        await AuditLog.create({
          restaurantId: req.user?.restaurantId || null,
          userId: req.user?._id,
          userName: req.user?.name || 'User',
          action: 'USER_LOGOUT',
          resource: 'Session',
          resourceId: req.session.sessionId,
          ipAddress: req.ip || '',
          userAgent: req.headers['user-agent'] || '',
        });
      }

      res.clearCookie('servora_token', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
      });

      res.status(200).json({
        success: true,
        message: 'Signed out successfully.',
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Get Current Authenticated User & Context
   */
  async getMe(req, res, next) {
    try {
      const user = await User.findById(req.user._id);
      let restaurant = null;
      let branches = [];

      if (user.restaurantId) {
        restaurant = await Restaurant.findById(user.restaurantId);
        branches = await Branch.find({ restaurantId: user.restaurantId, isActive: true });
      }

      res.status(200).json({
        success: true,
        user: {
          id: user._id,
          _id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
          restaurantId: user.restaurantId,
          branchId: user.branchId,
          phone: user.phone,
          isActive: user.isActive,
          lastLogin: user.lastLogin,
        },
        restaurant,
        branches,
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Update Profile
   */
  async updateProfile(req, res, next) {
    try {
      const { name, phone, password } = req.body;
      const user = await User.findById(req.user._id).select('+password');

      if (name) user.name = name;
      if (phone !== undefined) user.phone = phone;
      if (password) {
        const passwordError = validatePasswordStrength(password);
        if (passwordError) {
          return res.status(400).json({ success: false, message: passwordError });
        }
        user.password = password;
      }

      await user.save();

      res.status(200).json({
        success: true,
        message: 'Profile updated successfully!',
        user: user.toJSON(),
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Request Password Reset Token (never leaks email existence)
   */
  async forgotPassword(req, res, next) {
    try {
      const { email } = req.body;
      if (!email || !isValidEmail(email)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address.',
        });
      }

      const user = await User.findOne({ email: email.toLowerCase().trim() });
      if (user && user.isActive) {
        const rawToken = crypto.randomBytes(32).toString('hex');
        const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');

        user.passwordResetToken = hashedToken;
        user.passwordResetExpires = new Date(Date.now() + 30 * 60 * 1000); // 30 mins
        await user.save();

        await AuditLog.create({
          restaurantId: user.restaurantId || null,
          userId: user._id,
          userName: user.name,
          action: 'PASSWORD_RESET_REQUESTED',
          resource: 'User',
          resourceId: user._id.toString(),
          ipAddress: req.ip || '',
          userAgent: req.headers['user-agent'] || '',
        });

        if (process.env.NODE_ENV === 'development') {
          console.log(`[Servora Auth] Password reset token for ${user.email}: ${rawToken}`);
        }
      }

      res.status(200).json({
        success: true,
        message: 'If an account matches that email, password reset instructions have been issued.',
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Complete Password Reset using Token
   */
  async resetPassword(req, res, next) {
    try {
      const { token, password } = req.body;
      if (!token || !password) {
        return res.status(400).json({
          success: false,
          message: 'Reset token and new password are required.',
        });
      }

      const passwordError = validatePasswordStrength(password);
      if (passwordError) {
        return res.status(400).json({ success: false, message: passwordError });
      }

      const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
      const user = await User.findOne({
        passwordResetToken: hashedToken,
        passwordResetExpires: { $gt: new Date() },
      }).select('+password +passwordResetToken +passwordResetExpires');

      if (!user) {
        return res.status(400).json({
          success: false,
          message: 'Password reset token is invalid or has expired.',
        });
      }

      user.password = password;
      user.passwordResetToken = undefined;
      user.passwordResetExpires = undefined;
      user.failedLoginAttempts = 0;
      user.lockUntil = null;
      await user.save();

      // Revoke all active sessions for this user
      await Session.updateMany(
        { userId: user._id, isRevoked: false },
        { isRevoked: true, revokedAt: new Date() }
      );

      await AuditLog.create({
        restaurantId: user.restaurantId || null,
        userId: user._id,
        userName: user.name,
        action: 'PASSWORD_RESET_COMPLETED',
        resource: 'User',
        resourceId: user._id.toString(),
        ipAddress: req.ip || '',
        userAgent: req.headers['user-agent'] || '',
      });

      res.status(200).json({
        success: true,
        message: 'Password has been reset successfully. Please sign in with your new password.',
      });
    } catch (error) {
      next(error);
    }
  },
};
