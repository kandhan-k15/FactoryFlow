/**
 * Production Routes (src/routes/production.js)
 * ----------------------------------------------
 * Work-order lifecycle: DRAFT → CONFIRMED → IN_PROGRESS → COMPLETED
 *
 * Endpoints:
 *   GET  /work-orders            — List all work orders
 *   GET  /work-orders/:id        — Single work order with materials
 *   POST /work-orders            — Create (explode BOM)
 *   POST /work-orders/:id/confirm     — Confirm order
 *   POST /work-orders/:id/issue       — Issue materials (actual quantities)
 *   POST /work-orders/:id/complete    — Complete, receive FG, record costs & yields
 *
 * Uses stockService.move() inside db.runTransaction() for every stock change.
 *
 * Production yield  = completed_qty / target_qty            (188/200 = 94%)
 * Packaging yield   = completed_qty / (completed + damaged) (188/194 = 96.91%)
 * Variance          = (completed − target) / target × 100   (−6%)
 */

const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { authenticate, requireRole, logAudit } = require('../middleware/auth');
const stockService = require('../services/stockService');
const fmt = require('../services/formatters');

// ── GET /api/production/work-orders ─────────────────────────────
router.get('/work-orders', authenticate, (req, res) => {
  const { status } = req.query;
  let sql = `
    SELECT wo.*, fi.sku as item_sku, fi.name as item_name, fi.display_uom as item_uom,
           b.bom_number, wc.code as work_center_code, wc.name as work_center_name,
           u.name as created_by_name
    FROM work_orders wo
    JOIN items fi ON fi.id = wo.item_id
    JOIN boms b ON b.id = wo.bom_id
    LEFT JOIN work_centers wc ON wc.id = wo.work_center_id
    LEFT JOIN users u ON u.id = wo.created_by
    WHERE 1=1
  `;
  const params = [];
  if (status) { sql += ' AND wo.status = ?'; params.push(status); }
  sql += ' ORDER BY wo.id DESC';

  res.json({ workOrders: db.prepare(sql).all(...params) });
});

// ── GET /api/production/work-orders/:id ─────────────────────────
router.get('/work-orders/:id', authenticate, (req, res) => {
  const woId = Number(req.params.id);
  const wo = db.prepare(`
    SELECT wo.*, fi.sku as item_sku, fi.name as item_name, fi.display_uom as item_uom,
           fi.current_stock as finished_good_stock,
           b.bom_number, b.expected_output, b.version as bom_version,
           wc.code as work_center_code, wc.name as work_center_name,
           u.name as created_by_name
    FROM work_orders wo
    JOIN items fi ON fi.id = wo.item_id
    JOIN boms b ON b.id = wo.bom_id
    LEFT JOIN work_centers wc ON wc.id = wo.work_center_id
    LEFT JOIN users u ON u.id = wo.created_by
    WHERE wo.id = ?
  `).get(woId);

  if (!wo) return res.status(404).json({ error: 'Work order not found.' });

  wo.materials = db.prepare(`
    SELECT wom.*, ci.sku as component_sku, ci.name as component_name,
           ci.base_uom, ci.display_uom, ci.base_per_display,
           ci.current_stock as component_stock, ci.unit_cost_cp as current_unit_cost_cp,
           (wom.required_qty - wom.issued_qty) as pending_qty
    FROM work_order_materials wom
    JOIN items ci ON ci.id = wom.component_item_id
    WHERE wom.wo_id = ? ORDER BY wom.id
  `).all(woId);

  res.json({ workOrder: wo });
});

