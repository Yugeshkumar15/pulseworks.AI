const User = require('../models/User');
const Task = require('../models/Task');
const Activity = require('../models/Activity');
const formatFileSize = require('../utils/formatFileSize');
const { USER_ROLES, isValidObjectId, escapeRegex } = require('../utils/validators');
const { logActivity, getWorkspaceActivities } = require('../services/activityService');

/**
 * GET /api/admin/overview
 */
async function getAdminOverview(_req, res, next) {
  try {
    const [
      totalUsers,
      activeUsers,
      adminCount,
      totalTasks,
      completedTasks,
      attachmentStats,
      totalActivities,
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ isActive: true }),
      User.countDocuments({ role: 'admin', isActive: true }),
      Task.countDocuments(),
      Task.countDocuments({ status: 'done' }),
      Task.aggregate([
        { $unwind: '$attachments' },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            totalBytes: { $sum: '$attachments.size' },
          },
        },
      ]),
      Activity.countDocuments(),
    ]);

    const attachmentCount = attachmentStats[0]?.count || 0;
    const storageBytes = attachmentStats[0]?.totalBytes || 0;

    return res.json({
      success: true,
      overview: {
        totalUsers,
        activeUsers,
        adminCount,
        totalTasks,
        completedTasks,
        attachmentCount,
        storageBytes,
        formattedStorage: formatFileSize(storageBytes),
        totalActivities,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/admin/users
 */
async function getAllUsers(req, res, next) {
  try {
    const { search, role } = req.query;
    const query = {};

    if (role && USER_ROLES.includes(role)) {
      query.role = role;
    }

    if (search && String(search).trim()) {
      const regex = new RegExp(escapeRegex(String(search).trim()), 'i');
      query.$or = [{ name: regex }, { email: regex }, { department: regex }];
    }

    const [users, taskCounts] = await Promise.all([
      User.find(query).sort({ createdAt: -1 }),
      Task.aggregate([
        {
          $group: {
            _id: '$createdBy',
            createdCount: { $sum: 1 },
          },
        },
      ]),
    ]);

    const countMap = new Map(taskCounts.map((t) => [String(t._id), t.createdCount]));

    const formatted = users.map((u) => ({
      ...u.toSafeJSON(),
      tasksCreated: countMap.get(String(u._id)) || 0,
    }));

    return res.json({
      success: true,
      users: formatted,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/admin/users/:id/role
 */
async function updateUserRole(req, res, next) {
  try {
    const { id } = req.params;
    const { role } = req.body || {};

    if (!isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }

    if (!USER_ROLES.includes(role)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid role. Must be member, manager, or admin.',
      });
    }

    const targetUser = await User.findById(id);
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (targetUser._id.toString() === req.user._id.toString() && role !== 'admin') {
      const otherActiveAdmins = await User.countDocuments({
        _id: { $ne: req.user._id },
        role: 'admin',
        isActive: true,
      });
      if (otherActiveAdmins === 0) {
        return res.status(400).json({
          success: false,
          message: 'Cannot remove admin role from the last active administrator.',
        });
      }
    }

    const previousRole = targetUser.role;
    targetUser.role = role;
    await targetUser.save();

    await logActivity({
      userId: req.user._id,
      action: 'USER_ROLE_UPDATED',
      description: `${req.user.name} changed ${targetUser.name}'s role from ${previousRole} to ${role}`,
      metadata: { targetUserId: targetUser._id, from: previousRole, to: role },
    });

    return res.json({
      success: true,
      message: `Updated ${targetUser.name}'s role to ${role}.`,
      user: targetUser.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/admin/users/:id/status
 */
async function updateUserStatus(req, res, next) {
  try {
    const { id } = req.params;
    const { isActive } = req.body || {};

    if (!isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }

    if (typeof isActive !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'isActive must be a boolean.',
      });
    }

    if (id === req.user._id.toString() && !isActive) {
      return res.status(400).json({
        success: false,
        message: 'You cannot deactivate your own account.',
      });
    }

    const targetUser = await User.findById(id);
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    targetUser.isActive = isActive;
    await targetUser.save();

    await logActivity({
      userId: req.user._id,
      action: 'USER_STATUS_UPDATED',
      description: `${req.user.name} ${isActive ? 'activated' : 'deactivated'} ${targetUser.name}`,
      metadata: { targetUserId: targetUser._id, isActive },
    });

    return res.json({
      success: true,
      message: `User ${isActive ? 'activated' : 'deactivated'} successfully.`,
      user: targetUser.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/admin/activities
 */
async function getAdminActivities(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 25));
    const action = req.query.action ? String(req.query.action).trim() : '';

    const data = await getWorkspaceActivities({ page, limit, action });

    return res.json({
      success: true,
      ...data,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getAdminOverview,
  getAllUsers,
  updateUserRole,
  updateUserStatus,
  getAdminActivities,
};
