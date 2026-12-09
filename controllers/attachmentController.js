const fs = require('fs');
const path = require('path');
const Task = require('../models/Task');
const env = require('../config/env');
const formatFileSize = require('../utils/formatFileSize');
const { isValidObjectId } = require('../utils/validators');
const { canModifyTask } = require('../middleware/roleMiddleware');
const { inspectImageBuffer } = require('../middleware/uploadMiddleware');
const { logActivity, getTaskActivities } = require('../services/activityService');

/**
 * POST /api/tasks/:id/attachments
 */
async function uploadTaskAttachment(req, res, next) {
  const uploadedFile = req.file;
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      if (uploadedFile && fs.existsSync(uploadedFile.path)) {
        fs.unlinkSync(uploadedFile.path);
      }
      return res.status(400).json({
        success: false,
        message: 'Invalid task ID.',
      });
    }

    if (!uploadedFile) {
      return res.status(400).json({
        success: false,
        message: 'Please attach a PNG or JPG/JPEG image file.',
      });
    }

    const task = await Task.findById(id);
    if (!task) {
      if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
      return res.status(404).json({
        success: false,
        message: 'Task not found.',
      });
    }

    if (!canModifyTask(req.user, task)) {
      if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to add attachments to this task.',
      });
    }

    // Verify file magic bytes for PNG/JPEG integrity
    const inspection = inspectImageBuffer(uploadedFile.path);
    if (!inspection.valid) {
      if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
      return res.status(400).json({
        success: false,
        message: 'File content is not a valid PNG or JPG/JPEG image.',
      });
    }

    const attachment = {
      filename: uploadedFile.filename,
      originalName: uploadedFile.originalname,
      mimeType: inspection.detectedMime,
      size: uploadedFile.size,
      formattedSize: formatFileSize(uploadedFile.size),
      width: inspection.width,
      height: inspection.height,
      url: `/uploads/attachments/${uploadedFile.filename}`,
      uploadedBy: req.user._id,
      uploadedAt: new Date(),
    };

    task.attachments.push(attachment);
    await task.save();
    await task.populate('attachments.uploadedBy', 'name email avatarColor');

    const savedAttachment = task.attachments[task.attachments.length - 1];

    await logActivity({
      taskId: task._id,
      userId: req.user._id,
      action: 'ATTACHMENT_UPLOADED',
      description: `${req.user.name} uploaded "${attachment.originalName}" (${attachment.formattedSize})`,
      metadata: {
        filename: attachment.originalName,
        mimeType: attachment.mimeType,
        size: attachment.size,
      },
    });

    const activities = await getTaskActivities(task._id, 50);

    return res.status(201).json({
      success: true,
      message: 'Attachment uploaded successfully.',
      attachment: savedAttachment,
      attachments: task.attachments,
      activities,
    });
  } catch (err) {
    if (uploadedFile && fs.existsSync(uploadedFile.path)) {
      fs.unlinkSync(uploadedFile.path);
    }
    return next(err);
  }
}

/**
 * DELETE /api/tasks/:id/attachments/:attachmentId
 */
async function deleteTaskAttachment(req, res, next) {
  try {
    const { id, attachmentId } = req.params;

    if (!isValidObjectId(id) || !isValidObjectId(attachmentId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid task or attachment ID.',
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
        message: 'You do not have permission to delete attachments on this task.',
      });
    }

    const attachment = task.attachments.id(attachmentId);
    if (!attachment) {
      return res.status(404).json({
        success: false,
        message: 'Attachment not found.',
      });
    }

    const filePath = path.join(env.UPLOAD_DIR, attachment.filename);
    const originalName = attachment.originalName;

    attachment.deleteOne();
    await task.save();
    await task.populate('attachments.uploadedBy', 'name email avatarColor');

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    await logActivity({
      taskId: task._id,
      userId: req.user._id,
      action: 'ATTACHMENT_DELETED',
      description: `${req.user.name} removed attachment "${originalName}"`,
      metadata: { filename: originalName },
    });

    const activities = await getTaskActivities(task._id, 50);

    return res.json({
      success: true,
      message: 'Attachment deleted successfully.',
      attachments: task.attachments,
      activities,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  uploadTaskAttachment,
  deleteTaskAttachment,
};
