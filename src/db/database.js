/**
 * Database Module (src/db/database.js)
 * ------------------------------------
 * Connects to SQLite using Node.js native `node:sqlite` (DatabaseSync).
 * Creates all tables if they don't exist.
 * Provides a transaction helper since DatabaseSync lacks db.transaction().
 *
 * MONEY:      INTEGER centi-paise  (1 rupee = 10,000 centi-paise)
 * QUANTITIES: INTEGER base units   (grams, millilitres, pieces, packets)
 *
 * Why centi-paise?  Weighted-average costs can be fractional paise.
 *   Flour WAC = ₹43.125/kg = 4312.5 paise/kg = 431,250 centi-paise/kg.
 *   Integer arithmetic avoids all floating-point drift.
 */

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config();

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', '..', 'factoryflow.db');

let db;
try {
  fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  db = new DatabaseSync(dbPath);
} catch (err) {
  console.error(`[FactoryFlow DB Fatal] Failed to open SQLite database at "${dbPath}":`, err);
  throw err;
}

// --- SQLite Pragmas (must be outside transactions) ---
db.exec('PRAGMA journal_mode = WAL;');     // Write-Ahead Logging for concurrency
db.exec('PRAGMA synchronous = NORMAL;');   // Good speed-vs-safety balance
db.exec('PRAGMA foreign_keys = ON;');      // Enforce FK constraints (OFF by default!)

/* ===================================================================
 * Schema Definition — 16 tables
 * =================================================================== */
