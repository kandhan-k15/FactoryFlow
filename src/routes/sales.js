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
      c.gstin as customer_gstin,
      (SELECT COUNT(*) FROM sales_order_items soi WHERE soi.so_id = so.id) as item_count,
      (SELECT inv.invoice_number FROM invoices inv WHERE inv.so_id = so.id LIMIT 1) as invoice_number,
      u.name as created_by_name,
      ru.name as rejected_by_name
    FROM sales_orders so
    JOIN customers c ON c.id = so.customer_id
    LEFT JOIN users u ON u.id = so.created_by
    LEFT JOIN users ru ON ru.id = so.rejected_by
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
  const orders = db.prepare(sql).all(...params).map(so => ({
    ...so,
    subtotal_rupees: fmt.paiseToRupees(so.subtotal_paise),
    cgst_rupees: fmt.paiseToRupees(so.cgst_paise),
    sgst_rupees: fmt.paiseToRupees(so.sgst_paise),
    igst_rupees: fmt.paiseToRupees(so.igst_paise),
    tax_rupees: fmt.paiseToRupees(so.tax_amount_paise),
    grand_total_rupees: fmt.paiseToRupees(so.grand_total_paise)
  }));
  res.json({ salesOrders: orders });
});

// ── GET /api/sales/orders/:id ───────────────────────────────────
router.get('/orders/:id', authenticate, (req, res) => {
  const soId = Number(req.params.id);
  const so = db.prepare(`
    SELECT so.*, c.code as customer_code, c.name as customer_name,
      c.email as customer_email, c.phone as customer_phone, c.address as customer_address,
      c.gstin as customer_gstin, c.state_code as customer_state,
      c.payment_terms as customer_payment_terms,
      u.name as created_by_name,
      ru.name as rejected_by_name
    FROM sales_orders so
    JOIN customers c ON c.id = so.customer_id
    LEFT JOIN users u ON u.id = so.created_by
    LEFT JOIN users ru ON ru.id = so.rejected_by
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
    so.invoice.credit_notes = db.prepare(
      'SELECT cn.*, u.name as created_by_name FROM credit_notes cn LEFT JOIN users u ON u.id = cn.created_by WHERE cn.invoice_id = ? ORDER BY cn.id'
    ).all(so.invoice.id);

    const totalPaid = so.invoice.payments.reduce((s, p) => s + p.amount_paise, 0);
    const totalCredited = so.invoice.credited_paise || 0;
    const netInvoice = so.invoice.grand_total_paise - totalCredited;
    so.invoice.total_paid_paise = totalPaid;
    so.invoice.credited_paise = totalCredited;
    so.invoice.net_invoice_paise = netInvoice;
    so.invoice.outstanding_paise = Math.max(0, netInvoice - totalPaid);
    so.invoice.customer_credit_paise = Math.max(0, totalPaid - netInvoice);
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
    message: `${soNumber} created (DRAFT)${shortageFl ? ' - STOCK SHORTAGE' : ''}`,
    salesOrder: {
      id: result.soId, so_number: soNumber, status: 'DRAFT',
      subtotal_paise: subtotalPaise, tax: gst, grand_total_paise: grandTotalPaise,
      shortage_flag: shortageFl, shortage_qty: shortageQty
    }
  });
});

// ── PUT /api/sales/orders/:id ───────────────────────────────────
// Admin-only edit of quantities/prices BEFORE approval (DRAFT only).
// Body: { items: [{ item_id, quantity, unit_price_paise }], notes }
router.put('/orders/:id', authenticate, requireRole('factory_admin'), (req, res) => {
  const soId = Number(req.params.id);
  const so = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(soId);
  if (!so) return res.status(404).json({ error: 'Sales order not found.' });
  if (so.status !== 'DRAFT') {
    return res.status(400).json({ error: `Cannot edit order in "${so.status}" status. Only DRAFT orders can be edited before approval.` });
  }

  const { items, notes } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'At least 1 line item is required.' });
  }

  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(so.customer_id);
  if (!customer) return res.status(404).json({ error: 'Customer not found.' });

  const oldItems = db.prepare('SELECT item_id, quantity, unit_price_paise, total_price_paise FROM sales_order_items WHERE so_id = ?').all(soId);
  const beforeState = {
    subtotal_paise: so.subtotal_paise,
    tax_amount_paise: so.tax_amount_paise,
    grand_total_paise: so.grand_total_paise,
    items: oldItems
  };

  let subtotalPaise = 0;
  const processed = [];
  for (const line of items) {
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(line.item_id));
    if (!item) return res.status(404).json({ error: `Item ${line.item_id} not found.` });

    const qty = Number(line.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      return res.status(400).json({ error: `Positive quantity required for ${item.sku}.` });
    }

    const unitPricePaise = line.unit_price_paise !== undefined ? Number(line.unit_price_paise) : item.selling_price_paise;
    if (!Number.isFinite(unitPricePaise) || unitPricePaise < 0) {
      return res.status(400).json({ error: `Valid unit_price_paise required for ${item.sku}.` });
    }

    const roundedUnitPaise = Math.round(unitPricePaise);
    const totalPricePaise = Math.round(qty * roundedUnitPaise);
    subtotalPaise += totalPricePaise;
    processed.push({ item_id: item.id, quantity: qty, unit_price_paise: roundedUnitPaise, total_price_paise: totalPricePaise });
  }

  const gstRateBp = db.prepare('SELECT gst_rate_bp FROM items WHERE id = ?').get(processed[0].item_id).gst_rate_bp;
  const gst = fmt.calculateGST(subtotalPaise, SELLER_STATE, customer.state_code || SELLER_STATE, gstRateBp);
  const grandTotalPaise = subtotalPaise + gst.totalTax;

  let shortageFl = 0, shortageQty = 0;
  for (const p of processed) {
    const stock = db.prepare('SELECT current_stock FROM items WHERE id = ?').get(p.item_id);
    if (stock.current_stock < p.quantity) {
      shortageFl = 1;
      shortageQty += (p.quantity - stock.current_stock);
    }
  }

  db.runTransaction(() => {
    db.prepare('DELETE FROM sales_order_items WHERE so_id = ?').run(soId);
    const insItem = db.prepare(
      'INSERT INTO sales_order_items (so_id,item_id,quantity,unit_price_paise,total_price_paise) VALUES (?,?,?,?,?)'
    );
    for (const p of processed) {
      insItem.run(soId, p.item_id, p.quantity, p.unit_price_paise, p.total_price_paise);
    }
    db.prepare(`
      UPDATE sales_orders
      SET subtotal_paise = ?, tax_type = ?, cgst_paise = ?, sgst_paise = ?, igst_paise = ?,
          tax_amount_paise = ?, grand_total_paise = ?, shortage_flag = ?, shortage_qty = ?,
          notes = COALESCE(?, notes)
      WHERE id = ?
    `).run(
      subtotalPaise, gst.taxType, gst.cgst, gst.sgst, gst.igst,
      gst.totalTax, grandTotalPaise, shortageFl, shortageQty,
      notes !== undefined ? notes : null, soId
    );
  });

  const afterState = {
    subtotal_paise: subtotalPaise,
    tax_amount_paise: gst.totalTax,
    grand_total_paise: grandTotalPaise,
    items: processed
  };
  logAudit(req.user.id, 'EDIT_SALES_ORDER', 'sales_orders', soId, { so_number: so.so_number }, beforeState, afterState);

  res.json({
    message: `${so.so_number} updated (DRAFT)${shortageFl ? ' - STOCK SHORTAGE' : ''}`,
    salesOrder: {
      id: soId,
      so_number: so.so_number,
      status: 'DRAFT',
      subtotal_paise: subtotalPaise,
      subtotal_rupees: fmt.paiseToRupees(subtotalPaise),
      tax: gst,
      tax_rupees: fmt.paiseToRupees(gst.totalTax),
      grand_total_paise: grandTotalPaise,
      grand_total_rupees: fmt.paiseToRupees(grandTotalPaise),
      shortage_flag: shortageFl,
      shortage_qty: shortageQty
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
    message: `${so.so_number} approved.${shortages.length > 0 ? ' Stock shortage flagged.' : ''}`,
    shortages: shortages.map(s => ({ sku: s.sku, need: s.quantity, have: s.current_stock }))
  });
});

// ── POST /orders/:id/reject ─────────────────────────────────────
// Rejects a DRAFT sales order (factory_admin or owner only).
// Preserves order record & history; sets status = CANCELLED.
router.post('/orders/:id/reject', authenticate, requireRole('factory_admin'), (req, res) => {
  const soId = Number(req.params.id);
  if (!Number.isInteger(soId) || soId <= 0) {
    return res.status(400).json({ error: 'Invalid sales order ID.' });
  }

  const so = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(soId);
  if (!so) return res.status(404).json({ error: 'Sales order not found.' });

  if (so.status === 'CANCELLED') {
    return res.status(400).json({ error: 'Sales order is already rejected/cancelled.' });
  }
  if (so.status !== 'DRAFT') {
    return res.status(400).json({ error: `Cannot reject order in "${so.status}" status. Only DRAFT orders can be rejected.` });
  }

  const reason = String(req.body?.reason || '').trim();
  if (!reason) {
    return res.status(400).json({ error: 'Rejection reason is required.' });
  }

  const rejectedAt = new Date().toISOString();
  db.runTransaction(() => {
    db.prepare(`
      UPDATE sales_orders
      SET status = 'CANCELLED', rejection_reason = ?, rejected_by = ?, rejected_at = ?
      WHERE id = ?
    `).run(reason, req.user.id, rejectedAt, soId);
  });

  logAudit(
    req.user.id,
    'REJECT_SO',
    'sales_orders',
    soId,
    { so_number: so.so_number, reason },
    { status: so.status, rejection_reason: so.rejection_reason || null },
    { status: 'CANCELLED', rejection_reason: reason, rejected_by: req.user.id, rejected_at: rejectedAt }
  );

  res.json({
    message: `${so.so_number} rejected (CANCELLED).`,
    salesOrder: {
      id: soId,
      so_number: so.so_number,
      status: 'CANCELLED',
      rejection_reason: reason,
      rejected_by: req.user.id,
      rejected_by_name: req.user.name,
      rejected_at: rejectedAt
    }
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
    SELECT inv.*, c.code as customer_code, c.name as customer_name,
           c.gstin as customer_gstin, c.state_code as customer_state, so.so_number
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

  // Enrich with payment totals, credit notes, and rupee display helpers
  for (const inv of invoices) {
    const paid = db.prepare('SELECT COALESCE(SUM(amount_paise),0) as t FROM payments WHERE invoice_id = ?').get(inv.id);
    const creditNotes = db.prepare(`
      SELECT cn.*, u.name as created_by_name
      FROM credit_notes cn LEFT JOIN users u ON u.id = cn.created_by
      WHERE cn.invoice_id = ? ORDER BY cn.id
    `).all(inv.id);
    const creditedPaise = inv.credited_paise || 0;
    const netInvoicePaise = inv.grand_total_paise - creditedPaise;
    const outstandingPaise = Math.max(0, netInvoicePaise - paid.t);
    const customerCreditPaise = Math.max(0, paid.t - netInvoicePaise);

    inv.credit_notes = creditNotes;
    inv.credited_paise = creditedPaise;
    inv.credited_rupees = fmt.paiseToRupees(creditedPaise);
    inv.net_invoice_paise = netInvoicePaise;
    inv.net_invoice_rupees = fmt.paiseToRupees(netInvoicePaise);
    inv.total_paid_paise = paid.t;
    inv.outstanding_paise = outstandingPaise;
    inv.customer_credit_paise = customerCreditPaise;
    inv.customer_credit_rupees = fmt.paiseToRupees(customerCreditPaise);
    inv.subtotal_rupees = fmt.paiseToRupees(inv.subtotal_paise);
    inv.cgst_rupees = fmt.paiseToRupees(inv.cgst_paise);
    inv.sgst_rupees = fmt.paiseToRupees(inv.sgst_paise);
    inv.igst_rupees = fmt.paiseToRupees(inv.igst_paise);
    inv.tax_rupees = fmt.paiseToRupees(inv.tax_amount_paise);
    inv.grand_total_rupees = fmt.paiseToRupees(inv.grand_total_paise);
    inv.total_paid_rupees = fmt.paiseToRupees(paid.t);
    inv.outstanding_rupees = fmt.paiseToRupees(outstandingPaise);
  }

  res.json({ invoices });
});

router.get('/invoices/:id', authenticate, (req, res) => {
  const inv = db.prepare(`
    SELECT inv.*, c.code as customer_code, c.name as customer_name,
      c.email as customer_email, c.phone as customer_phone, c.address as customer_address,
      c.gstin as customer_gstin, c.state_code as customer_state, so.so_number, so.order_date,
      cu.name as cancelled_by_name
    FROM invoices inv
    JOIN customers c ON c.id = inv.customer_id
    JOIN sales_orders so ON so.id = inv.so_id
    LEFT JOIN users cu ON cu.id = inv.cancelled_by
    WHERE inv.id = ?
  `).get(Number(req.params.id));

  if (!inv) return res.status(404).json({ error: 'Invoice not found.' });

  inv.line_items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(inv.id);
  inv.payments = db.prepare('SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date').all(inv.id);
  inv.credit_notes = db.prepare(`
    SELECT cn.*, u.name as created_by_name
    FROM credit_notes cn LEFT JOIN users u ON u.id = cn.created_by
    WHERE cn.invoice_id = ? ORDER BY cn.id
  `).all(inv.id);

  const totalPaid = inv.payments.reduce((s, p) => s + p.amount_paise, 0);
  const creditedPaise = inv.credited_paise || 0;
  const netInvoicePaise = inv.grand_total_paise - creditedPaise;
  const outstandingPaise = Math.max(0, netInvoicePaise - totalPaid);
  const customerCreditPaise = Math.max(0, totalPaid - netInvoicePaise);

  inv.credited_paise = creditedPaise;
  inv.credited_rupees = fmt.paiseToRupees(creditedPaise);
  inv.net_invoice_paise = netInvoicePaise;
  inv.net_invoice_rupees = fmt.paiseToRupees(netInvoicePaise);
  inv.total_paid_paise = totalPaid;
  inv.outstanding_paise = outstandingPaise;
  inv.customer_credit_paise = customerCreditPaise;
  inv.customer_credit_rupees = fmt.paiseToRupees(customerCreditPaise);
  inv.subtotal_rupees = fmt.paiseToRupees(inv.subtotal_paise);
  inv.cgst_rupees = fmt.paiseToRupees(inv.cgst_paise);
  inv.sgst_rupees = fmt.paiseToRupees(inv.sgst_paise);
  inv.igst_rupees = fmt.paiseToRupees(inv.igst_paise);
  inv.tax_rupees = fmt.paiseToRupees(inv.tax_amount_paise);
  inv.grand_total_rupees = fmt.paiseToRupees(inv.grand_total_paise);
  inv.total_paid_rupees = fmt.paiseToRupees(totalPaid);
  inv.outstanding_rupees = fmt.paiseToRupees(outstandingPaise);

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

  const netInvoicePaise = inv.grand_total_paise - (inv.credited_paise || 0);

  const result = db.runTransaction(() => {
    db.prepare(`
      INSERT INTO payments (invoice_id,amount_paise,payment_date,payment_method,reference_no,notes,created_by)
      VALUES (?,?,datetime('now'),?,?,?,?)
    `).run(invId, amountPaise, req.body.payment_method || 'BANK_TRANSFER',
           req.body.reference_no || null, req.body.notes || '', req.user.id);

    // Derive invoice status against net invoice amount (after any credit notes)
    const totalPaid = db.prepare('SELECT COALESCE(SUM(amount_paise),0) as t FROM payments WHERE invoice_id = ?').get(invId).t;
    const newStatus = totalPaid >= netInvoicePaise ? 'PAID' : 'PARTIAL';

    db.prepare('UPDATE invoices SET status = ? WHERE id = ?').run(newStatus, invId);

    return { totalPaid, newStatus };
  });

  logAudit(req.user.id, 'RECORD_PAYMENT', 'invoices', invId, {
    invoice_number: inv.invoice_number, amount_paise: amountPaise, new_status: result.newStatus
  });

  res.json({
    message: `Payment of ₹${fmt.paiseToRupees(amountPaise)} recorded. Status: ${result.newStatus}`,
    total_paid_paise: result.totalPaid,
    outstanding_paise: Math.max(0, netInvoicePaise - result.totalPaid),
    status: result.newStatus
  });
});

// ── POST /invoices/:id/cancel ───────────────────────────────────
// Issues a full or partial Credit Note against an invoice (factory_admin or owner).
// Safeguards:
//   - Never deletes the original invoice or payments
//   - Never automatically restocks finished goods
//   - Preserves resulting customer credit/refund balance if payments exceed net invoice
router.post('/invoices/:id/cancel', authenticate, requireRole('factory_admin'), (req, res) => {
  const invId = Number(req.params.id);
  if (!Number.isInteger(invId) || invId <= 0) {
    return res.status(400).json({ error: 'Invalid invoice ID.' });
  }

  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invId);
  if (!inv) return res.status(404).json({ error: 'Invoice not found.' });

  const existingCredited = inv.credited_paise || 0;
  const remainingCreditable = inv.grand_total_paise - existingCredited;
  if (inv.status === 'CANCELLED' || remainingCreditable <= 0) {
    return res.status(400).json({ error: 'Invoice is already fully cancelled.' });
  }

  const reason = String(req.body?.reason || '').trim();
  if (!reason) {
    return res.status(400).json({ error: 'Cancellation reason is required.' });
  }

  let cnTotalPaise;
  if (req.body?.amount_paise !== undefined && req.body?.amount_paise !== null && req.body?.amount_paise !== '') {
    cnTotalPaise = Number(req.body.amount_paise);
    if (!Number.isInteger(cnTotalPaise) || cnTotalPaise <= 0 || cnTotalPaise > remainingCreditable) {
      return res.status(400).json({
        error: `amount_paise must be a positive integer <= remaining invoice amount (${remainingCreditable} paise).`
      });
    }
  } else {
    cnTotalPaise = remainingCreditable;
  }

  // Exact integer-paise GST breakdown matching original invoice tax structure
  let cnSubtotal, cnCgst = 0, cnSgst = 0, cnIgst = 0, cnTax;
  if (cnTotalPaise === inv.grand_total_paise && existingCredited === 0) {
    cnSubtotal = inv.subtotal_paise;
    cnCgst = inv.cgst_paise;
    cnSgst = inv.sgst_paise;
    cnIgst = inv.igst_paise;
    cnTax = inv.tax_amount_paise;
  } else {
    cnSubtotal = Math.round((cnTotalPaise * inv.subtotal_paise) / inv.grand_total_paise);
    cnTax = cnTotalPaise - cnSubtotal;
    if (inv.tax_type === 'CGST_SGST') {
      cnCgst = Math.floor(cnTax / 2);
      cnSgst = cnTax - cnCgst;
    } else {
      cnIgst = cnTax;
    }
  }

  const isFullCancel = (existingCredited + cnTotalPaise) >= inv.grand_total_paise ? 1 : 0;
  const issueDate = new Date().toISOString().slice(0, 10);
  const cancelledAt = new Date().toISOString();

  const txResult = db.runTransaction(() => {
    const cnNumber = fmt.generateDocNumber('CN', 'credit_notes', db);
    const cnIns = db.prepare(`
      INSERT INTO credit_notes
        (cn_number, invoice_id, customer_id, issue_date, reason,
         subtotal_paise, tax_type, cgst_paise, sgst_paise, igst_paise,
         tax_amount_paise, total_paise, is_full_cancel, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cnNumber, invId, inv.customer_id, issueDate, reason,
      cnSubtotal, inv.tax_type, cnCgst, cnSgst, cnIgst,
      cnTax, cnTotalPaise, isFullCancel, req.user.id
    );

    const newCreditedPaise = existingCredited + cnTotalPaise;
    const netInvoicePaise = inv.grand_total_paise - newCreditedPaise;
    const totalPaidPaise = db.prepare('SELECT COALESCE(SUM(amount_paise),0) as t FROM payments WHERE invoice_id = ?').get(invId).t;

    let newStatus;
    if (isFullCancel) {
      newStatus = 'CANCELLED';
    } else if (totalPaidPaise >= netInvoicePaise) {
      newStatus = 'PAID';
    } else if (totalPaidPaise > 0) {
      newStatus = 'PARTIAL';
    } else {
      newStatus = 'UNPAID';
    }

    db.prepare(`
      UPDATE invoices
      SET credited_paise = ?, status = ?, cancellation_reason = ?, cancelled_by = ?, cancelled_at = ?
      WHERE id = ?
    `).run(newCreditedPaise, newStatus, reason, req.user.id, cancelledAt, invId);

    const newOutstandingPaise = Math.max(0, netInvoicePaise - totalPaidPaise);
    const customerCreditPaise = Math.max(0, totalPaidPaise - netInvoicePaise);

    return {
      cnId: Number(cnIns.lastInsertRowid),
      cnNumber,
      newCreditedPaise,
      netInvoicePaise,
      totalPaidPaise,
      newOutstandingPaise,
      customerCreditPaise,
      newStatus
    };
  });

  logAudit(
    req.user.id,
    'ISSUE_CREDIT_NOTE',
    'invoices',
    invId,
    {
      invoice_number: inv.invoice_number,
      cn_number: txResult.cnNumber,
      reason,
      total_paise: cnTotalPaise,
      customer_credit_paise: txResult.customerCreditPaise
    },
    { status: inv.status, credited_paise: existingCredited },
    { status: txResult.newStatus, credited_paise: txResult.newCreditedPaise, cn_number: txResult.cnNumber }
  );

  res.status(201).json({
    message: `Credit Note ${txResult.cnNumber} issued against ${inv.invoice_number} (₹${fmt.paiseToRupees(cnTotalPaise)}).`,
    creditNote: {
      id: txResult.cnId,
      cn_number: txResult.cnNumber,
      invoice_id: invId,
      invoice_number: inv.invoice_number,
      issue_date: issueDate,
      reason,
      subtotal_paise: cnSubtotal,
      tax_type: inv.tax_type,
      cgst_paise: cnCgst,
      sgst_paise: cnSgst,
      igst_paise: cnIgst,
      tax_amount_paise: cnTax,
      total_paise: cnTotalPaise,
      total_rupees: fmt.paiseToRupees(cnTotalPaise),
      is_full_cancel: isFullCancel,
      created_by: req.user.id,
      created_by_name: req.user.name
    },
    invoice: {
      id: invId,
      invoice_number: inv.invoice_number,
      status: txResult.newStatus,
      grand_total_paise: inv.grand_total_paise,
      credited_paise: txResult.newCreditedPaise,
      net_invoice_paise: txResult.netInvoicePaise,
      total_paid_paise: txResult.totalPaidPaise,
      outstanding_paise: txResult.newOutstandingPaise,
      customer_credit_paise: txResult.customerCreditPaise,
      customer_credit_rupees: fmt.paiseToRupees(txResult.customerCreditPaise)
    }
  });
});

module.exports = router;
