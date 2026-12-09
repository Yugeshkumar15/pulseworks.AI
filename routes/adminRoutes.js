const express = require('express');
const {
  getAdminOverview,
  getAllUsers,
  updateUserRole,
  updateUserStatus,
  getAdminActivities,
} = require('../controllers/adminController');
const { protect } = require('../middleware/authMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');

const router = express.Router();

router.use(protect, authorizeRoles('admin'));

router.get('/overview', getAdminOverview);
router.get('/users', getAllUsers);
router.patch('/users/:id/role', updateUserRole);
router.patch('/users/:id/status', updateUserStatus);
router.get('/activities', getAdminActivities);

module.exports = router;
