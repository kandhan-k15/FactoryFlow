/**
 * Master Data Routes (src/routes/masterData.js)
 * ----------------------------------------------
 * CRUD for the four master entities:
 *   /api/items        — Raw, Packaging, Finished items (integer base-unit stock, cp costs)
 *   /api/boms         — Bill of Materials with per-batch base-unit quantities
 *   /api/work-centers — Manufacturing work centres
 *   /api/customers    — Customer profiles with GSTIN, state code, salesman link
 *
 * Uses the NEW 16-table schema (see database.js).
 * Money in centi-paise (cp), quantities in base units (g, mL, pcs, pkts).
 */

const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { authenticate, requireRole, logAudit } = require('../middleware/auth');
const fmt = require('../services/formatters');
const stock = require('../services/stockService');

// Helper: compute standard BOM material cost using integer centi-paise math
function computeBomMaterialCost(bomId, expectedOutput) {
  const lines = db.prepare(`
    SELECT bi.*, ci.sku as component_sku, ci.name as component_name,
           ci.category as component_category, ci.base_uom, ci.display_uom,
           ci.base_per_display, ci.unit_cost_cp, ci.current_stock as component_stock
    FROM bom_items bi
    JOIN items ci ON ci.id = bi.component_item_id
    WHERE bi.bom_id = ? ORDER BY bi.id
  `).all(bomId);

  let batchMaterialCostPaise = 0;
  const enrichedLines = lines.map(c => {
    const lineCostPaise = stock.calcConsumptionPaise(c.quantity, c.unit_cost_cp, c.base_per_display);
    batchMaterialCostPaise += lineCostPaise;
    return {
      ...c,
      display_qty: fmt.toDisplay(c.quantity, c.base_per_display),
      display_stock: fmt.toDisplay(c.component_stock, c.base_per_display),
      unit_cost_rupees: fmt.cpToRupees(c.unit_cost_cp),
      line_cost_paise: lineCostPaise,
      line_cost_rupees: fmt.paiseToRupees(lineCostPaise)
    };
  });

  const output = expectedOutput > 0 ? expectedOutput : 1;
  const unitMaterialCostCp = Math.round((batchMaterialCostPaise * 100) / output);

  return {
    components: enrichedLines,
    batch_material_cost_paise: batchMaterialCostPaise,
    batch_material_cost_rupees: fmt.paiseToRupees(batchMaterialCostPaise),
    unit_material_cost_cp: unitMaterialCostCp,
    unit_material_cost_rupees: fmt.cpToRupees(unitMaterialCostCp)
  };
}

// ═══════════════════════════════════════════════════════════════
// 1. ITEMS
// ═══════════════════════════════════════════════════════════════

// GET /api/items
router.get('/items', authenticate, (req, res) => {
  const { category, low_stock, search } = req.query;

  let sql = `
    SELECT i.*,
      (SELECT COUNT(*) FROM boms b WHERE b.item_id = i.id AND b.status = 'ACTIVE') as has_active_bom,
      (SELECT b.id FROM boms b WHERE b.item_id = i.id AND b.status = 'ACTIVE' ORDER BY b.id DESC LIMIT 1) as active_bom_id,
      (SELECT b.expected_output FROM boms b WHERE b.item_id = i.id AND b.status = 'ACTIVE' ORDER BY b.id DESC LIMIT 1) as active_bom_output
    FROM items i WHERE 1=1
  `;
  const params = [];

  if (category) { sql += ' AND i.category = ?'; params.push(category); }
  if (low_stock === 'true') { sql += ' AND i.current_stock <= i.reorder_level'; }
  if (search) { sql += ' AND (i.sku LIKE ? OR i.name LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
  sql += ' ORDER BY i.category, i.sku';

  const items = db.prepare(sql).all(...params);

  // Add display-friendly values and standard BOM material cost (distinct from actual batch production cost)
  const enriched = items.map(it => {
    let bomCost = null;
    if (it.category === 'FINISHED' && it.active_bom_id) {
      bomCost = computeBomMaterialCost(it.active_bom_id, it.active_bom_output);
    }
    return {
      ...it,
      display_stock: fmt.toDisplay(it.current_stock, it.base_per_display),
      display_cost_rupees: fmt.cpToRupees(it.unit_cost_cp),
      display_selling_rupees: fmt.paiseToRupees(it.selling_price_paise),
      standard_bom_batch_cost_paise: bomCost ? bomCost.batch_material_cost_paise : null,
      standard_bom_batch_cost_rupees: bomCost ? bomCost.batch_material_cost_rupees : null,
      standard_bom_unit_cost_cp: bomCost ? bomCost.unit_material_cost_cp : null,
      standard_bom_unit_cost_rupees: bomCost ? bomCost.unit_material_cost_rupees : null
    };
  });

  res.json({ items: enriched });
});

// GET /api/items/:id
router.get('/items/:id', authenticate, (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(req.params.id));
  if (!item) return res.status(404).json({ error: 'Item not found.' });

  let activeBom = null;
  if (item.category === 'FINISHED') {
    activeBom = db.prepare('SELECT * FROM boms WHERE item_id = ? AND status = ?').get(item.id, 'ACTIVE');
    if (activeBom) {
      activeBom.items = db.prepare(`
        SELECT bi.*, ci.sku, ci.name as component_name, ci.base_uom, ci.display_uom,
               ci.base_per_display, ci.unit_cost_cp
        FROM bom_items bi
        JOIN items ci ON ci.id = bi.component_item_id
        WHERE bi.bom_id = ?
      `).all(activeBom.id);
    }
  }

  const recentTransactions = db.prepare(`
    SELECT t.*, u.name as created_by_name
    FROM inventory_transactions t
    LEFT JOIN users u ON u.id = t.created_by
    WHERE t.item_id = ?
    ORDER BY t.created_at DESC, t.id DESC
    LIMIT 10
  `).all(item.id);

  res.json({ item, activeBom, recentTransactions });
});

