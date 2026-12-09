const express = require('express');
const {
  getTasks,
  getTaskAnalytics,
  createTask,
  getTaskById,
  updateTask,
  deleteTask,
} = require('../controllers/taskController');
const {
  uploadTaskAttachment,
  deleteTaskAttachment,
} = require('../controllers/attachmentController');
const { protect } = require('../middleware/authMiddleware');
const { uploadAttachment } = require('../middleware/uploadMiddleware');

const router = express.Router();

router.use(protect);

router.get('/analytics', getTaskAnalytics);
router.route('/').get(getTasks).post(createTask);
router.route('/:id').get(getTaskById).put(updateTask).delete(deleteTask);

router.post('/:id/attachments', uploadAttachment.single('file'), uploadTaskAttachment);
router.delete('/:id/attachments/:attachmentId', deleteTaskAttachment);

module.exports = router;
