const fs = require('fs');
const path = require('path');
const Task = require('../models/Task');
const Activity = require('../models/Activity');
const User = require('../models/User');
const env = require('../config/env');
const {
  TASK_STATUSES,
  TASK_PRIORITIES,
  isValidObjectId,
  normalizeTags,
  escapeRegex,
} = require('../utils/validators');
const { canModifyTask, canDeleteTask } = require('../middleware/roleMiddleware');
const { logActivity, getTaskActivities } = require('../services/activityService');

const POPULATE_TASK = [
  { path: 'createdBy', select: 'name email role avatarColor jobTitle' },
  { path: 'assignedTo', select: 'name email role avatarColor jobTitle' },
  { path: 'attachments.uploadedBy', select: 'name email avatarColor' },
];

/**
 * GET /api/tasks
 */
async function getTasks(req, res, next) {
  try {
    const {
      status,
      priority,
      search,
      assignedTo,
      category,
      sort = 'newest',
      page = 1,
      limit = 20,
    } = req.query;

    const baseFilter = {};

    if (priority && TASK_PRIORITIES.includes(priority)) {
      baseFilter.priority = priority;
    }

    if (category && category !== 'all') {
      baseFilter.category = String(category).trim();
    }

    if (assignedTo === 'me') {
      baseFilter.assignedTo = req.user._id;
    } else if (assignedTo === 'unassigned') {
      baseFilter.assignedTo = null;
    } else if (assignedTo && isValidObjectId(assignedTo)) {
      baseFilter.assignedTo = assignedTo;
    }

    if (search && String(search).trim()) {
      const regex = new RegExp(escapeRegex(String(search).trim()), 'i');
      baseFilter.$or = [
        { title: regex },
        { description: regex },
        { category: regex },
        { tags: regex },
      ];
    }

    const listFilter = { ...baseFilter };
    if (status && status !== 'all' && TASK_STATUSES.includes(status)) {
      listFilter.status = status;
    }

    const sortOptions = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      due_asc: { dueDate: 1, createdAt: -1 },
      priority: { priority: -1, createdAt: -1 },
      updated: { updatedAt: -1 },
    };
    const sortQuery = sortOptions[sort] || sortOptions.newest;

    const numericPage = Math.max(1, Number(page) || 1);
    const numericLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const skip = (numericPage - 1) * numericLimit;

    const [tasks, total, groupedCounts] = await Promise.all([
      Task.find(listFilter)
        .sort(sortQuery)
        .skip(skip)
        .limit(numericLimit)
        .populate(POPULATE_TASK),
      Task.countDocuments(listFilter),
      Task.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);

    const statusCounts = {
      all: 0,
      todo: 0,
      in_progress: 0,
      in_review: 0,
      done: 0,
    };

    for (const row of groupedCounts) {
      if (Object.prototype.hasOwnProperty.call(statusCounts, row._id)) {
        statusCounts[row._id] = row.count;
        statusCounts.all += row.count;
      }
    }

    return res.json({
      success: true,
      tasks,
      statusCounts,
      pagination: {
        total,
        page: numericPage,
        limit: numericLimit,
        totalPages: Math.ceil(total / numericLimit) || 1,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/tasks/analytics
 */
async function getTaskAnalytics(req, res, next) {
  try {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const [
      totalTasks,
      statusAgg,
      priorityAgg,
      categoryAgg,
      overdueCount,
      assignedToMeCount,
      recentCreatedAgg,
      recentActivities,
    ] = await Promise.all([
      Task.countDocuments(),
      Task.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Task.aggregate([{ $group: { _id: '$priority', count: { $sum: 1 } } }]),
      Task.aggregate([
        { $group: { _id: '$category', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 8 },
      ]),
      Task.countDocuments({
        status: { $ne: 'done' },
        dueDate: { $lt: now, $ne: null },
      }),
      Task.countDocuments({ assignedTo: req.user._id, status: { $ne: 'done' } }),
      Task.aggregate([
        { $match: { createdAt: { $gte: sevenDaysAgo } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            created: { $sum: 1 },
            completed: {
              $sum: { $cond: [{ $eq: ['$status', 'done'] }, 1, 0] },
            },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      Activity.find()
        .sort({ createdAt: -1 })
        .limit(12)
        .populate('user', 'name role avatarColor')
        .populate('task', 'title status'),
    ]);

    const byStatus = { todo: 0, in_progress: 0, in_review: 0, done: 0 };
    for (const row of statusAgg) {
      if (Object.prototype.hasOwnProperty.call(byStatus, row._id)) {
        byStatus[row._id] = row.count;
      }
    }

    const byPriority = { low: 0, medium: 0, high: 0, urgent: 0 };
    for (const row of priorityAgg) {
      if (Object.prototype.hasOwnProperty.call(byPriority, row._id)) {
        byPriority[row._id] = row.count;
      }
    }

    const completionRate =
      totalTasks > 0 ? Math.round((byStatus.done / totalTasks) * 100) : 0;

    return res.json({
      success: true,
      analytics: {
        totalTasks,
        completionRate,
        overdueCount,
        assignedToMeCount,
        byStatus,
        byPriority,
        byCategory: categoryAgg.map((c) => ({
          category: c._id || 'General',
          count: c.count,
        })),
        weeklyTrend: recentCreatedAgg.map((d) => ({
          date: d._id,
          created: d.created,
          completed: d.completed,
        })),
        recentActivities,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/tasks
 */
async function createTask(req, res, next) {
  try {
    const {
      title,
      description,
      documentContext,
      status,
      priority,
      category,
      tags,
      dueDate,
      assignedTo,
    } = req.body || {};

    if (!title || String(title).trim().length < 3) {
      return res.status(400).json({
        success: false,
        message: 'Task title must be at least 3 characters.',
      });
    }

    if (status && !TASK_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid task status.',
      });
    }

    if (priority && !TASK_PRIORITIES.includes(priority)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid task priority.',
      });
    }

    let validAssignee = null;
    if (assignedTo) {
      if (!isValidObjectId(assignedTo)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid assignee identifier.',
        });
      }
      const assigneeUser = await User.findById(assignedTo);
      if (!assigneeUser || !assigneeUser.isActive) {
        return res.status(404).json({
          success: false,
          message: 'Selected assignee does not exist or is inactive.',
        });
      }
      validAssignee = assigneeUser._id;
    }

    const task = await Task.create({
      title: String(title).trim(),
      description: description ? String(description).trim() : '',
      documentContext: documentContext ? String(documentContext).trim() : '',
      status: status || 'todo',
      priority: priority || 'medium',
      category: category ? String(category).trim() : 'General',
      tags: normalizeTags(tags),
      dueDate: dueDate ? new Date(dueDate) : null,
      createdBy: req.user._id,
      assignedTo: validAssignee,
    });

    await task.populate(POPULATE_TASK);

    await logActivity({
      taskId: task._id,
      userId: req.user._id,
      action: 'TASK_CREATED',
      description: `${req.user.name} created task "${task.title}"`,
      metadata: { status: task.status, priority: task.priority },
    });

    return res.status(201).json({
      success: true,
      message: 'Task created successfully.',
      task,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/tasks/:id
 */
async function getTaskById(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid task ID.',
      });
    }

    const task = await Task.findById(id).populate(POPULATE_TASK);
    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.',
      });
    }

    const activities = await getTaskActivities(task._id, 50);

    return res.json({
      success: true,
      task,
      activities,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/tasks/:id
 */
async function updateTask(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid task ID.',
      });
    }

    const task = await Task.findById(id);
    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.',
      });
    }

    if (!canModifyTask(req.user, task)) {
      return res.status(403).json({
        success: false,
        message: 'Only the task creator, assignee, manager, or admin can update this task.',
      });
    }

    const {
      title,
      description,
      documentContext,
      status,
      priority,
      category,
      tags,
      dueDate,
      assignedTo,
    } = req.body || {};

    const previousStatus = task.status;
    const changedFields = [];

    if (title !== undefined) {
      if (String(title).trim().length < 3) {
        return res.status(400).json({
          success: false,
          message: 'Task title must be at least 3 characters.',
        });
      }
      if (task.title !== String(title).trim()) {
        task.title = String(title).trim();
        changedFields.push('title');
      }
    }

    if (description !== undefined && task.description !== String(description).trim()) {
      task.description = String(description).trim();
      changedFields.push('description');
    }

    if (
      documentContext !== undefined &&
      task.documentContext !== String(documentContext).trim()
    ) {
      task.documentContext = String(documentContext).trim();
      changedFields.push('documentContext');
    }

    if (status !== undefined) {
      if (!TASK_STATUSES.includes(status)) {
        return res.status(400).json({ success: false, message: 'Invalid task status.' });
      }
      if (task.status !== status) {
        task.status = status;
        changedFields.push('status');
      }
    }

    if (priority !== undefined) {
      if (!TASK_PRIORITIES.includes(priority)) {
        return res.status(400).json({ success: false, message: 'Invalid task priority.' });
      }
      if (task.priority !== priority) {
        task.priority = priority;
        changedFields.push('priority');
      }
    }

    if (category !== undefined && task.category !== String(category).trim()) {
      task.category = String(category).trim() || 'General';
      changedFields.push('category');
    }

    if (tags !== undefined) {
      task.tags = normalizeTags(tags);
      changedFields.push('tags');
    }

    if (dueDate !== undefined) {
      task.dueDate = dueDate ? new Date(dueDate) : null;
      changedFields.push('dueDate');
    }

    if (assignedTo !== undefined) {
      if (!assignedTo) {
        task.assignedTo = null;
        changedFields.push('assignedTo');
      } else {
        if (!isValidObjectId(assignedTo)) {
          return res.status(400).json({ success: false, message: 'Invalid assignee ID.' });
        }
        const assigneeUser = await User.findById(assignedTo);
        if (!assigneeUser || !assigneeUser.isActive) {
          return res.status(404).json({
            success: false,
            message: 'Selected assignee does not exist or is inactive.',
          });
        }
        task.assignedTo = assigneeUser._id;
        changedFields.push('assignedTo');
      }
    }

    await task.save();
    await task.populate(POPULATE_TASK);

    if (previousStatus !== task.status) {
      await logActivity({
        taskId: task._id,
        userId: req.user._id,
        action: 'STATUS_CHANGED',
        description: `${req.user.name} changed status from "${previousStatus}" to "${task.status}"`,
        metadata: { from: previousStatus, to: task.status },
      });
    } else if (changedFields.length > 0) {
      await logActivity({
        taskId: task._id,
        userId: req.user._id,
        action: 'TASK_UPDATED',
        description: `${req.user.name} updated ${changedFields.join(', ')}`,
        metadata: { fields: changedFields },
      });
    }

    const activities = await getTaskActivities(task._id, 50);

    return res.json({
      success: true,
      message: 'Task updated successfully.',
      task,
      activities,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/tasks/:id
 */
async function deleteTask(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid task ID.',
      });
    }

    const task = await Task.findById(id);
    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.',
      });
    }

    if (!canDeleteTask(req.user, task)) {
      return res.status(403).json({
        success: false,
        message: 'Only the task creator, manager, or admin can delete this task.',
      });
    }

    // Remove attachment files from local disk
    for (const attachment of task.attachments) {
      const fullPath = path.join(env.UPLOAD_DIR, attachment.filename);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    }

    const taskTitle = task.title;
    await Task.deleteOne({ _id: task._id });

    await logActivity({
      taskId: null,
      userId: req.user._id,
      action: 'TASK_DELETED',
      description: `${req.user.name} deleted task "${taskTitle}"`,
      metadata: { deletedTaskId: id },
    });

    return res.json({
      success: true,
      message: 'Task deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getTasks,
  getTaskAnalytics,
  createTask,
  getTaskById,
  updateTask,
  deleteTask,
};