// POST /api/items — create a new item (factory_admin only)
router.post('/items', authenticate, requireRole('factory_admin'), (req, res) => {
  const { sku, name, description, category, base_uom, display_uom, base_per_display,
          unit_cost_cp, selling_price_paise, current_stock, reorder_level, hsn_code, gst_rate_bp } = req.body;

  if (!sku || !name || !category) {
    return res.status(400).json({ error: 'sku, name, category required.' });
  }
  const validCategories = ['RAW', 'PACKAGING', 'FINISHED'];
  if (!validCategories.includes(category)) {
    return res.status(400).json({ error: `category must be one of: ${validCategories.join(', ')}` });
  }
  if (db.prepare('SELECT id FROM items WHERE sku = ?').get(sku.trim().toUpperCase())) {
    return res.status(400).json({ error: `SKU "${sku}" already exists.` });
  }

  const stock = Number(current_stock) || 0;
  const costCp = Number(unit_cost_cp) || 0;

  const result = db.prepare(`
    INSERT INTO items (sku,name,description,category,base_uom,display_uom,base_per_display,
                       unit_cost_cp,selling_price_paise,current_stock,reorder_level,hsn_code,gst_rate_bp)
    VALUES (?,?,?,?,?,?,?, ?,?,?,?,?,?)
  `).run(
    sku.trim().toUpperCase(), name.trim(), description || '', category,
    base_uom || 'pcs', display_uom || 'pcs', Number(base_per_display) || 1,
    costCp, Number(selling_price_paise) || 0, stock,
    Number(reorder_level) || 0, hsn_code || null, Number(gst_rate_bp) || 500
  );
  const id = Number(result.lastInsertRowid);

  // If opening stock provided, record ledger entry
  if (stock > 0) {
    db.prepare(`
      INSERT INTO inventory_transactions
        (item_id,type,quantity,unit_cost_cp,balance_after,reference_type,notes,created_by)
      VALUES (?,'OPENING_BALANCE',?,?,?,'MANUAL','Item creation opening stock',?)
    `).run(id, stock, costCp, stock, req.user.id);
  }

  logAudit(req.user.id, 'CREATE_ITEM', 'items', id, { sku, name, category });
  res.status(201).json({ message: 'Item created', item: { id, sku: sku.trim().toUpperCase(), name, category } });
});

// PUT /api/items/:id — update item master (factory_admin)
router.put('/items/:id', authenticate, requireRole('factory_admin'), (req, res) => {
  const itemId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!existing) return res.status(404).json({ error: 'Item not found.' });

  const { name, description, selling_price_paise, reorder_level, hsn_code, gst_rate_bp } = req.body;

  db.prepare(`
    UPDATE items SET
      name = COALESCE(?, name),
      description = COALESCE(?, description),
      selling_price_paise = COALESCE(?, selling_price_paise),
      reorder_level = COALESCE(?, reorder_level),
      hsn_code = COALESCE(?, hsn_code),
      gst_rate_bp = COALESCE(?, gst_rate_bp)
    WHERE id = ?
  `).run(
    name ? name.trim() : null, description !== undefined ? description : null,
    selling_price_paise !== undefined ? Number(selling_price_paise) : null,
    reorder_level !== undefined ? Number(reorder_level) : null,
    hsn_code || null, gst_rate_bp !== undefined ? Number(gst_rate_bp) : null,
    itemId
  );

  logAudit(req.user.id, 'UPDATE_ITEM', 'items', itemId, req.body);
  const updated = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  res.json({ message: 'Item updated', item: updated });
});

