const Activity = require('../models/Activity');

/**
 * Persists a workspace or task-level audit activity entry.
 * Failures are logged without blocking the primary request flow.
 */
async function logActivity({ taskId = null, userId, action, description, metadata = {} }) {
  try {
    const activity = await Activity.create({
      task: taskId,
      user: userId,
      action,
      description,
      metadata,
    });
    return activity;
  } catch (err) {
    console.error('[ActivityService] Failed to log activity:', err.message);
    return null;
  }
}

/**
 * Fetches chronological activity entries for a specific task.
 */
async function getTaskActivities(taskId, limit = 50) {
  return Activity.find({ task: taskId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate('user', 'name email role avatarColor jobTitle');
}

/**
 * Fetches paginated workspace-wide activities for analytics and admin audit views.
 */
async function getWorkspaceActivities({ page = 1, limit = 30, action = '' } = {}) {
  const query = {};
  if (action) {
    query.action = action;
  }

  const skip = (Math.max(1, page) - 1) * limit;
  const [items, total] = await Promise.all([
    Activity.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('user', 'name email role avatarColor')
      .populate('task', 'title status priority'),
    Activity.countDocuments(query),
  ]);

  return {
    items,
    total,
    page,
    totalPages: Math.ceil(total / limit) || 1,
  };
}

module.exports = {
  logActivity,
  getTaskActivities,
  getWorkspaceActivities,
};
