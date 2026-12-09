const express = require('express');
const {
  summarizeTask,
  askTaskQuestion,
  documentQuestionAnswer,
} = require('../controllers/aiController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();

router.use(protect);

router.post('/tasks/:id/summarize', summarizeTask);
router.post('/tasks/:id/ask', askTaskQuestion);
router.post('/document-qa', documentQuestionAnswer);

module.exports = router;
