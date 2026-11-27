import { Restaurant } from '../models/Restaurant.js';
import { Branch } from '../models/Branch.js';
import { User } from '../models/User.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { Session } from '../models/Session.js';
import { AuditLog } from '../models/AuditLog.js';
import { Category } from '../models/Category.js';
import { ROLES, ROLE_PERMISSIONS, PAYMENT_STATUS, RESTAURANT_TYPES } from '../config/constants.js';
import { isValidEmail, validatePasswordStrength } from '../utils/sanitize.js';

const getTenantFilter = (req) => {
  if (req.user.role === ROLES.SUPERADMIN && !req.restaurantId) {
    return {};
  }
  return { restaurantId: req.restaurantId };
};

export const adminController = {
  /**
   * System-wide or Tenant-wide Admin Overview & Real-Time Analytics
   */
  async getOverview(req, res, next) {
    try {
      const isSuperadmin = req.user.role === ROLES.SUPERADMIN;
      const tenantFilter = getTenantFilter(req);

      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);

      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      const [
        restaurantCount,
        branchCount,
        userCount,
        activeSessionCount,
        orders30d,
        ordersToday,
        paymentBreakdown,
        branchBreakdown,
        recentLogs,
      ] = await Promise.all([
        isSuperadmin ? Restaurant.countDocuments({}) : Restaurant.countDocuments({ _id: req.restaurantId }),
        Branch.countDocuments({ ...tenantFilter, isActive: true }),
        User.countDocuments({ ...tenantFilter }),
        Session.countDocuments({ ...tenantFilter, isRevoked: false, expiresAt: { $gt: new Date() } }),
        Order.aggregate([
          { $match: { ...tenantFilter, createdAt: { $gte: thirtyDaysAgo }, status: { $ne: 'cancelled' } } },
          {
            $group: {
              _id: null,
              totalRevenue: { $sum: '$grandTotal' },
              totalOrders: { $sum: 1 },
              avgOrderValue: { $avg: '$grandTotal' },
            },
          },
        ]),
        Order.aggregate([
          { $match: { ...tenantFilter, createdAt: { $gte: startOfToday }, status: { $ne: 'cancelled' } } },
          {
            $group: {
              _id: null,
              revenueToday: { $sum: '$grandTotal' },
              ordersToday: { $sum: 1 },
            },
          },
        ]),
        Payment.aggregate([
          { $match: { ...tenantFilter, status: PAYMENT_STATUS.PAID, createdAt: { $gte: thirtyDaysAgo } } },
          {
            $group: {
              _id: '$method',
              totalAmount: { $sum: '$amount' },
              count: { $sum: 1 },
            },
          },
          { $sort: { totalAmount: -1 } },
        ]),
        Order.aggregate([
          { $match: { ...tenantFilter, createdAt: { $gte: thirtyDaysAgo }, status: { $ne: 'cancelled' } } },
          {
            $group: {
              _id: '$branchId',
              revenue: { $sum: '$grandTotal' },
              orders: { $sum: 1 },
            },
          },
          {
            $lookup: {
              from: 'branches',
              localField: '_id',
              foreignField: '_id',
              as: 'branch',
            },
          },
          { $unwind: { path: '$branch', preserveNullAndEmptyArrays: true } },
          {
            $project: {
              branchId: '$_id',
              branchName: { $ifNull: ['$branch.name', 'Unassigned'] },
              branchCode: { $ifNull: ['$branch.code', 'N/A'] },
              revenue: 1,
              orders: 1,
            },
          },
          { $sort: { revenue: -1 } },
        ]),
        AuditLog.find(tenantFilter)
          .populate('userId', 'name email role')
          .sort({ createdAt: -1 })
          .limit(8),
      ]);

      const stats30d = orders30d[0] || { totalRevenue: 0, totalOrders: 0, avgOrderValue: 0 };
      const statsToday = ordersToday[0] || { revenueToday: 0, ordersToday: 0 };

      res.status(200).json({
        success: true,
        metrics: {
          restaurants: restaurantCount,
          branches: branchCount,
          users: userCount,
          activeSessions: activeSessionCount,
          revenue30d: Math.round(stats30d.totalRevenue || 0),
          orders30d: stats30d.totalOrders || 0,
          avgOrderValue: Math.round(stats30d.avgOrderValue || 0),
          revenueToday: Math.round(statsToday.revenueToday || 0),
          ordersToday: statsToday.ordersToday || 0,
        },
        paymentBreakdown,
        branchBreakdown,
        recentLogs,
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * List Restaurants (Superadmin: all, Admin: own restaurant)
   */
  async getRestaurants(req, res, next) {
    try {
      const filter = req.user.role === ROLES.SUPERADMIN ? {} : { _id: req.restaurantId };
      const restaurants = await Restaurant.find(filter).sort({ createdAt: -1 }).lean();

      const enriched = await Promise.all(
        restaurants.map(async (r) => {
          const [branchCount, staffCount] = await Promise.all([
            Branch.countDocuments({ restaurantId: r._id }),
            User.countDocuments({ restaurantId: r._id }),
          ]);
          return { ...r, branchCount, staffCount };
        })
      );

      res.status(200).json({ success: true, restaurants: enriched });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Create Restaurant (Superadmin only)
   */
  async createRestaurant(req, res, next) {
    try {
      if (req.user.role !== ROLES.SUPERADMIN) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Only platform superadmins can provision new restaurants.',
        });
      }

      const { name, type = RESTAURANT_TYPES.CASUAL_DINING, currency = 'PKR', currencySymbol = 'Rs.', taxRate = 16, contactEmail, contactPhone, contactAddress } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, message: 'Restaurant name is required.' });
      }

      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)+/g, '') +
        '-' +
        Math.floor(1000 + Math.random() * 9000);

      const restaurant = await Restaurant.create({
        name,
        slug,
        type,
        currency,
        currencySymbol,
        taxRate: Number(taxRate) || 16,
        contact: {
          email: contactEmail || '',
          phone: contactPhone || '',
          address: contactAddress || '',
        },
      });

      await Branch.create({
        restaurantId: restaurant._id,
        name: 'Main Branch',
        code: 'MAIN',
        address: contactAddress || 'Main Boulevard',
        city: 'Lahore',
        phone: contactPhone || '0300-0000000',
        isMain: true,
      });

      await Category.create({
        restaurantId: restaurant._id,
        name: 'Main Courses',
        slug: 'main-courses',
        sortOrder: 1,
      });

      await AuditLog.create({
        restaurantId: restaurant._id,
        userId: req.user._id,
        userName: req.user.name,
        action: 'RESTAURANT_CREATED_BY_ADMIN',
        resource: 'Restaurant',
        resourceId: restaurant._id.toString(),
        details: { name },
      });

      res.status(201).json({ success: true, message: 'Restaurant provisioned.', restaurant });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Toggle Restaurant Active Status (Superadmin only)
   */
  async toggleRestaurantStatus(req, res, next) {
    try {
      if (req.user.role !== ROLES.SUPERADMIN) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Only platform superadmins can suspend or activate restaurants.',
        });
      }

      const restaurant = await Restaurant.findById(req.params.id);
      if (!restaurant) {
        return res.status(404).json({ success: false, message: 'Restaurant not found.' });
      }

      restaurant.isActive = !restaurant.isActive;
      await restaurant.save();

      if (!restaurant.isActive) {
        await Session.updateMany(
          { restaurantId: restaurant._id, isRevoked: false },
          { isRevoked: true, revokedAt: new Date() }
        );
      }

      await AuditLog.create({
        restaurantId: restaurant._id,
        userId: req.user._id,
        userName: req.user.name,
        action: restaurant.isActive ? 'RESTAURANT_ACTIVATED' : 'RESTAURANT_SUSPENDED',
        resource: 'Restaurant',
        resourceId: restaurant._id.toString(),
      });

      res.status(200).json({ success: true, restaurant });
    } catch (error) {
      next(error);
    }
  },

  /**
   * List all branches (including inactive) for Admin management
   */
  async getBranches(req, res, next) {
    try {
      const filter = getTenantFilter(req);
      const branches = await Branch.find(filter)
        .populate('restaurantId', 'name')
        .sort({ isMain: -1, createdAt: -1 });
      res.status(200).json({ success: true, branches });
    } catch (error) {
      next(error);
    }
  },

  /**
   * List all users for Admin management
   */
  async getUsers(req, res, next) {
    try {
      const filter = getTenantFilter(req);
      if (req.query.role) filter.role = req.query.role;

      const users = await User.find(filter)
        .populate('branchId', 'name code')
        .populate('restaurantId', 'name')
        .sort({ role: 1, createdAt: -1 });

      res.status(200).json({ success: true, users });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Create User from Admin Portal
   */
  async createUser(req, res, next) {
    try {
      const { name, email, password, role = ROLES.CASHIER, branchId, phone = '', restaurantId } = req.body;

      if (!name || !email || !password) {
        return res.status(400).json({ success: false, message: 'Name, email, and password are required.' });
      }
      if (!isValidEmail(email)) {
        return res.status(400).json({ success: false, message: 'Invalid email address.' });
      }
      const passwordError = validatePasswordStrength(password);
      if (passwordError) {
        return res.status(400).json({ success: false, message: passwordError });
      }
      if (role === ROLES.SUPERADMIN && req.user.role !== ROLES.SUPERADMIN) {
        return res.status(403).json({ success: false, message: 'Forbidden: Cannot assign superadmin role.' });
      }

      const targetRestaurantId =
        req.user.role === ROLES.SUPERADMIN && restaurantId ? restaurantId : req.restaurantId;

      if (role !== ROLES.SUPERADMIN && !targetRestaurantId) {
        return res.status(400).json({ success: false, message: 'Restaurant assignment is required.' });
      }

      if (branchId && targetRestaurantId) {
        const validBranch = await Branch.exists({ _id: branchId, restaurantId: targetRestaurantId });
        if (!validBranch) {
          return res.status(400).json({ success: false, message: 'Selected branch does not belong to the restaurant.' });
        }
      }

      const existing = await User.findOne({ email: email.toLowerCase().trim() });
      if (existing) {
        return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
      }

      const newUser = await User.create({
        name,
        email: email.toLowerCase().trim(),
        password,
        role,
        restaurantId: role === ROLES.SUPERADMIN ? null : targetRestaurantId,
        branchId: branchId || null,
        phone,
      });

      await AuditLog.create({
        restaurantId: targetRestaurantId || null,
        userId: req.user._id,
        userName: req.user.name,
        action: 'ADMIN_USER_CREATED',
        resource: 'User',
        resourceId: newUser._id.toString(),
        details: { email: newUser.email, role: newUser.role },
      });

      res.status(201).json({ success: true, message: 'User created successfully.', user: newUser.toJSON() });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Update User from Admin Portal (with tenant isolation & session revocation)
   */
  async updateUser(req, res, next) {
    try {
      const { id } = req.params;
      const { name, role, branchId, phone, password, isActive } = req.body;

      const query = req.user.role === ROLES.SUPERADMIN ? { _id: id } : { _id: id, restaurantId: req.restaurantId };
      const targetUser = await User.findOne(query).select('+password');

      if (!targetUser) {
        return res.status(404).json({ success: false, message: 'User not found.' });
      }

      if (role === ROLES.SUPERADMIN && req.user.role !== ROLES.SUPERADMIN) {
        return res.status(403).json({ success: false, message: 'Forbidden: Cannot assign superadmin role.' });
      }

      if (name) targetUser.name = name;
      if (role) targetUser.role = role;
      if (branchId !== undefined) targetUser.branchId = branchId || null;
      if (phone !== undefined) targetUser.phone = phone;
      if (isActive !== undefined) targetUser.isActive = isActive;
      if (password) {
        const passwordError = validatePasswordStrength(password);
        if (passwordError) {
          return res.status(400).json({ success: false, message: passwordError });
        }
        targetUser.password = password;
      }

      await targetUser.save();

      if (isActive === false || password || role) {
        await Session.updateMany(
          { userId: targetUser._id, isRevoked: false },
          { isRevoked: true, revokedAt: new Date() }
        );
      }

      await AuditLog.create({
        restaurantId: targetUser.restaurantId || null,
        userId: req.user._id,
        userName: req.user.name,
        action: 'ADMIN_USER_UPDATED',
        resource: 'User',
        resourceId: targetUser._id.toString(),
        details: { updatedFields: Object.keys(req.body).filter((k) => k !== 'password') },
      });

      res.status(200).json({ success: true, message: 'User updated successfully.', user: targetUser.toJSON() });
    } catch (error) {
      next(error);
    }
  },

  /**
   * List Active Sessions
   */
  async getSessions(req, res, next) {
    try {
      const filter = {
        ...getTenantFilter(req),
        isRevoked: false,
        expiresAt: { $gt: new Date() },
      };

      const sessions = await Session.find(filter)
        .populate('userId', 'name email role')
        .sort({ createdAt: -1 })
        .limit(50);

      res.status(200).json({ success: true, sessions });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Revoke an Active Session
   */
  async revokeSession(req, res, next) {
    try {
      const filter = {
        sessionId: req.params.sessionId,
        ...getTenantFilter(req),
      };
      const session = await Session.findOne(filter);
      if (!session) {
        return res.status(404).json({ success: false, message: 'Session not found.' });
      }

      session.isRevoked = true;
      session.revokedAt = new Date();
      await session.save();

      await AuditLog.create({
        restaurantId: session.restaurantId || null,
        userId: req.user._id,
        userName: req.user.name,
        action: 'SESSION_REVOKED',
        resource: 'Session',
        resourceId: session.sessionId,
      });

      res.status(200).json({ success: true, message: 'Session revoked.' });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Filterable Audit Logs
   */
  async getAuditLogs(req, res, next) {
    try {
      const { page = 1, limit = 30, action, resource, search } = req.query;
      const query = getTenantFilter(req);

      if (action) query.action = action;
      if (resource) query.resource = resource;
      if (search) {
        query.$or = [
          { action: { $regex: search, $options: 'i' } },
          { userName: { $regex: search, $options: 'i' } },
          { resource: { $regex: search, $options: 'i' } },
        ];
      }

      const skip = (Number(page) - 1) * Number(limit);
      const [logs, total] = await Promise.all([
        AuditLog.find(query)
          .populate('userId', 'name email role')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(Number(limit)),
        AuditLog.countDocuments(query),
      ]);

      res.status(200).json({
        success: true,
        total,
        page: Number(page),
        pages: Math.ceil(total / Number(limit)) || 1,
        logs,
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Canonical RBAC Permission Matrix
   */
  async getPermissionsMatrix(req, res, next) {
    try {
      res.status(200).json({
        success: true,
        roles: Object.values(ROLES),
        matrix: ROLE_PERMISSIONS,
      });
    } catch (error) {
      next(error);
    }
  },
};
