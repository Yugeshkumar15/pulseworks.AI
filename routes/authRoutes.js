const express = require('express');
const {
  signup,
  login,
  logout,
  getMe,
  updateProfile,
  changePassword,
  listWorkspaceMembers,
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();

router.post('/signup', signup);
router.post('/login', login);
router.post('/logout', logout);
router.get('/me', protect, getMe);
router.put('/profile', protect, updateProfile);
router.put('/password', protect, changePassword);
router.get('/users', protect, listWorkspaceMembers);

module.exports = router;
