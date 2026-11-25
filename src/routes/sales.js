/**
 * Sales & Invoicing Routes (src/routes/sales.js)
 * ------------------------------------------------
 * Order-to-Cash flow: DRAFT → APPROVED → INVOICED → DISPATCHED
 *
 * Endpoints:
 *   GET  /orders          — List sales orders
 *   GET  /orders/:id      — Single order with line items
 *   POST /orders          — Create order (salesman for own customers)
 *   POST /orders/:id/approve   — Approve (factory_admin checks ATP)
 *   POST /orders/:id/invoice   — Generate invoice (factory_admin)
 *   POST /orders/:id/dispatch  — Dispatch & deduct FG stock
 *   GET  /invoices        — List invoices
 *   GET  /invoices/:id    — Single invoice with frozen line items
 *   POST /invoices/:id/payment — Record partial/full payment
 *
 * Money: paise (subtotal, tax, grand_total).  GST via formatters.calculateGST().
 */

const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { authenticate, requireRole, logAudit, SELLER_GSTIN, SELLER_STATE } = require('../middleware/auth');
const stockService = require('../services/stockService');
const fmt = require('../services/formatters');

// ═══════════════════════════════════════════════════════════════
// 1. SALES ORDERS
// ═══════════════════════════════════════════════════════════════

// ── GET /api/sales/orders ───────────────────────────────────────
router.get('/orders', authenticate, (req, res) => {
  const { status, customer_id } = req.query;

  let sql = `
    SELECT so.*,
      c.code as customer_code, c.name as customer_name, c.state_code as customer_state,
      (SELECT COUNT(*) FROM sales_order_items soi WHERE soi.so_id = so.id) as item_count,
      (SELECT inv.invoice_number FROM invoices inv WHERE inv.so_id = so.id LIMIT 1) as invoice_number,
      u.name as created_by_name
    FROM sales_orders so
    JOIN customers c ON c.id = so.customer_id
    LEFT JOIN users u ON u.id = so.created_by
    WHERE 1=1
  `;
  const params = [];

  if (status)      { sql += ' AND so.status = ?';      params.push(status); }
  if (customer_id) { sql += ' AND so.customer_id = ?';  params.push(Number(customer_id)); }

  // Salesman sees only their customers' orders
  if (req.user.role === 'salesman') {
    sql += ' AND c.salesman_id = ?';
    params.push(req.user.id);
  }

  sql += ' ORDER BY so.id DESC';
  res.json({ salesOrders: db.prepare(sql).all(...params) });
});

// ── GET /api/sales/orders/:id ───────────────────────────────────
router.get('/orders/:id', authenticate, (req, res) => {
  const soId = Number(req.params.id);
  const so = db.prepare(`
    SELECT so.*, c.code as customer_code, c.name as customer_name,
      c.email as customer_email, c.phone as customer_phone, c.address as customer_address,
      c.gstin as customer_gstin, c.state_code as customer_state,
      c.payment_terms as customer_payment_terms,
      u.name as created_by_name
    FROM sales_orders so
    JOIN customers c ON c.id = so.customer_id
    LEFT JOIN users u ON u.id = so.created_by
    WHERE so.id = ?
  `).get(soId);

  if (!so) return res.status(404).json({ error: 'Sales order not found.' });

  so.items = db.prepare(`
    SELECT soi.*, i.sku as item_sku, i.name as item_name, i.display_uom,
           i.current_stock as current_inventory, i.hsn_code, i.gst_rate_bp
    FROM sales_order_items soi
    JOIN items i ON i.id = soi.item_id
    WHERE soi.so_id = ?
  `).all(soId);

  so.invoice = db.prepare('SELECT * FROM invoices WHERE so_id = ?').get(soId) || null;

  if (so.invoice) {
    so.invoice.payments = db.prepare(
      'SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date'
    ).all(so.invoice.id);

    const totalPaid = so.invoice.payments.reduce((s, p) => s + p.amount_paise, 0);
    so.invoice.total_paid_paise = totalPaid;
    so.invoice.outstanding_paise = so.invoice.grand_total_paise - totalPaid;
  }

  res.json({ salesOrder: so });
});

