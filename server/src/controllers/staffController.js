import { User } from '../models/User.js';
import { Session } from '../models/Session.js';
import { Branch } from '../models/Branch.js';
import { AuditLog } from '../models/AuditLog.js';
import { ROLES } from '../config/constants.js';
import { isValidEmail, validatePasswordStrength } from '../utils/sanitize.js';

export const staffController = {
  async getStaff(req, res, next) {
    try {
      const { branchId, role } = req.query;
      const query = {
        restaurantId: req.restaurantId,
      };

      if (branchId) query.branchId = branchId;
      if (role) query.role = role;

      const staff = await User.find(query)
        .populate('branchId', 'name code')
        .sort({ role: 1, name: 1 });

      res.status(200).json({ success: true, count: staff.length, staff });
    } catch (error) {
      next(error);
    }
  },

  async createStaff(req, res, next) {
    try {
      const { name, email, password, role = ROLES.CASHIER, branchId, phone = '' } = req.body;

      if (!name || !email || !password || !role) {
        return res.status(400).json({
          success: false,
          message: 'Name, email, password, and role are required.',
        });
      }

      if (!isValidEmail(email)) {
        return res.status(400).json({ success: false, message: 'Invalid email address.' });
      }

      const passwordError = validatePasswordStrength(password);
      if (passwordError) {
        return res.status(400).json({ success: false, message: passwordError });
      }

      // Prevent privilege escalation: only superadmin can create superadmin
      if (role === ROLES.SUPERADMIN && req.user.role !== ROLES.SUPERADMIN) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Only platform superadmins can create superadmin accounts.',
        });
      }

      if (!Object.values(ROLES).includes(role)) {
        return res.status(400).json({ success: false, message: 'Invalid role specified.' });
      }

      if (branchId && req.restaurantId) {
        const validBranch = await Branch.exists({ _id: branchId, restaurantId: req.restaurantId });
        if (!validBranch) {
          return res.status(400).json({ success: false, message: 'Selected branch does not belong to this restaurant.' });
        }
      }

      const existing = await User.findOne({ email: email.toLowerCase().trim() });
      if (existing) {
        return res.status(409).json({
          success: false,
          message: 'An account with this email already exists.',
        });
      }

      const staff = await User.create({
        restaurantId: req.restaurantId,
        branchId: branchId || null,
        name,
        email: email.toLowerCase().trim(),
        password,
        role,
        phone,
      });

      await AuditLog.create({
        restaurantId: req.restaurantId,
        userId: req.user._id,
        userName: req.user.name,
        action: 'STAFF_CREATED',
        resource: 'User',
        resourceId: staff._id.toString(),
        details: { name: staff.name, email: staff.email, role: staff.role },
      });

      res.status(201).json({
        success: true,
        message: 'Staff member created successfully!',
        staff: staff.toJSON(),
      });
    } catch (error) {
      next(error);
    }
  },

  async updateStaff(req, res, next) {
    try {
      const { id } = req.params;
      const { name, role, branchId, phone, password, isActive } = req.body;

      const staff = await User.findOne({ _id: id, restaurantId: req.restaurantId }).select('+password');
      if (!staff) {
        return res.status(404).json({ success: false, message: 'Staff member not found.' });
      }

      if (role && role === ROLES.SUPERADMIN && req.user.role !== ROLES.SUPERADMIN) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Cannot assign superadmin role.',
        });
      }

      if (role && !Object.values(ROLES).includes(role)) {
        return res.status(400).json({ success: false, message: 'Invalid role specified.' });
      }

      if (branchId && req.restaurantId) {
        const validBranch = await Branch.exists({ _id: branchId, restaurantId: req.restaurantId });
        if (!validBranch) {
          return res.status(400).json({ success: false, message: 'Selected branch does not belong to this restaurant.' });
        }
      }

      if (name) staff.name = name;
      if (role) staff.role = role;
      if (branchId !== undefined) staff.branchId = branchId || null;
      if (phone !== undefined) staff.phone = phone;
      if (password) {
        const passwordError = validatePasswordStrength(password);
        if (passwordError) {
          return res.status(400).json({ success: false, message: passwordError });
        }
        staff.password = password;
      }
      if (isActive !== undefined) staff.isActive = isActive;

      await staff.save();

      // Revoke all active sessions if deactivated or password changed
      if (isActive === false || password) {
        await Session.updateMany(
          { userId: staff._id, isRevoked: false },
          { isRevoked: true, revokedAt: new Date() }
        );
      }

      await AuditLog.create({
        restaurantId: req.restaurantId,
        userId: req.user._id,
        userName: req.user.name,
        action: 'STAFF_UPDATED',
        resource: 'User',
        resourceId: staff._id.toString(),
        details: { updatedFields: Object.keys(req.body).filter((k) => k !== 'password') },
      });

      res.status(200).json({
        success: true,
        message: 'Staff member updated successfully!',
        staff: staff.toJSON(),
      });
    } catch (error) {
      next(error);
    }
  },
};
