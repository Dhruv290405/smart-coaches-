const express = require('express');
const { authenticate, authorize } = require('../middleware/auth.middleware');
const archiveController = require('../controllers/archiveController');

const router = express.Router();

router.get('/tables', authenticate, authorize(['Master', 'Super Admin']), archiveController.listArchivedTables);
router.get('/data', authenticate, authorize(['Master', 'Super Admin']), archiveController.getArchivedData);

module.exports = router;