// ── POST /api/sales/orders ──────────────────────────────────────
// Body: { customer_id, items: [{ item_id, quantity, unit_price_paise }] }
// Salesman can only create for their assigned customers.
router.post('/orders', authenticate, requireRole('factory_admin', 'salesman'), (req, res) => {
  const { customer_id, items, notes } = req.body;

  if (!customer_id || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'customer_id and ≥1 items required.' });
  }

  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(customer_id));
  if (!customer) return res.status(404).json({ error: 'Customer not found.' });

  // Salesman restriction: can only sell to own customers
  if (req.user.role === 'salesman' && customer.salesman_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only create orders for your assigned customers.' });
  }

  // Validate & compute
  let subtotalPaise = 0;
  const processed = [];

  for (const line of items) {
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(line.item_id));
    if (!item) return res.status(404).json({ error: `Item ${line.item_id} not found.` });

    const qty = Number(line.quantity);
    if (!qty || qty <= 0) return res.status(400).json({ error: `Invalid quantity for ${item.sku}.` });

    const unitPricePaise = line.unit_price_paise !== undefined ? Number(line.unit_price_paise) : item.selling_price_paise;
    const totalPricePaise = qty * unitPricePaise;
    subtotalPaise += totalPricePaise;

    processed.push({ item_id: item.id, quantity: qty, unit_price_paise: unitPricePaise, total_price_paise: totalPricePaise });
  }

  // GST
  const gstRateBp = db.prepare('SELECT gst_rate_bp FROM items WHERE id = ?').get(processed[0].item_id).gst_rate_bp;
  const gst = fmt.calculateGST(subtotalPaise, SELLER_STATE, customer.state_code || SELLER_STATE, gstRateBp);

  const grandTotalPaise = subtotalPaise + gst.totalTax;
  const soNumber = fmt.generateDocNumber('SO', 'sales_orders', db);

  // Check shortage
  let shortageFl = 0, shortageQty = 0;
  for (const p of processed) {
    const stock = db.prepare('SELECT current_stock FROM items WHERE id = ?').get(p.item_id);
    if (stock.current_stock < p.quantity) {
      shortageFl = 1;
      shortageQty += (p.quantity - stock.current_stock);
    }
  }

  const result = db.runTransaction(() => {
    const soResult = db.prepare(`
      INSERT INTO sales_orders
        (so_number,customer_id,order_date,status,subtotal_paise,
         tax_type,cgst_paise,sgst_paise,igst_paise,tax_amount_paise,grand_total_paise,
         shortage_flag,shortage_qty,notes,created_by)
      VALUES (?,?,datetime('now'),'DRAFT', ?,?,?,?,?,?,?, ?,?,?,?)
    `).run(soNumber, customer.id, subtotalPaise,
           gst.taxType, gst.cgst, gst.sgst, gst.igst, gst.totalTax, grandTotalPaise,
           shortageFl, shortageQty, notes || '', req.user.id);
    const soId = Number(soResult.lastInsertRowid);

    const insItem = db.prepare(
      'INSERT INTO sales_order_items (so_id,item_id,quantity,unit_price_paise,total_price_paise) VALUES (?,?,?,?,?)'
    );
    for (const p of processed) {
      insItem.run(soId, p.item_id, p.quantity, p.unit_price_paise, p.total_price_paise);
    }
    return { soId };
  });

  logAudit(req.user.id, 'CREATE_SALES_ORDER', 'sales_orders', result.soId, { so_number: soNumber });

  res.status(201).json({
    message: `${soNumber} created (DRAFT)${shortageFl ? ' ⚠ STOCK SHORTAGE' : ''}`,
    salesOrder: {
      id: result.soId, so_number: soNumber, status: 'DRAFT',
      subtotal_paise: subtotalPaise, tax: gst, grand_total_paise: grandTotalPaise,
      shortage_flag: shortageFl, shortage_qty: shortageQty
    }
  });
});

