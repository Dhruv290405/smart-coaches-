const jwt = require('jsonwebtoken');
const { errorResponse } = require('../utils/response');
const db = require('../config/rdsDb');
const roleModel = require('../models/role.model.js');

// Short-lived cache of the resolved user (hierarchy names + approval). The app
// fires many requests at once (login, dashboards, 15 s polling); without this
// every request does 1-4 DB round trips just to rebuild req.user. The JWT is
// still verified on every request; only the DB lookup is reused for
// USER_CACHE_TTL_MS, so role/approval changes apply within that window.
const USER_CACHE_TTL_MS = 30 * 1000;
const USER_CACHE_MAX = 2000;
const _userCache = new Map(); // user_id -> { user, at }

function getCachedUser(userId) {
  const hit = _userCache.get(userId);
  if (hit && Date.now() - hit.at < USER_CACHE_TTL_MS) return { ...hit.user };
  if (hit) _userCache.delete(userId);
  return null;
}

function setCachedUser(userId, user) {
  if (_userCache.size >= USER_CACHE_MAX) _userCache.delete(_userCache.keys().next().value);
  _userCache.set(userId, { user: { ...user }, at: Date.now() });
}

function invalidateUserCache(userId) {
  if (userId != null) _userCache.delete(userId);
}

// Middleware to verify JWT token
const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.header('Authorization');
    const token = authHeader?.split(' ')[1];

    if (!token) {
      return errorResponse(res, 'No token, authorization denied', 401);
    }

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your_jwt_secret');

      const cached = decoded.user_id != null ? getCachedUser(decoded.user_id) : null;
      if (cached) {
        req.user = cached;
        return next();
      }

      const { rows } = await db.query(`
        SELECT u.user_id, u.email, u.role_id, u.zone_id, u.division_id, u.region_id, u.employee_id,
               u.approval_status,
               z.name AS zone_name,
               d.name AS division_name,
               r.name AS region_name
        FROM "user_master" u
        LEFT JOIN "zone_master" z ON z.zone_id = u.zone_id
        LEFT JOIN "division_master" d ON d.division_id = u.division_id
        LEFT JOIN "region_master" r ON r.region_id = u.region_id
        WHERE u.user_id = $1
        LIMIT 1
      `, [decoded.user_id]);
      const user = rows[0] || null;
      if (!user) {
        return errorResponse(res, 'User not found', 404);
      }

      if (user.approval_status !== 'Approved') {
        return errorResponse(res, 'Your account is pending approval', 403);
      }

      req.user = {
        user_id: user.user_id,
        email: user.email,
        role_id: user.role_id,
        zone_id: user.zone_id,
        division_id: user.division_id,
        region_id: user.region_id,
        employee_id: user.employee_id,
        zone_name: user.zone_name || null,
        division_name: user.division_name || null,
        region_name: user.region_name || null
      };

      if (!req.user.region_name && req.user.region_id) {
        const { rows: regs } = await db.query('SELECT "name" FROM "region_master" WHERE "region_id" = $1 LIMIT 1', [req.user.region_id]);
        if (regs[0]) req.user.region_name = regs[0].name;
      }
      if (!req.user.region_name) {
        const { rows: mappings } = await db.query('SELECT "region_id" FROM "user_region_mapping" WHERE "user_id" = $1 LIMIT 1', [req.user.user_id]);
        if (mappings[0]) {
          const { rows: regs } = await db.query('SELECT "name" FROM "region_master" WHERE "region_id" = $1 LIMIT 1', [mappings[0].region_id]);
          if (regs[0]) req.user.region_name = regs[0].name;
        }
      }
      if (!req.user.division_name && req.user.division_id) {
        const { rows: divs } = await db.query('SELECT "name" FROM "division_master" WHERE "division_id" = $1 LIMIT 1', [req.user.division_id]);
        if (divs[0]) req.user.division_name = divs[0].name;
      }
      setCachedUser(user.user_id, req.user);
      next();
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return errorResponse(res, 'Token has expired', 401);
      }
      if (err.name === 'JsonWebTokenError') {
        return errorResponse(res, 'Invalid token', 401);
      }
      throw err;
    }
  } catch (error) {
    next(error);
  }
};

// Middleware to check user role
const authorize = (roles = [], req) => {
  return async (req, res, next) => {
    try {
      if (!Array.isArray(roles)) {
        roles = [roles];
      }

      if (!req.user) {
        return errorResponse(res, 'User not authenticated', 401);
      }

      if (!roles.includes(await roleModel.getRoleNameById(req.user.role_id))) {
        return errorResponse(
          res,
          'You do not have permission to perform this action',
          403
        );
      }

      next();
    } catch (error) {
      next(error);
    }
  };
};


// Middleware to check user role
const authorizeByToken = (roles = [], req) => {
  return async (req, res, next) => {
    try {
      if (!Array.isArray(roles)) {
        roles = [roles];
      }

      if (!req.user) {
        return errorResponse(res, 'User not authenticated', 401);
      }
      console.log('User role ID:', roles);
      if (!roles.includes(await roleModel.getRoleNameById(req.user.role_id))) {
        return errorResponse(
          res,
          'You do not have permission to perform this action',
          403
        );
      }

      next();
    } catch (error) {
      next(error);
    }
  };
};

const authorizeDashboard = (allowedRoles = []) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return errorResponse(res, 'Authentication required for dashboard', 401);
      }

      const userRole = await roleModel.getRoleNameById(req.user.role_id);
      
      if (allowedRoles.length > 0 && !allowedRoles.includes(userRole)) {
        return errorResponse(res, `Access Denied: ${userRole} cannot view this dashboard`, 403);
      }

      next();
    } catch (error) {
      next(error);
    }
  };
};

module.exports = {
  authenticate,
  authorize,
  authorizeByToken,
  authorizeDashboard,
  invalidateUserCache
};