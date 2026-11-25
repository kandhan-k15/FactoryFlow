/**
 * Inventory Routes (src/routes/inventory.js)
 * -------------------------------------------
 * All stock changes go through stockService.move() inside db.runTransaction().
 *
 * Endpoints:
 *   GET  /summary     — Inventory valuation summary (integer cp math)
 *   GET  /ledger      — Full transaction ledger
 *   POST /purchase    — Purchase receipt + WAC recalculation
 *   POST /adjustment  — Manual stock adjustment
 *
 * Money: centi-paise (cp).  Quantities: base units (g, mL, pcs, pkts).
 */

const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { authenticate, requireRole, logAudit } = require('../middleware/auth');
const stock = require('../services/stockService');
const fmt = require('../services/formatters');

// ── GET /api/inventory/summary ──────────────────────────────────
router.get('/summary', authenticate, (req, res) => {
  const items = db.prepare(`
    SELECT id, sku, name, category, base_uom, display_uom, base_per_display,
           unit_cost_cp, selling_price_paise, current_stock, reorder_level
    FROM items ORDER BY category, sku
  `).all();

  let totalValuationPaise = 0;
  const enriched = items.map(it => {
    // Valuation in paise = (current_stock × unit_cost_cp) / (base_per_display × 100)
    const valPaise = stock.calcConsumptionPaise(it.current_stock, it.unit_cost_cp, it.base_per_display);
    totalValuationPaise += valPaise;
    return {
      ...it,
      display_stock: fmt.toDisplay(it.current_stock, it.base_per_display),
      display_cost_rupees: fmt.cpToRupees(it.unit_cost_cp),
      valuation_paise: valPaise,
      valuation_rupees: fmt.paiseToRupees(valPaise),
      is_low_stock: it.current_stock <= it.reorder_level ? 1 : 0
    };
  });

  const byCategory = {};
  for (const it of enriched) {
    if (!byCategory[it.category]) byCategory[it.category] = { count: 0, valuation_paise: 0 };
    byCategory[it.category].count++;
    byCategory[it.category].valuation_paise += it.valuation_paise;
  }

  res.json({
    total_valuation_paise: totalValuationPaise,
    total_valuation_rupees: fmt.paiseToRupees(totalValuationPaise),
    by_category: byCategory,
    low_stock_count: enriched.filter(i => i.is_low_stock).length,
    items: enriched
  });
});

// ── GET /api/inventory/ledger ───────────────────────────────────
router.get('/ledger', authenticate, (req, res) => {
  const { item_id, type, limit } = req.query;

  let sql = `
    SELECT t.*, i.sku as item_sku, i.name as item_name, i.category as item_category,
           i.base_uom, i.display_uom, i.base_per_display,
           u.name as created_by_name
    FROM inventory_transactions t
    JOIN items i ON i.id = t.item_id
    LEFT JOIN users u ON u.id = t.created_by
    WHERE 1=1
  `;
  const params = [];

  if (item_id) { sql += ' AND t.item_id = ?'; params.push(Number(item_id)); }
  if (type)    { sql += ' AND t.type = ?';    params.push(type); }
  sql += ' ORDER BY t.created_at DESC, t.id DESC';
  sql += ` LIMIT ?`;
  params.push(Number(limit) || 100);

  res.json({ transactions: db.prepare(sql).all(...params) });
});