// ── POST /orders/:id/approve ────────────────────────────────────
router.post('/orders/:id/approve', authenticate, requireRole('factory_admin'), (req, res) => {
  const so = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(Number(req.params.id));
  if (!so) return res.status(404).json({ error: 'Sales order not found.' });
  if (so.status !== 'DRAFT') return res.status(400).json({ error: `Cannot approve from "${so.status}".` });

  // ATP check
  const items = db.prepare('SELECT soi.*, i.sku, i.current_stock FROM sales_order_items soi JOIN items i ON i.id = soi.item_id WHERE soi.so_id = ?').all(so.id);
  const shortages = items.filter(i => i.current_stock < i.quantity);

  // Allow approval even with shortage (flag it)
  db.prepare("UPDATE sales_orders SET status = 'APPROVED', shortage_flag = ?, shortage_qty = ? WHERE id = ?")
    .run(shortages.length > 0 ? 1 : 0, shortages.reduce((s, i) => s + (i.quantity - i.current_stock), 0), so.id);

  logAudit(req.user.id, 'APPROVE_SO', 'sales_orders', so.id, { so_number: so.so_number });
  res.json({
    message: `${so.so_number} approved.${shortages.length > 0 ? ' ⚠ Stock shortage flagged.' : ''}`,
    shortages: shortages.map(s => ({ sku: s.sku, need: s.quantity, have: s.current_stock }))
  });
});

// ── POST /orders/:id/invoice ────────────────────────────────────
router.post('/orders/:id/invoice', authenticate, requireRole('factory_admin'), (req, res) => {
  const so = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(Number(req.params.id));
  if (!so) return res.status(404).json({ error: 'Sales order not found.' });
  if (so.status !== 'APPROVED' && so.status !== 'DISPATCHED') {
    return res.status(400).json({ error: `Cannot invoice from "${so.status}". Must be APPROVED or DISPATCHED.` });
  }

  if (db.prepare('SELECT id FROM invoices WHERE so_id = ?').get(so.id)) {
    return res.status(400).json({ error: 'Invoice already exists for this order.' });
  }

  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(so.customer_id);
  const invNumber = fmt.generateDocNumber('INV', 'invoices', db);

  // Parse payment terms for due date
  const daysMatch = (customer.payment_terms || 'Net 30').match(/\d+/);
  const paymentDays = daysMatch ? Number(daysMatch[0]) : 30;
  const issueDate = new Date().toISOString().slice(0, 10);
  const dueDate = new Date(Date.now() + paymentDays * 86400000).toISOString().slice(0, 10);

  const result = db.runTransaction(() => {
    const invResult = db.prepare(`
      INSERT INTO invoices
        (invoice_number,so_id,customer_id,issue_date,due_date,
         subtotal_paise,tax_type,cgst_paise,sgst_paise,igst_paise,tax_amount_paise,grand_total_paise,
         seller_gstin,buyer_gstin,place_of_supply,status,notes)
      VALUES (?,?,?,?,?, ?,?,?,?,?,?,?, ?,?,?,'UNPAID',?)
    `).run(invNumber, so.id, so.customer_id, issueDate, dueDate,
           so.subtotal_paise, so.tax_type, so.cgst_paise, so.sgst_paise, so.igst_paise,
           so.tax_amount_paise, so.grand_total_paise,
           SELLER_GSTIN, customer.gstin || '', customer.state_code || SELLER_STATE,
           `Generated from ${so.so_number}`);
    const invId = Number(invResult.lastInsertRowid);

    // Freeze line items into invoice_items
    const soItems = db.prepare(`
      SELECT soi.*, i.name, i.hsn_code, i.gst_rate_bp
      FROM sales_order_items soi JOIN items i ON i.id = soi.item_id WHERE soi.so_id = ?
    `).all(so.id);

    const insII = db.prepare(`
      INSERT INTO invoice_items
        (invoice_id,item_id,description,hsn_code,quantity,unit_price_paise,taxable_value_paise,
         gst_rate_bp,cgst_paise,sgst_paise,igst_paise,total_paise)
      VALUES (?,?,?,?,?,?,?, ?,?,?,?,?)
    `);

    for (const si of soItems) {
      const lineGst = fmt.calculateGST(si.total_price_paise, SELLER_STATE, customer.state_code || SELLER_STATE, si.gst_rate_bp);
      insII.run(invId, si.item_id, si.item_name || si.name, si.hsn_code || '',
                si.quantity, si.unit_price_paise, si.total_price_paise,
                si.gst_rate_bp, lineGst.cgst, lineGst.sgst, lineGst.igst,
                si.total_price_paise + lineGst.totalTax);
    }

    // Update SO status to INVOICED (only if not already dispatched)
    if (so.status === 'APPROVED') {
      db.prepare("UPDATE sales_orders SET status = 'INVOICED' WHERE id = ?").run(so.id);
    }

    return { invId, invNumber };
  });

  logAudit(req.user.id, 'GENERATE_INVOICE', 'invoices', result.invId, { invoice_number: result.invNumber });

  res.status(201).json({
    message: `Invoice ${result.invNumber} generated (₹${fmt.paiseToRupees(so.grand_total_paise)})`,
    invoice: { id: result.invId, invoice_number: result.invNumber, grand_total_paise: so.grand_total_paise, due_date: dueDate }
  });
});