// ── POST /api/production/work-orders ────────────────────────────
router.post('/work-orders', authenticate, requireRole('factory_admin', 'production_supervisor'), (req, res) => {
  const { item_id, bom_id, work_center_id, target_qty, planned_start, notes } = req.body;

  if (!item_id || !target_qty || Number(target_qty) <= 0) {
    return res.status(400).json({ error: 'item_id and positive target_qty required.' });
  }

  const fg = db.prepare("SELECT id FROM items WHERE id = ? AND category = 'FINISHED'").get(Number(item_id));
  if (!fg) return res.status(400).json({ error: 'item_id must be a FINISHED good.' });

  // Find BOM
  let bom;
  if (bom_id) {
    bom = db.prepare('SELECT * FROM boms WHERE id = ? AND item_id = ?').get(Number(bom_id), Number(item_id));
  } else {
    bom = db.prepare("SELECT * FROM boms WHERE item_id = ? AND status = 'ACTIVE'").get(Number(item_id));
  }
  if (!bom) return res.status(400).json({ error: 'No active BOM found for this product.' });

  const bomComponents = db.prepare('SELECT * FROM bom_items WHERE bom_id = ?').all(bom.id);
  if (bomComponents.length === 0) {
    return res.status(400).json({ error: 'BOM has no components.' });
  }

  const targetQty = Number(target_qty);
  const woNumber = fmt.generateDocNumber('WO', 'work_orders', db);

  const result = db.runTransaction(() => {
    const woResult = db.prepare(`
      INSERT INTO work_orders
        (wo_number,item_id,bom_id,work_center_id,target_qty,status,planned_start,created_by)
      VALUES (?,?,?,?,?,'DRAFT',?,?)
    `).run(woNumber, Number(item_id), bom.id, work_center_id ? Number(work_center_id) : null,
           targetQty, planned_start || null, req.user.id);
    const woId = Number(woResult.lastInsertRowid);

    // Explode BOM — quantities are per-batch, scale by (target / expected_output) if needed
    // For simplicity with single-batch runs, use BOM quantities directly when target matches expected
    const scale = targetQty / bom.expected_output;
    const insWom = db.prepare(
      'INSERT INTO work_order_materials (wo_id,component_item_id,required_qty,unit_cost_cp) VALUES (?,?,?,?)'
    );
    for (const c of bomComponents) {
      const compItem = db.prepare('SELECT unit_cost_cp FROM items WHERE id = ?').get(c.component_item_id);
      const reqQty = Math.round(c.quantity * scale);
      insWom.run(woId, c.component_item_id, reqQty, compItem ? compItem.unit_cost_cp : 0);
    }
    return { woId };
  });

  logAudit(req.user.id, 'CREATE_WORK_ORDER', 'work_orders', result.woId, { wo_number: woNumber, target_qty: targetQty });
  res.status(201).json({
    message: `Work Order ${woNumber} created (DRAFT)`,
    workOrder: { id: result.woId, wo_number: woNumber, target_qty: targetQty, status: 'DRAFT' }
  });
});

// ── POST /work-orders/:id/confirm ───────────────────────────────
router.post('/work-orders/:id/confirm', authenticate, requireRole('factory_admin', 'production_supervisor'), (req, res) => {
  const wo = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(req.params.id));
  if (!wo) return res.status(404).json({ error: 'Work order not found.' });
  if (wo.status !== 'DRAFT') return res.status(400).json({ error: `Cannot confirm from "${wo.status}".` });

  db.prepare("UPDATE work_orders SET status = 'CONFIRMED' WHERE id = ?").run(wo.id);
  logAudit(req.user.id, 'CONFIRM_WO', 'work_orders', wo.id, { wo_number: wo.wo_number });
  res.json({ message: `${wo.wo_number} confirmed.` });
});