// ── POST /api/inventory/purchase ────────────────────────────────
// Records a purchase receipt:
//   1. Creates a purchase record
//   2. Adds stock via stockService.move()
//   3. Recalculates WAC via stockService.calculateWAC()
//
// Body: { item_id, quantity_display, unit_cost_rupees, supplier_name, notes }
// quantity_display is in display units (e.g. 60 for 60 kg)
// unit_cost_rupees is in rupees (e.g. 45 for ₹45/kg)
router.post('/purchase', authenticate, requireRole('factory_admin'), (req, res) => {
  const { item_id, quantity_display, unit_cost_rupees, supplier_name, notes } = req.body;

  if (!item_id || !quantity_display || Number(quantity_display) <= 0) {
    return res.status(400).json({ error: 'item_id and positive quantity_display required.' });
  }

  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(item_id));
  if (!item) return res.status(404).json({ error: 'Item not found.' });

  const qtyDisplay = Number(quantity_display);
  const qtyBase = fmt.toBase(qtyDisplay, item.base_per_display);
  const costRupees = Number(unit_cost_rupees) || fmt.cpToRupees(item.unit_cost_cp);
  const purchaseCostCp = Math.round(costRupees * 10000); // rupees → centi-paise

  const poNumber = fmt.generateDocNumber('PO', 'purchases', db);

  const result = db.runTransaction(() => {
    const oldStock = item.current_stock;
    const oldCostCp = item.unit_cost_cp;

    // 1. Record purchase
    const poResult = db.prepare(`
      INSERT INTO purchases (po_number,item_id,supplier_name,quantity,unit_cost_cp,total_cost_paise,status,received_date,notes,created_by)
      VALUES (?,?,?,?,?,?,'RECEIVED',datetime('now'),?,?)
    `).run(
      poNumber, item.id, supplier_name || 'Direct Purchase', qtyBase, purchaseCostCp,
      stock.calcConsumptionPaise(qtyBase, purchaseCostCp, item.base_per_display),
      notes || '', req.user.id
    );
    const poId = Number(poResult.lastInsertRowid);

    // 2. Move stock (creates ledger entry)
    const moveResult = stock.move({
      itemId: item.id, type: 'PURCHASE_RECEIPT', qty: qtyBase,
      unitCostCp: purchaseCostCp, refType: 'PURCHASE', refId: poId,
      notes: `${poNumber}: ${qtyDisplay} ${item.display_uom} @ ₹${costRupees}/${item.display_uom}`,
      userId: req.user.id
    });

    // 3. Recalculate WAC
    const newWac = stock.calculateWAC(item.id, oldStock, oldCostCp, qtyBase, purchaseCostCp);

    return { poId, poNumber, newBalance: moveResult.newBalance, newWac };
  });

  logAudit(req.user.id, 'PURCHASE_RECEIPT', 'purchases', result.poId, {
    po_number: result.poNumber, item_sku: item.sku, qty: qtyBase
  });

  res.status(201).json({
    message: `${result.poNumber}: Received ${qtyDisplay} ${item.display_uom} of ${item.sku}`,
    purchase: {
      po_number: result.poNumber,
      new_stock_base: result.newBalance,
      new_stock_display: fmt.toDisplay(result.newBalance, item.base_per_display),
      new_wac_cp: result.newWac,
      new_wac_rupees: fmt.cpToRupees(result.newWac)
    }
  });
});

// ── POST /api/inventory/adjustment ──────────────────────────────
router.post('/adjustment', authenticate, requireRole('factory_admin'), (req, res) => {
  const { item_id, qty_base, reason } = req.body;

  if (!item_id || qty_base === undefined || qty_base === 0) {
    return res.status(400).json({ error: 'item_id and non-zero qty_base required (+increase, −decrease).' });
  }

  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(item_id));
  if (!item) return res.status(404).json({ error: 'Item not found.' });

  const qty = Number(qty_base);

  const result = db.runTransaction(() => {
    return stock.move({
      itemId: item.id, type: 'ADJUSTMENT', qty,
      unitCostCp: item.unit_cost_cp, refType: 'MANUAL',
      notes: reason || 'Stock adjustment', userId: req.user.id
    });
  });

  logAudit(req.user.id, 'STOCK_ADJUSTMENT', 'items', item.id, {
    sku: item.sku, adjustment: qty, new_balance: result.newBalance
  });

  res.json({
    message: `Adjusted ${item.sku} by ${qty > 0 ? '+' : ''}${qty} ${item.base_uom}. New balance: ${result.newBalance}`,
    item: { id: item.id, sku: item.sku, current_stock: result.newBalance }
  });
});

module.exports = router;