// ── POST /orders/:id/dispatch ───────────────────────────────────
router.post('/orders/:id/dispatch', authenticate, requireRole('factory_admin'), (req, res) => {
  const so = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(Number(req.params.id));
  if (!so) return res.status(404).json({ error: 'Sales order not found.' });
  if (so.status !== 'APPROVED' && so.status !== 'INVOICED') {
    return res.status(400).json({ error: `Cannot dispatch from "${so.status}". Must be APPROVED or INVOICED.` });
  }

  const soItems = db.prepare(`
    SELECT soi.*, i.sku, i.current_stock, i.unit_cost_cp, i.base_per_display
    FROM sales_order_items soi JOIN items i ON i.id = soi.item_id WHERE soi.so_id = ?
  `).all(so.id);

  // Check availability
  const shortages = soItems.filter(i => i.current_stock < i.quantity);
  if (shortages.length > 0) {
    return res.status(400).json({
      error: 'Insufficient stock for dispatch',
      shortages: shortages.map(s => ({ sku: s.sku, need: s.quantity, have: s.current_stock }))
    });
  }

  db.runTransaction(() => {
    for (const si of soItems) {
      stockService.move({
        itemId: si.item_id, type: 'SALES_DISPATCH', qty: -si.quantity,
        unitCostCp: si.unit_cost_cp, refType: 'SALES_ORDER', refId: so.id,
        notes: `Dispatched for ${so.so_number}`, userId: req.user.id
      });
    }
    db.prepare("UPDATE sales_orders SET status = 'DISPATCHED' WHERE id = ?").run(so.id);
  });

  logAudit(req.user.id, 'DISPATCH_SO', 'sales_orders', so.id, { so_number: so.so_number });
  res.json({ message: `${so.so_number} dispatched. Stock deducted.`, status: 'DISPATCHED' });
});

// ═══════════════════════════════════════════════════════════════
// 2. INVOICES
// ═══════════════════════════════════════════════════════════════

