/**
 * Authentication & User Management Routes (src/routes/auth.js)
 * -------------------------------------------------------------
 * - POST /login          — Authenticate and return JWT
 * - GET  /me             — Current user profile
 * - GET  /users          — List all users (owner, factory_admin)
 * - POST /users          — Create user (owner, factory_admin)
 * - PUT  /users/:id/status — Toggle active (owner, factory_admin)
 *
 * Five NIT assignment roles:
 *   owner | factory_admin | production_supervisor | salesman | accountant
 */

const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db/database');
const { authenticate, requireRole, logAudit, JWT_SECRET } = require('../middleware/auth');

// ── POST /api/auth/login ────────────────────────────────────────
router.post('/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase());
  if (!user) return res.status(401).json({ error: 'Invalid email or password.' });
  if (!user.is_active) return res.status(403).json({ error: 'Account deactivated. Contact admin.' });

  if (!bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const token = jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name },
    JWT_SECRET,
    { expiresIn: '24h' }
  );

  logAudit(user.id, 'LOGIN', 'users', user.id, 'User logged in');

  res.json({
    message: 'Login successful',
    token,
    user: { id: user.id, name: user.name, email: user.email, role: user.role, department: user.department }
  });
});

// ── GET /api/auth/me ────────────────────────────────────────────
router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

// ── GET /api/auth/users ─────────────────────────────────────────
router.get('/users', authenticate, requireRole('factory_admin'), (req, res) => {
  const users = db.prepare(
    'SELECT id, name, email, role, department, is_active, created_at FROM users ORDER BY id'
  ).all();
  res.json({ users });
});

// ── POST /api/auth/users ────────────────────────────────────────
router.post('/users', authenticate, requireRole('factory_admin'), (req, res) => {
  const { name, email, password, role, department } = req.body;
  if (!name || !email || !password || !role) {
    return res.status(400).json({ error: 'name, email, password, role required.' });
  }

  const validRoles = ['owner', 'factory_admin', 'production_supervisor', 'salesman', 'accountant'];
  if (!validRoles.includes(role)) {
    return res.status(400).json({ error: `Invalid role. Allowed: ${validRoles.join(', ')}` });
  }

  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email.trim().toLowerCase())) {
    return res.status(400).json({ error: 'Email already exists.' });
  }

  const hash = bcrypt.hashSync(password, bcrypt.genSaltSync(10));
  const result = db.prepare(
    'INSERT INTO users (name,email,password_hash,role,department) VALUES (?,?,?,?,?)'
  ).run(name.trim(), email.trim().toLowerCase(), hash, role, department || null);

  const id = Number(result.lastInsertRowid);
  logAudit(req.user.id, 'CREATE_USER', 'users', id, { name, email, role });

  res.status(201).json({ message: 'User created', user: { id, name, email, role, department } });
});

// ── PUT /api/auth/users/:id/status ──────────────────────────────
router.put('/users/:id/status', authenticate, requireRole('factory_admin'), (req, res) => {
  const userId = Number(req.params.id);
  const { is_active } = req.body;

  if (userId === req.user.id) {
    return res.status(400).json({ error: 'Cannot deactivate your own account.' });
  }

  const result = db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(is_active ? 1 : 0, userId);
  if (result.changes === 0) return res.status(404).json({ error: 'User not found.' });

  logAudit(req.user.id, 'UPDATE_USER_STATUS', 'users', userId, { is_active });
  res.json({ message: `User ${is_active ? 'activated' : 'deactivated'}.` });
});

module.exports = router;