// ═══════════════════════════════════════════════════════════════
// 2. BOMS
// ═══════════════════════════════════════════════════════════════

// GET /api/boms
router.get('/boms', authenticate, (req, res) => {
  const boms = db.prepare(`
    SELECT b.*, fi.sku as finished_good_sku, fi.name as finished_good_name,
           fi.display_uom as finished_good_uom,
           fi.selling_price_paise as finished_good_selling_price_paise,
           COUNT(bi.id) as component_count
    FROM boms b
    JOIN items fi ON fi.id = b.item_id
    LEFT JOIN bom_items bi ON bi.bom_id = b.id
    GROUP BY b.id
    ORDER BY b.id DESC
  `).all();

  const enriched = boms.map(b => {
    const cost = computeBomMaterialCost(b.id, b.expected_output);
    return {
      ...b,
      finished_good_selling_price_rupees: fmt.paiseToRupees(b.finished_good_selling_price_paise || 0),
      standard_bom_batch_cost_paise: cost.batch_material_cost_paise,
      standard_bom_batch_cost_rupees: cost.batch_material_cost_rupees,
      standard_bom_unit_cost_cp: cost.unit_material_cost_cp,
      standard_bom_unit_cost_rupees: cost.unit_material_cost_rupees
    };
  });

  res.json({ boms: enriched });
});

// GET /api/boms/:id
router.get('/boms/:id', authenticate, (req, res) => {
  const bom = db.prepare(`
    SELECT b.*, fi.sku as finished_good_sku, fi.name as finished_good_name,
           fi.display_uom as finished_good_uom,
           fi.selling_price_paise as finished_good_selling_price_paise
    FROM boms b JOIN items fi ON fi.id = b.item_id WHERE b.id = ?
  `).get(Number(req.params.id));
  if (!bom) return res.status(404).json({ error: 'BOM not found.' });

  const cost = computeBomMaterialCost(bom.id, bom.expected_output);
  bom.components = cost.components;
  bom.finished_good_selling_price_rupees = fmt.paiseToRupees(bom.finished_good_selling_price_paise || 0);
  bom.standard_bom_batch_cost_paise = cost.batch_material_cost_paise;
  bom.standard_bom_batch_cost_rupees = cost.batch_material_cost_rupees;
  bom.standard_bom_unit_cost_cp = cost.unit_material_cost_cp;
  bom.standard_bom_unit_cost_rupees = cost.unit_material_cost_rupees;

  res.json({ bom });
});

// POST /api/boms
router.post('/boms', authenticate, requireRole('factory_admin', 'production_supervisor'), (req, res) => {
  const { bom_number, item_id, version, name, expected_output, notes, components } = req.body;

  if (!bom_number || !item_id || !name || !Array.isArray(components) || components.length === 0) {
    return res.status(400).json({ error: 'bom_number, item_id, name and ≥1 components required.' });
  }

  const fg = db.prepare('SELECT id FROM items WHERE id = ? AND category = ?').get(Number(item_id), 'FINISHED');
  if (!fg) return res.status(400).json({ error: 'item_id must reference a FINISHED item.' });

  if (db.prepare('SELECT id FROM boms WHERE bom_number = ?').get(bom_number.trim().toUpperCase())) {
    return res.status(400).json({ error: `BOM number "${bom_number}" already exists.` });
  }

  const result = db.prepare(`
    INSERT INTO boms (bom_number,item_id,version,name,expected_output,status,notes)
    VALUES (?,?,?,?,?,'ACTIVE',?)
  `).run(bom_number.trim().toUpperCase(), Number(item_id), version || 'v1.0',
         name.trim(), Number(expected_output) || 200, notes || '');
  const bomId = Number(result.lastInsertRowid);

  const ins = db.prepare('INSERT INTO bom_items (bom_id,component_item_id,quantity,notes) VALUES (?,?,?,?)');
  for (const c of components) {
    ins.run(bomId, Number(c.component_item_id), Number(c.quantity), c.notes || '');
  }

  logAudit(req.user.id, 'CREATE_BOM', 'boms', bomId, { bom_number, item_id, components: components.length });
  res.status(201).json({ message: 'BOM created', bom: { id: bomId, bom_number: bom_number.trim().toUpperCase() } });
});

