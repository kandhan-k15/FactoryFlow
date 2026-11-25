/**
 * Authentication & RBAC Middleware (src/middleware/auth.js)
 * --------------------------------------------------------
 * Five official NIT assignment roles:
 *   owner                – full access
 *   factory_admin        – approvals, master data, invoicing, dispatch, payments
 *   production_supervisor – work orders, material issues, yield recording
 *   salesman             – order entry for own customers only
 *   accountant           – strictly READ-ONLY on all mutations
 */

const jwt = require('jsonwebtoken');
const db  = require('../db/database');

const JWT_SECRET = process.env.JWT_SECRET || 'factoryflow-secret-key-nit-2026';
const SELLER_GSTIN    = '33AADCF1234A1Z5';   // fictional — Tamil Nadu
const SELLER_STATE    = '33';                 // Tamil Nadu

/**
 * Verify JWT and attach req.user.
 */
function authenticate(req, res, next) {
  const h = req.headers['authorization'];
  if (!h) return res.status(401).json({ error: 'No token provided.' });

  const parts = h.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer')
    return res.status(401).json({ error: 'Invalid token format.' });

  try {
    const decoded = jwt.verify(parts[1], JWT_SECRET);
    const user = db.prepare(
      'SELECT id, name, email, role, department, is_active FROM users WHERE id = ?'
    ).get(decoded.id);

    if (!user)        return res.status(401).json({ error: 'User not found.' });
    if (!user.is_active) return res.status(403).json({ error: 'Account deactivated.' });

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

/**
 * Restrict to listed roles.  Owner always passes.  Accountant always blocked.
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated.' });
    if (req.user.role === 'owner') return next();
    if (req.user.role === 'accountant')
      return res.status(403).json({ error: 'Accountant role is read-only.' });
    if (allowedRoles.includes(req.user.role)) return next();
    return res.status(403).json({
      error: `Role "${req.user.role}" lacks permission for this action.`
    });
  };
}

/**
 * Audit logger — records who did what, when, with before/after snapshots.
 */
function logAudit(userId, action, entityType, entityId, details, beforeState, afterState) {
  try {
    db.prepare(`
      INSERT INTO audit_logs
        (user_id, action, entity_type, entity_id, details, before_state, after_state)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId || null,
      action,
      entityType,
      entityId || null,
      typeof details === 'object' ? JSON.stringify(details) : String(details || ''),
      beforeState ? JSON.stringify(beforeState) : null,
      afterState  ? JSON.stringify(afterState)  : null
    );
  } catch (err) {
    console.error('Audit log write failed:', err.message);
  }
}

module.exports = { authenticate, requireRole, logAudit, JWT_SECRET, SELLER_GSTIN, SELLER_STATE };