// ── POST /work-orders/:id/issue ─────────────────────────────────
// Issue materials with actual quantities (may differ from BOM standard).
// Body: { materials: [{ component_item_id, issued_qty }] }
// If no body, issues exactly the required_qty from the BOM explosion.
router.post('/work-orders/:id/issue', authenticate, requireRole('factory_admin', 'production_supervisor'), (req, res) => {
  const woId = Number(req.params.id);
  const wo = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(woId);
  if (!wo) return res.status(404).json({ error: 'Work order not found.' });
  if (wo.status !== 'CONFIRMED' && wo.status !== 'DRAFT') {
    return res.status(400).json({ error: `Cannot issue materials from "${wo.status}".` });
  }

  const womRows = db.prepare(`
    SELECT wom.*, ci.sku, ci.current_stock, ci.unit_cost_cp, ci.base_per_display
    FROM work_order_materials wom
    JOIN items ci ON ci.id = wom.component_item_id
    WHERE wom.wo_id = ?
  `).all(woId);

  // Build issue map from request body (optional overrides)
  const overrides = {};
  if (req.body.materials && Array.isArray(req.body.materials)) {
    for (const m of req.body.materials) {
      overrides[Number(m.component_item_id)] = Number(m.issued_qty);
    }
  }

  // Calculate actual issue quantities
  const issues = womRows.map(wom => {
    const issueQty = overrides[wom.component_item_id] !== undefined
      ? overrides[wom.component_item_id]
      : (wom.required_qty - wom.issued_qty);
    return { ...wom, issueQty };
  }).filter(w => w.issueQty > 0);

  // Pre-check stock
  const shortages = issues.filter(w => w.current_stock < w.issueQty);
  if (shortages.length > 0) {
    return res.status(400).json({
      error: 'Insufficient stock',
      shortages: shortages.map(s => ({
        sku: s.sku, need: s.issueQty, have: s.current_stock
      }))
    });
  }

  const result = db.runTransaction(() => {
    let totalMaterialCostPaise = 0;

    for (const w of issues) {
      // Use current WAC for cost
      const item = db.prepare('SELECT unit_cost_cp, base_per_display FROM items WHERE id = ?').get(w.component_item_id);

      stockService.move({
        itemId: w.component_item_id, type: 'PROD_ISSUE', qty: -w.issueQty,
        unitCostCp: item.unit_cost_cp, refType: 'WORK_ORDER', refId: woId,
        notes: `Issued to ${wo.wo_number}`, userId: req.user.id
      });

      // Update work_order_materials with actual issued qty and cost snapshot
      db.prepare('UPDATE work_order_materials SET issued_qty = ?, unit_cost_cp = ? WHERE id = ?')
        .run(w.issued_qty + w.issueQty, item.unit_cost_cp, w.id);

      // Calculate cost for this material
      const costPaise = stockService.calcConsumptionPaise(w.issueQty, item.unit_cost_cp, item.base_per_display);
      totalMaterialCostPaise += costPaise;
    }

    db.prepare(`
      UPDATE work_orders
      SET status = 'IN_PROGRESS', actual_start = datetime('now'),
          total_material_cost_paise = ?
      WHERE id = ?
    `).run(totalMaterialCostPaise, woId);

    return { totalMaterialCostPaise };
  });

  logAudit(req.user.id, 'ISSUE_MATERIALS', 'work_orders', woId, {
    wo_number: wo.wo_number, material_cost_paise: result.totalMaterialCostPaise
  });

  res.json({
    message: `Materials issued for ${wo.wo_number}. Status: IN_PROGRESS.`,
    material_cost_paise: result.totalMaterialCostPaise,
    material_cost_rupees: fmt.paiseToRupees(result.totalMaterialCostPaise)
  });
});