// ═══════════════════════════════════════════════════════════════
// 3. WORK CENTRES
// ═══════════════════════════════════════════════════════════════

router.get('/work-centers', authenticate, (req, res) => {
  res.json({ workCenters: db.prepare('SELECT * FROM work_centers ORDER BY code').all() });
});

router.post('/work-centers', authenticate, requireRole('factory_admin'), (req, res) => {
  const { code, name, status } = req.body;
  if (!code || !name) return res.status(400).json({ error: 'code and name required.' });

  if (db.prepare('SELECT id FROM work_centers WHERE code = ?').get(code.trim().toUpperCase())) {
    return res.status(400).json({ error: `Work centre "${code}" already exists.` });
  }

  const result = db.prepare('INSERT INTO work_centers (code,name,status) VALUES (?,?,?)')
    .run(code.trim().toUpperCase(), name.trim(), status || 'ACTIVE');
  res.status(201).json({ message: 'Work centre created', workCenter: { id: Number(result.lastInsertRowid), code, name } });
});

// ═══════════════════════════════════════════════════════════════
// 4. CUSTOMERS
// ═══════════════════════════════════════════════════════════════

router.get('/customers', authenticate, (req, res) => {
  let sql = `
    SELECT c.*,
      u.name as salesman_name,
      (SELECT COUNT(*) FROM sales_orders so WHERE so.customer_id = c.id) as total_orders,
      (SELECT COALESCE(SUM(inv.grand_total_paise), 0) FROM invoices inv WHERE inv.customer_id = c.id) as total_invoiced_paise,
      (SELECT COALESCE(SUM(p.amount_paise), 0) FROM payments p JOIN invoices inv ON inv.id = p.invoice_id WHERE inv.customer_id = c.id) as total_paid_paise
    FROM customers c
    LEFT JOIN users u ON u.id = c.salesman_id
  `;
  const params = [];

  // Salesman can only see their own customers
  if (req.user.role === 'salesman') {
    sql += ' WHERE c.salesman_id = ?';
    params.push(req.user.id);
  }

  sql += ' ORDER BY c.name';
  const customers = db.prepare(sql).all(...params).map(c => ({
    ...c,
    total_invoiced_rupees: fmt.paiseToRupees(c.total_invoiced_paise),
    total_paid_rupees: fmt.paiseToRupees(c.total_paid_paise),
    outstanding_paise: c.total_invoiced_paise - c.total_paid_paise,
    outstanding_rupees: fmt.paiseToRupees(c.total_invoiced_paise - c.total_paid_paise)
  }));
  res.json({ customers });
});

router.get('/customers/:id', authenticate, (req, res) => {
  const c = db.prepare('SELECT c.*, u.name as salesman_name FROM customers c LEFT JOIN users u ON u.id = c.salesman_id WHERE c.id = ?')
    .get(Number(req.params.id));
  if (!c) return res.status(404).json({ error: 'Customer not found.' });

  // Salesman restriction
  if (req.user.role === 'salesman' && c.salesman_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only view your own customers.' });
  }

  res.json({ customer: c });
});

router.post('/customers', authenticate, requireRole('factory_admin', 'salesman'), (req, res) => {
  const { code, name, email, phone, address, gstin, state_code, customer_type, salesman_id, payment_terms } = req.body;
  if (!code || !name) return res.status(400).json({ error: 'code and name required.' });

  if (db.prepare('SELECT id FROM customers WHERE code = ?').get(code.trim().toUpperCase())) {
    return res.status(400).json({ error: `Customer code "${code}" already exists.` });
  }

  // Salesman can only assign themselves
  const assignedSalesman = req.user.role === 'salesman' ? req.user.id : (salesman_id || null);

  const result = db.prepare(`
    INSERT INTO customers (code,name,email,phone,address,gstin,state_code,customer_type,salesman_id,payment_terms)
    VALUES (?,?,?,?,?,?,?,?,?,?)
  `).run(
    code.trim().toUpperCase(), name.trim(), email || null, phone || null, address || null,
    gstin || null, state_code || null, customer_type || 'retailer',
    assignedSalesman, payment_terms || 'Net 30'
  );

  res.status(201).json({
    message: 'Customer created',
    customer: { id: Number(result.lastInsertRowid), code: code.trim().toUpperCase(), name }
  });
});

module.exports = router;