function initSchema() {
  db.exec(`
    -- 1. Users & RBAC (5 official NIT assignment roles)
    CREATE TABLE IF NOT EXISTS users (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      name            TEXT    NOT NULL,
      email           TEXT    NOT NULL UNIQUE,
      password_hash   TEXT    NOT NULL,
      role            TEXT    NOT NULL CHECK (role IN (
                        'owner','factory_admin','production_supervisor','salesman','accountant')),
      department      TEXT,
      is_active       INTEGER NOT NULL DEFAULT 1,
      created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 2. Items / Materials Master
    CREATE TABLE IF NOT EXISTS items (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      sku                 TEXT    NOT NULL UNIQUE,
      name                TEXT    NOT NULL,
      description         TEXT,
      category            TEXT    NOT NULL CHECK (category IN ('RAW','PACKAGING','FINISHED')),
      base_uom            TEXT    NOT NULL DEFAULT 'pcs',   -- storage: g, mL, pcs, pkts
      display_uom         TEXT    NOT NULL DEFAULT 'pcs',   -- display: kg, L, pcs, pkts
      base_per_display    INTEGER NOT NULL DEFAULT 1,       -- 1000 for kg→g, 1 for pcs
      unit_cost_cp        INTEGER NOT NULL DEFAULT 0,       -- centi-paise / display-unit
      selling_price_paise INTEGER NOT NULL DEFAULT 0,       -- paise / sales-unit
      current_stock       INTEGER NOT NULL DEFAULT 0,       -- base units
      reorder_level       INTEGER NOT NULL DEFAULT 0,       -- base units
      hsn_code            TEXT,
      gst_rate_bp         INTEGER NOT NULL DEFAULT 500,     -- basis points (500 = 5.00%)
      created_at          TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 3. Bill of Materials (BOM) Header
    CREATE TABLE IF NOT EXISTS boms (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      bom_number      TEXT    NOT NULL UNIQUE,
      item_id         INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
      version         TEXT    NOT NULL DEFAULT 'v1.0',
      name            TEXT    NOT NULL,
      expected_output INTEGER NOT NULL DEFAULT 200,  -- packets per batch
      status          TEXT    NOT NULL DEFAULT 'ACTIVE'
                        CHECK (status IN ('ACTIVE','DRAFT','ARCHIVED')),
      notes           TEXT,
      created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 4. BOM Line Items (per-batch quantities in base units)
    CREATE TABLE IF NOT EXISTS bom_items (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      bom_id            INTEGER NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
      component_item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
      quantity          INTEGER NOT NULL CHECK (quantity > 0),  -- base units per batch
      notes             TEXT
    );

    -- 5. Work Centers / Production Lines
    CREATE TABLE IF NOT EXISTS work_centers (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      code       TEXT    NOT NULL UNIQUE,
      name       TEXT    NOT NULL,
      status     TEXT    NOT NULL DEFAULT 'ACTIVE'
                   CHECK (status IN ('ACTIVE','MAINTENANCE','OFFLINE')),
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 6. Inventory Transactions Ledger
    CREATE TABLE IF NOT EXISTS inventory_transactions (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id         INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
      type            TEXT    NOT NULL CHECK (type IN (
                        'OPENING_BALANCE','PURCHASE_RECEIPT','PROD_ISSUE',
                        'PROD_RECEIPT','SALES_DISPATCH','ADJUSTMENT','SCRAP')),
      quantity         INTEGER NOT NULL,       -- base units (+in / −out)
      unit_cost_cp     INTEGER NOT NULL DEFAULT 0,
      balance_after    INTEGER NOT NULL,       -- base units
      reference_type   TEXT,
      reference_id     INTEGER,
      notes            TEXT,
      created_by       INTEGER REFERENCES users(id),
      created_at       TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 7. Purchases
    CREATE TABLE IF NOT EXISTS purchases (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      po_number       TEXT    NOT NULL UNIQUE,
      item_id         INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
      supplier_name   TEXT,
      quantity         INTEGER NOT NULL,       -- base units received
      unit_cost_cp     INTEGER NOT NULL,       -- centi-paise / display-unit
      total_cost_paise INTEGER NOT NULL,
      status           TEXT    NOT NULL DEFAULT 'RECEIVED'
                        CHECK (status IN ('DRAFT','RECEIVED','CANCELLED')),
      received_date    TEXT,
      notes            TEXT,
      created_by       INTEGER REFERENCES users(id),
      created_at       TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 8. Customers
    CREATE TABLE IF NOT EXISTS customers (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      code          TEXT    NOT NULL UNIQUE,
      name          TEXT    NOT NULL,
      email         TEXT,
      phone         TEXT,
      address       TEXT,
      gstin         TEXT,
      state_code    TEXT,
      customer_type TEXT    DEFAULT 'retailer'
                     CHECK (customer_type IN ('retailer','distributor')),
      salesman_id   INTEGER REFERENCES users(id),
      payment_terms TEXT    DEFAULT 'Net 30',
      created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 9. Work Orders
    CREATE TABLE IF NOT EXISTS work_orders (
      id                        INTEGER PRIMARY KEY AUTOINCREMENT,
      wo_number                 TEXT    NOT NULL UNIQUE,
      item_id                   INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
      bom_id                    INTEGER NOT NULL REFERENCES boms(id) ON DELETE RESTRICT,
      work_center_id            INTEGER REFERENCES work_centers(id),
      target_qty                INTEGER NOT NULL CHECK (target_qty > 0),
      completed_qty             INTEGER NOT NULL DEFAULT 0,
      damaged_pouches           INTEGER NOT NULL DEFAULT 0,
      cartons_used              INTEGER NOT NULL DEFAULT 0,
      status                    TEXT    NOT NULL DEFAULT 'DRAFT'
                                 CHECK (status IN ('DRAFT','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED')),
      planned_start             TEXT,
      actual_start              TEXT,
      actual_end                TEXT,
      total_material_cost_paise INTEGER NOT NULL DEFAULT 0,
      labour_cost_paise         INTEGER NOT NULL DEFAULT 0,
      overhead_cost_paise       INTEGER NOT NULL DEFAULT 0,
      total_production_cost_paise INTEGER NOT NULL DEFAULT 0,
      production_yield_pct      REAL,
      packaging_yield_pct       REAL,
      variance_notes            TEXT,
      created_by                INTEGER REFERENCES users(id),
      created_at                TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 10. Work Order Materials
    CREATE TABLE IF NOT EXISTS work_order_materials (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      wo_id             INTEGER NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      component_item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
      required_qty      INTEGER NOT NULL,      -- base units (from BOM)
      issued_qty        INTEGER NOT NULL DEFAULT 0,
      unit_cost_cp      INTEGER NOT NULL DEFAULT 0
    );

    -- 11. Sales Orders  (flow: DRAFT → APPROVED → INVOICED → DISPATCHED)
    CREATE TABLE IF NOT EXISTS sales_orders (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      so_number         TEXT    NOT NULL UNIQUE,
      customer_id       INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      order_date        TEXT    NOT NULL DEFAULT (datetime('now')),
      status            TEXT    NOT NULL DEFAULT 'DRAFT'
                         CHECK (status IN ('DRAFT','APPROVED','INVOICED','DISPATCHED','CANCELLED')),
      subtotal_paise    INTEGER NOT NULL DEFAULT 0,
      tax_type          TEXT    CHECK (tax_type IN ('CGST_SGST','IGST')),
      cgst_paise        INTEGER NOT NULL DEFAULT 0,
      sgst_paise        INTEGER NOT NULL DEFAULT 0,
      igst_paise        INTEGER NOT NULL DEFAULT 0,
      tax_amount_paise  INTEGER NOT NULL DEFAULT 0,
      grand_total_paise INTEGER NOT NULL DEFAULT 0,
      shortage_flag     INTEGER NOT NULL DEFAULT 0,
      shortage_qty      INTEGER NOT NULL DEFAULT 0,
      notes             TEXT,
      created_by        INTEGER REFERENCES users(id),
      created_at        TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 12. Sales Order Line Items
    CREATE TABLE IF NOT EXISTS sales_order_items (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      so_id            INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      item_id          INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
      quantity         INTEGER NOT NULL CHECK (quantity > 0),
      unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),
      total_price_paise INTEGER NOT NULL
    );

    -- 13. Invoices (immutable once posted)
    CREATE TABLE IF NOT EXISTS invoices (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number    TEXT    NOT NULL UNIQUE,
      so_id             INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE RESTRICT,
      customer_id       INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      issue_date        TEXT    NOT NULL,
      due_date          TEXT    NOT NULL,
      subtotal_paise    INTEGER NOT NULL,
      tax_type          TEXT    CHECK (tax_type IN ('CGST_SGST','IGST')),
      cgst_paise        INTEGER NOT NULL DEFAULT 0,
      sgst_paise        INTEGER NOT NULL DEFAULT 0,
      igst_paise        INTEGER NOT NULL DEFAULT 0,
      tax_amount_paise  INTEGER NOT NULL,
      grand_total_paise INTEGER NOT NULL,
      seller_gstin      TEXT,
      buyer_gstin       TEXT,
      place_of_supply   TEXT,
      status            TEXT    NOT NULL DEFAULT 'UNPAID'
                         CHECK (status IN ('UNPAID','PARTIAL','PAID','CANCELLED')),
      notes             TEXT,
      created_at        TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 14. Invoice Line Items (frozen snapshot)
    CREATE TABLE IF NOT EXISTS invoice_items (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id          INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
      item_id             INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
      description         TEXT    NOT NULL,
      hsn_code            TEXT,
      quantity            INTEGER NOT NULL,
      unit_price_paise    INTEGER NOT NULL,
      taxable_value_paise INTEGER NOT NULL,
      gst_rate_bp         INTEGER NOT NULL,
      cgst_paise          INTEGER NOT NULL DEFAULT 0,
      sgst_paise          INTEGER NOT NULL DEFAULT 0,
      igst_paise          INTEGER NOT NULL DEFAULT 0,
      total_paise         INTEGER NOT NULL
    );

    -- 15. Payments (multiple partial payments per invoice)
    CREATE TABLE IF NOT EXISTS payments (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id      INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
      amount_paise    INTEGER NOT NULL CHECK (amount_paise > 0),
      payment_date    TEXT    NOT NULL,
      payment_method  TEXT    NOT NULL DEFAULT 'BANK_TRANSFER',
      reference_no    TEXT,
      notes           TEXT,
      created_by      INTEGER REFERENCES users(id),
      created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 16. Audit Logs
    CREATE TABLE IF NOT EXISTS audit_logs (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id      INTEGER REFERENCES users(id),
      action       TEXT    NOT NULL,
      entity_type  TEXT    NOT NULL,
      entity_id    INTEGER,
      before_state TEXT,
      after_state  TEXT,
      details      TEXT,
      created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- 17. Credit Notes (financial cancellations linked to invoices; never deletes invoices or payments)
    CREATE TABLE IF NOT EXISTS credit_notes (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      cn_number         TEXT    NOT NULL UNIQUE,
      invoice_id        INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
      customer_id       INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      issue_date        TEXT    NOT NULL,
      reason            TEXT    NOT NULL,
      subtotal_paise    INTEGER NOT NULL,
      tax_type          TEXT    CHECK (tax_type IN ('CGST_SGST','IGST')),
      cgst_paise        INTEGER NOT NULL DEFAULT 0,
      sgst_paise        INTEGER NOT NULL DEFAULT 0,
      igst_paise        INTEGER NOT NULL DEFAULT 0,
      tax_amount_paise  INTEGER NOT NULL,
      total_paise       INTEGER NOT NULL,
      is_full_cancel    INTEGER NOT NULL DEFAULT 1,
      created_by        INTEGER REFERENCES users(id),
      created_at        TEXT    NOT NULL DEFAULT (datetime('now'))
    );
  `);

  ensureMigrations();
}

