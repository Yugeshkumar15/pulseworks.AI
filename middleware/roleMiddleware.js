/**
 * Express middleware factory restricting access to specific user roles.
 * @param {...string} allowedRoles
 */
function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.',
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You do not have permission to perform this action.',
      });
    }

    return next();
  };
}

/**
 * Checks whether the current user can mutate a task (creator, assignee, manager, or admin).
 * @param {object} user
 * @param {object} task
 * @returns {boolean}
 */
function canModifyTask(user, task) {
  if (!user || !task) return false;
  if (user.role === 'admin' || user.role === 'manager') return true;
  const userId = user._id.toString();
  const createdById = (task.createdBy?._id || task.createdBy)?.toString();
  const assignedToId = (task.assignedTo?._id || task.assignedTo)?.toString();
  return userId === createdById || userId === assignedToId;
}

/**
 * Checks whether the current user can delete a task (creator or admin/manager).
 * @param {object} user
 * @param {object} task
 * @returns {boolean}
 */
function canDeleteTask(user, task) {
  if (!user || !task) return false;
  if (user.role === 'admin' || user.role === 'manager') return true;
  const userId = user._id.toString();
  const createdById = (task.createdBy?._id || task.createdBy)?.toString();
  return userId === createdById;
}

module.exports = {
  authorizeRoles,
  canModifyTask,
  canDeleteTask,
};
