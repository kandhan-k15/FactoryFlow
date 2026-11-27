/**
 * Server Entry Point (src/server.js)
 * -----------------------------------
 * FactoryFlow - Manufacturing ERP Application
 * NIT Tiruchirappalli Internship Submission
 */

const express = require('express');
const path = require('node:path');
require('dotenv').config();

const { ensureDatabaseSeeded } = require('./db/seed');
const authRoutes = require('./routes/auth');
const masterDataRoutes = require('./routes/masterData');
const inventoryRoutes = require('./routes/inventory');
const productionRoutes = require('./routes/production');
const salesRoutes = require('./routes/sales');
const reportsRoutes = require('./routes/reports');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve frontend static files
app.use(express.static(path.join(__dirname, '..', 'public')));

// Health Check Endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'online',
    app: 'FactoryFlow Manufacturing ERP',
    timestamp: new Date().toISOString()
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api', masterDataRoutes); // Exposes /api/items, /api/boms, /api/work-centers, /api/customers
app.use('/api/inventory', inventoryRoutes);
app.use('/api/production', productionRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api/reports', reportsRoutes);

// Catch-all route to serve the Single Page App (Express 5 compatible)
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'API endpoint not found.' });
  }
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('[FactoryFlow Server Error]:', err);
  res.status(err.status || 500).json({
    error: err.message || 'An internal server error occurred.'
  });
});

// Start Server
if (require.main === module) {
  try {
    ensureDatabaseSeeded();
  } catch (err) {
    console.error('[FactoryFlow Fatal] Database initialization failed. Server startup aborted:', err);
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(` FactoryFlow Manufacturing ERP is LIVE`);
    console.log(` Local Server: http://localhost:${PORT}`);
    console.log(` Environment:  ${process.env.NODE_ENV || 'development'}`);
    console.log(`=======================================================`);
  });
}

module.exports = app;
