const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth.middleware');
const uiConfigController = require('../controllers/uiConfig.controller');

router.get('/ui-config', uiConfigController.getUiConfig);
router.get('/modules/:moduleKey', authenticate, uiConfigController.getDynamicModuleData);

module.exports = router;
