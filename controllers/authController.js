const User = require('../models/User');
const { generateToken, setAuthCookie, clearAuthCookie } = require('../utils/generateToken');
const { isValidEmail, AVATAR_COLORS } = require('../utils/validators');
const { logActivity } = require('../services/activityService');

/**
 * POST /api/auth/signup
 */
async function signup(req, res, next) {
  try {
    const { name, email, password, jobTitle, department } = req.body || {};

    if (!name || String(name).trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Name must be at least 2 characters.',
      });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address.',
      });
    }

    if (!password || String(password).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists.',
      });
    }

    // First user in an empty workspace becomes admin; all subsequent signups default to member.
    const userCount = await User.countDocuments();
    const assignedRole = userCount === 0 ? 'admin' : 'member';
    const colorIndex = userCount % AVATAR_COLORS.length;

    const user = await User.create({
      name: String(name).trim(),
      email: normalizedEmail,
      password: String(password),
      role: assignedRole,
      jobTitle: jobTitle ? String(jobTitle).trim() : assignedRole === 'admin' ? 'Workspace Admin' : 'Workspace Member',
      department: department ? String(department).trim() : 'Operations',
      avatarColor: AVATAR_COLORS[colorIndex],
      lastLoginAt: new Date(),
    });

    const token = generateToken(user);
    setAuthCookie(res, token);

    await logActivity({
      userId: user._id,
      action: 'USER_SIGNUP',
      description: `${user.name} created a ${user.role} account`,
      metadata: { role: user.role },
    });

    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/login
 */
async function login(req, res, next) {
  try {
    const { email, password } = req.body || {};

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both a valid email and password.',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select('+password');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'This account has been deactivated. Please contact an administrator.',
      });
    }

    const isMatch = await user.comparePassword(String(password));
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    user.lastLoginAt = new Date();
    await user.save();

    const token = generateToken(user);
    setAuthCookie(res, token);

    await logActivity({
      userId: user._id,
      action: 'USER_LOGIN',
      description: `${user.name} signed in`,
    });

    return res.json({
      success: true,
      message: 'Signed in successfully.',
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/logout
 */
async function logout(_req, res) {
  clearAuthCookie(res);
  return res.json({
    success: true,
    message: 'Signed out successfully.',
  });
}

/**
 * GET /api/auth/me
 */
async function getMe(req, res) {
  return res.json({
    success: true,
    user: req.user.toSafeJSON(),
  });
}

/**
 * PUT /api/auth/profile
 */
async function updateProfile(req, res, next) {
  try {
    const { name, jobTitle, department, avatarColor } = req.body || {};

    if (name !== undefined) {
      if (String(name).trim().length < 2) {
        return res.status(400).json({
          success: false,
          message: 'Name must be at least 2 characters.',
        });
      }
      req.user.name = String(name).trim();
    }

    if (jobTitle !== undefined) {
      req.user.jobTitle = String(jobTitle).trim().slice(0, 80);
    }

    if (department !== undefined) {
      req.user.department = String(department).trim().slice(0, 80);
    }

    if (avatarColor !== undefined) {
      if (!AVATAR_COLORS.includes(avatarColor)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid avatar color selection.',
        });
      }
      req.user.avatarColor = avatarColor;
    }

    await req.user.save();

    await logActivity({
      userId: req.user._id,
      action: 'PROFILE_UPDATED',
      description: `${req.user.name} updated profile settings`,
    });

    return res.json({
      success: true,
      message: 'Profile updated successfully.',
      user: req.user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/auth/password
 */
async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body || {};

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password and new password are required.',
      });
    }

    if (String(newPassword).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters.',
      });
    }

    const userWithPassword = await User.findById(req.user._id).select('+password');
    const isMatch = await userWithPassword.comparePassword(String(currentPassword));

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Current password is incorrect.',
      });
    }

    userWithPassword.password = String(newPassword);
    await userWithPassword.save();

    await logActivity({
      userId: req.user._id,
      action: 'PASSWORD_CHANGED',
      description: `${req.user.name} updated account password`,
    });

    return res.json({
      success: true,
      message: 'Password updated successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/auth/users
 * Lightweight active directory for task assignment dropdowns.
 */
async function listWorkspaceMembers(_req, res, next) {
  try {
    const users = await User.find({ isActive: true })
      .select('name email role jobTitle department avatarColor')
      .sort({ name: 1 });

    return res.json({
      success: true,
      users,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  signup,
  login,
  logout,
  getMe,
  updateProfile,
  changePassword,
  listWorkspaceMembers,
};
