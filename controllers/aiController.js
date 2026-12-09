const Task = require('../models/Task');
const { isValidObjectId } = require('../utils/validators');
const { generateTaskSummary, answerDocumentQuestion } = require('../services/aiService');
const { logActivity, getTaskActivities } = require('../services/activityService');

/**
 * POST /api/ai/tasks/:id/summarize
 */
async function summarizeTask(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid task ID.',
      });
    }

    const task = await Task.findById(id)
      .populate('createdBy', 'name email role')
      .populate('assignedTo', 'name email role');

    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.',
      });
    }

    const activities = await getTaskActivities(task._id, 20);
    const aiSummary = await generateTaskSummary(task, activities);

    task.aiSummary = aiSummary;
    await task.save();

    await logActivity({
      taskId: task._id,
      userId: req.user._id,
      action: 'AI_SUMMARY_GENERATED',
      description: `${req.user.name} generated an AI task summary (${aiSummary.provider})`,
      metadata: { riskLevel: aiSummary.riskLevel, provider: aiSummary.provider },
    });

    const updatedActivities = await getTaskActivities(task._id, 50);

    return res.json({
      success: true,
      aiSummary,
      activities: updatedActivities,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/ai/tasks/:id/ask
 */
async function askTaskQuestion(req, res, next) {
  try {
    const { id } = req.params;
    const { question, customDocumentText } = req.body || {};

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid task ID.',
      });
    }

    if (!question || String(question).trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid question (at least 2 characters).',
      });
    }

    const task = await Task.findById(id)
      .populate('createdBy', 'name email role')
      .populate('assignedTo', 'name email role');

    if (!task) {
      return res.status(404).json({
        success: false,
        message: 'Task not found.',
      });
    }

    const activities = await getTaskActivities(task._id, 20);
    const result = await answerDocumentQuestion({
      task,
      question: String(question).trim(),
      customDocumentText: customDocumentText ? String(customDocumentText).trim() : '',
      activities,
    });

    await logActivity({
      taskId: task._id,
      userId: req.user._id,
      action: 'AI_QA_ASKED',
      description: `${req.user.name} asked AI: "${String(question).trim().slice(0, 100)}"`,
      metadata: { confidence: result.confidence, provider: result.provider },
    });

    const updatedActivities = await getTaskActivities(task._id, 50);

    return res.json({
      success: true,
      ...result,
      activities: updatedActivities,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/ai/document-qa
 * Standalone document-based Q&A across pasted text or an optional taskId.
 */
async function documentQuestionAnswer(req, res, next) {
  try {
    const { question, documentText, taskId } = req.body || {};

    if (!question || String(question).trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a question to answer.',
      });
    }

    let task = null;
    let activities = [];

    if (taskId) {
      if (!isValidObjectId(taskId)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid task ID.',
        });
      }
      task = await Task.findById(taskId)
        .populate('createdBy', 'name email')
        .populate('assignedTo', 'name email');
      if (task) {
        activities = await getTaskActivities(task._id, 15);
      }
    }

    const result = await answerDocumentQuestion({
      task,
      question: String(question).trim(),
      customDocumentText: documentText ? String(documentText).trim() : '',
      activities,
    });

    return res.json({
      success: true,
      ...result,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  summarizeTask,
  askTaskQuestion,
  documentQuestionAnswer,
};