router.get('/invoices', authenticate, (req, res) => {
  const { status, customer_id } = req.query;
  let sql = `
    SELECT inv.*, c.code as customer_code, c.name as customer_name, so.so_number
    FROM invoices inv
    JOIN customers c ON c.id = inv.customer_id
    JOIN sales_orders so ON so.id = inv.so_id
    WHERE 1=1
  `;
  const params = [];
  if (status)      { sql += ' AND inv.status = ?';      params.push(status); }
  if (customer_id) { sql += ' AND inv.customer_id = ?';  params.push(Number(customer_id)); }
  sql += ' ORDER BY inv.id DESC';

  const invoices = db.prepare(sql).all(...params);

  // Enrich with payment totals
  for (const inv of invoices) {
    const paid = db.prepare('SELECT COALESCE(SUM(amount_paise),0) as t FROM payments WHERE invoice_id = ?').get(inv.id);
    inv.total_paid_paise = paid.t;
    inv.outstanding_paise = inv.grand_total_paise - paid.t;
  }

  res.json({ invoices });
});

router.get('/invoices/:id', authenticate, (req, res) => {
  const inv = db.prepare(`
    SELECT inv.*, c.code as customer_code, c.name as customer_name,
      c.email as customer_email, c.phone as customer_phone, c.address as customer_address,
      c.gstin as customer_gstin, so.so_number, so.order_date
    FROM invoices inv
    JOIN customers c ON c.id = inv.customer_id
    JOIN sales_orders so ON so.id = inv.so_id
    WHERE inv.id = ?
  `).get(Number(req.params.id));

  if (!inv) return res.status(404).json({ error: 'Invoice not found.' });

  inv.line_items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(inv.id);
  inv.payments = db.prepare('SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date').all(inv.id);

  const totalPaid = inv.payments.reduce((s, p) => s + p.amount_paise, 0);
  inv.total_paid_paise = totalPaid;
  inv.outstanding_paise = inv.grand_total_paise - totalPaid;

  res.json({ invoice: inv });
});

// ── POST /invoices/:id/payment ──────────────────────────────────
// Body: { amount_paise, payment_method, reference_no, notes }
router.post('/invoices/:id/payment', authenticate, requireRole('factory_admin'), (req, res) => {
  const invId = Number(req.params.id);
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invId);
  if (!inv) return res.status(404).json({ error: 'Invoice not found.' });
  if (inv.status === 'PAID') return res.status(400).json({ error: 'Invoice already fully paid.' });
  if (inv.status === 'CANCELLED') return res.status(400).json({ error: 'Cannot pay a cancelled invoice.' });

  const amountPaise = Number(req.body.amount_paise);
  if (!amountPaise || amountPaise <= 0) {
    return res.status(400).json({ error: 'Positive amount_paise required.' });
  }

  const result = db.runTransaction(() => {
    db.prepare(`
      INSERT INTO payments (invoice_id,amount_paise,payment_date,payment_method,reference_no,notes,created_by)
      VALUES (?,?,datetime('now'),?,?,?,?)
    `).run(invId, amountPaise, req.body.payment_method || 'BANK_TRANSFER',
           req.body.reference_no || null, req.body.notes || '', req.user.id);

    // Derive invoice status
    const totalPaid = db.prepare('SELECT COALESCE(SUM(amount_paise),0) as t FROM payments WHERE invoice_id = ?').get(invId).t;
    const newStatus = totalPaid >= inv.grand_total_paise ? 'PAID' : 'PARTIAL';

    db.prepare('UPDATE invoices SET status = ? WHERE id = ?').run(newStatus, invId);

    return { totalPaid, newStatus };
  });

  logAudit(req.user.id, 'RECORD_PAYMENT', 'invoices', invId, {
    invoice_number: inv.invoice_number, amount_paise: amountPaise, new_status: result.newStatus
  });

  res.json({
    message: `Payment of ₹${fmt.paiseToRupees(amountPaise)} recorded. Status: ${result.newStatus}`,
    total_paid_paise: result.totalPaid,
    outstanding_paise: inv.grand_total_paise - result.totalPaid,
    status: result.newStatus
  });
});

module.exports = router;