/**
 * Idempotent column migrations for existing databases.
 */
function ensureMigrations() {
  const addColIfMissing = (table, column, definition) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some(c => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  // Sales order rejection metadata
  addColIfMissing('sales_orders', 'rejection_reason', 'TEXT');
  addColIfMissing('sales_orders', 'rejected_by', 'INTEGER REFERENCES users(id)');
  addColIfMissing('sales_orders', 'rejected_at', 'TEXT');

  // Invoice credit-note & cancellation metadata
  addColIfMissing('invoices', 'credited_paise', 'INTEGER NOT NULL DEFAULT 0');
  addColIfMissing('invoices', 'cancellation_reason', 'TEXT');
  addColIfMissing('invoices', 'cancelled_by', 'INTEGER REFERENCES users(id)');
  addColIfMissing('invoices', 'cancelled_at', 'TEXT');
}

// Apply schema on first load
initSchema();

/* ===================================================================
 * Transaction Helper
 * -------------------------------------------------------------------
 * DatabaseSync does NOT have db.transaction().  We use explicit SQL.
 * BEGIN IMMEDIATE acquires a write-lock up front, preventing
 * concurrent writes from interleaving (no double-dispatch, no
 * stock overdraw).
 * =================================================================== */
function runTransaction(fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// Attach helpers to the db instance
db.runTransaction = runTransaction;
db.initSchema = initSchema;

module.exports = db;