// ── POST /work-orders/:id/complete ──────────────────────────────
// Body: { completed_qty, damaged_pouches, cartons_used, labour_cost_paise, overhead_cost_paise, variance_notes }
router.post('/work-orders/:id/complete', authenticate, requireRole('factory_admin', 'production_supervisor'), (req, res) => {
  const woId = Number(req.params.id);
  const wo = db.prepare(`
    SELECT wo.*, fi.current_stock, fi.sku as item_sku, fi.base_per_display, fi.unit_cost_cp as old_fg_cost_cp
    FROM work_orders wo JOIN items fi ON fi.id = wo.item_id WHERE wo.id = ?
  `).get(woId);

  if (!wo) return res.status(404).json({ error: 'Work order not found.' });
  if (wo.status !== 'IN_PROGRESS') {
    return res.status(400).json({ error: `Only IN_PROGRESS orders can be completed. Current: ${wo.status}` });
  }

  const completedQty = Number(req.body.completed_qty) || 0;
  const damagedPouches = Number(req.body.damaged_pouches) || 0;
  const cartonsUsed = Number(req.body.cartons_used) || 0;
  const labourPaise = Number(req.body.labour_cost_paise) || 0;
  const overheadPaise = Number(req.body.overhead_cost_paise) || 0;
  const varianceNotes = req.body.variance_notes || '';

  if (completedQty <= 0) {
    return res.status(400).json({ error: 'completed_qty must be positive.' });
  }

  const result = db.runTransaction(() => {
    const materialCostPaise = wo.total_material_cost_paise || 0;
    const totalProductionCostPaise = materialCostPaise + labourPaise + overheadPaise;

    // Yields:
    //   Production yield = completed / target            (94%)
    //   Packaging yield  = completed / (completed + damaged)  (96.91%)
    const prodYield = wo.target_qty > 0 ? Number(((completedQty / wo.target_qty) * 100).toFixed(2)) : 0;
    const pkgYield = (completedQty + damagedPouches) > 0
      ? Number(((completedQty / (completedQty + damagedPouches)) * 100).toFixed(2))
      : 100;

    // Unit cost of produced FG (centi-paise per packet)
    // cost_cp_per_pkt = totalProductionCostPaise × 100 / completedQty
    // But since FG base_per_display = 1, unit_cost_cp = cost_paise × 100 (paise → cp)
    const unitCostCp = Math.round((totalProductionCostPaise * 100) / completedQty);

    // Receive finished goods
    stockService.move({
      itemId: wo.item_id, type: 'PROD_RECEIPT', qty: completedQty,
      unitCostCp, refType: 'WORK_ORDER', refId: woId,
      notes: `${wo.wo_number}: ${completedQty} good packets produced`,
      userId: req.user.id
    });

    // Update FG item cost (WAC with existing stock)
    stockService.calculateWAC(
      wo.item_id, wo.current_stock, wo.old_fg_cost_cp, completedQty, unitCostCp
    );

    // Update work order
    db.prepare(`
      UPDATE work_orders SET
        status = 'COMPLETED', completed_qty = ?, damaged_pouches = ?, cartons_used = ?,
        labour_cost_paise = ?, overhead_cost_paise = ?,
        total_production_cost_paise = ?,
        production_yield_pct = ?, packaging_yield_pct = ?,
        actual_end = datetime('now'), variance_notes = ?
      WHERE id = ?
    `).run(completedQty, damagedPouches, cartonsUsed, labourPaise, overheadPaise,
           totalProductionCostPaise, prodYield, pkgYield, varianceNotes, woId);

    return {
      materialCostPaise, labourPaise, overheadPaise, totalProductionCostPaise,
      unitCostCp, prodYield, pkgYield
    };
  });

  logAudit(req.user.id, 'COMPLETE_WORK_ORDER', 'work_orders', woId, {
    wo_number: wo.wo_number, completed: completedQty, damaged: damagedPouches,
    total_cost_paise: result.totalProductionCostPaise
  });

  res.json({
    message: `${wo.wo_number} COMPLETED. ${completedQty} ${wo.item_sku} received.`,
    summary: {
      wo_number: wo.wo_number,
      completed_qty: completedQty,
      damaged_pouches: damagedPouches,
      cartons_used: cartonsUsed,
      material_cost_paise: result.materialCostPaise,
      labour_cost_paise: result.labourPaise,
      overhead_cost_paise: result.overheadPaise,
      total_production_cost_paise: result.totalProductionCostPaise,
      total_production_cost_rupees: fmt.paiseToRupees(result.totalProductionCostPaise),
      unit_cost_cp: result.unitCostCp,
      unit_cost_rupees: fmt.cpToRupees(result.unitCostCp),
      production_yield_pct: result.prodYield,
      packaging_yield_pct: result.pkgYield
    }
  });
});

module.exports = router;
