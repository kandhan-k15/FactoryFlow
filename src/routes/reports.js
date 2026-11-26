/**
 * Reports & Analytics Routes (src/routes/reports.js)
 * ---------------------------------------------------
 * All queries use integer paise/cp columns from the new schema.
 *
 * Endpoints:
 *   GET /dashboard              — Executive KPI dashboard
 *   GET /production             — Production yield & costing report
 *   GET /inventory-valuation    — Item-by-item stock valuation
 *   GET /stock-ledger           — Full inventory transaction ledger
 *   GET /sales-register         — Sales order register
 *   GET /gst-summary            — GST summary for filing
 *   GET /customer-outstanding   — Customer outstanding with ageing
 *   GET /purchase-register      — Purchase register
 *   GET /profitability          — Revenue vs COGS
 *   GET /audit-trail            — Full audit log
 */

const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { authenticate } = require('../middleware/auth');
const fmt = require('../services/formatters');
const stockService = require('../services/stockService');

// ── Dashboard KPIs ──────────────────────────────────────────────
router.get('/dashboard', authenticate, (req, res) => {
  const revenue = db.prepare(`
    SELECT
      COALESCE(SUM(grand_total_paise - credited_paise), 0) as total_invoiced,
      COALESCE(SUM(CASE WHEN status = 'PAID' THEN grand_total_paise - credited_paise ELSE 0 END), 0) as total_collected,
      COUNT(id) as total_invoices
    FROM invoices
  `).get();

  const totalPaid = db.prepare('SELECT COALESCE(SUM(amount_paise),0) as t FROM payments').get().t;

  const invBalances = db.prepare(`
    SELECT inv.grand_total_paise - inv.credited_paise as net_paise,
           COALESCE((SELECT SUM(p.amount_paise) FROM payments p WHERE p.invoice_id = inv.id), 0) as paid_paise
    FROM invoices inv
  `).all();
  let totalOutstandingPaise = 0;
  for (const row of invBalances) {
    totalOutstandingPaise += Math.max(0, row.net_paise - row.paid_paise);
  }

  const inventory = db.prepare(`
    SELECT COUNT(id) as total_skus,
      (SELECT COUNT(*) FROM items WHERE current_stock <= reorder_level) as low_stock_count
    FROM items
  `).get();

  // Inventory valuation using integer math
  const items = db.prepare('SELECT current_stock, unit_cost_cp, base_per_display FROM items').all();
  let totalValPaise = 0;
  for (const it of items) {
    totalValPaise += stockService.calcConsumptionPaise(it.current_stock, it.unit_cost_cp, it.base_per_display);
  }

  const production = db.prepare(`
    SELECT COUNT(id) as total,
      SUM(CASE WHEN status = 'IN_PROGRESS' THEN 1 ELSE 0 END) as in_progress,
      SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) as completed,
      COALESCE(SUM(completed_qty), 0) as total_produced
    FROM work_orders
  `).get();

  const salesOrders = db.prepare(`
    SELECT COUNT(id) as total,
      SUM(CASE WHEN status = 'DRAFT' THEN 1 ELSE 0 END) as draft,
      SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END) as approved,
      SUM(CASE WHEN status = 'INVOICED' THEN 1 ELSE 0 END) as invoiced,
      SUM(CASE WHEN status = 'DISPATCHED' THEN 1 ELSE 0 END) as dispatched,
      SUM(CASE WHEN status = 'CANCELLED' THEN 1 ELSE 0 END) as cancelled
    FROM sales_orders
  `).get();

  const recentActivity = db.prepare(`
    SELECT a.*, u.name as user_name, u.role as user_role
    FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
    ORDER BY a.created_at DESC, a.id DESC LIMIT 10
  `).all();

  res.json({
    kpis: {
      total_invoiced_paise: revenue.total_invoiced,
      total_invoiced_rupees: fmt.paiseToRupees(revenue.total_invoiced),
      total_collected_paise: totalPaid,
      total_collected_rupees: fmt.paiseToRupees(totalPaid),
      total_outstanding_paise: totalOutstandingPaise,
      total_outstanding_rupees: fmt.paiseToRupees(totalOutstandingPaise),
      inventory_valuation_paise: totalValPaise,
      inventory_valuation_rupees: fmt.paiseToRupees(totalValPaise),
      low_stock_items: inventory.low_stock_count,
      active_work_orders: production.in_progress || 0,
      completed_work_orders: production.completed || 0,
      total_sales_orders: salesOrders.total || 0
    },
    production_summary: production,
    sales_summary: salesOrders,
    recent_activity: recentActivity
  });
});

// ── Production Report ───────────────────────────────────────────
router.get('/production', authenticate, (req, res) => {
  const workOrders = db.prepare(`
    SELECT wo.*, fi.sku as item_sku, fi.name as item_name,
           wc.name as work_center_name
    FROM work_orders wo
    JOIN items fi ON fi.id = wo.item_id
    LEFT JOIN work_centers wc ON wc.id = wo.work_center_id
    ORDER BY wo.id DESC
  `).all();

  // Add display-friendly cost values
  const enriched = workOrders.map(wo => ({
    ...wo,
    material_cost_rupees: fmt.paiseToRupees(wo.total_material_cost_paise || 0),
    labour_cost_rupees: fmt.paiseToRupees(wo.labour_cost_paise || 0),
    overhead_cost_rupees: fmt.paiseToRupees(wo.overhead_cost_paise || 0),
    total_cost_rupees: fmt.paiseToRupees(wo.total_production_cost_paise || 0),
    unit_cost_rupees: wo.completed_qty > 0
      ? fmt.paiseToRupees(Math.round((wo.total_production_cost_paise || 0) / wo.completed_qty))
      : 0
  }));

  res.json({ workOrders: enriched });
});

// ── Inventory Valuation ─────────────────────────────────────────
router.get('/inventory-valuation', authenticate, (req, res) => {
  const items = db.prepare(`
    SELECT i.*,
      (SELECT COALESCE(SUM(quantity), 0) FROM inventory_transactions WHERE item_id = i.id AND type = 'PURCHASE_RECEIPT') as lifetime_inward,
      (SELECT COALESCE(SUM(ABS(quantity)), 0) FROM inventory_transactions WHERE item_id = i.id AND type IN ('PROD_ISSUE','SALES_DISPATCH')) as lifetime_outward
    FROM items i ORDER BY i.category, i.sku
  `).all();

  let totalValPaise = 0;
  const enriched = items.map(it => {
    const valPaise = stockService.calcConsumptionPaise(it.current_stock, it.unit_cost_cp, it.base_per_display);
    totalValPaise += valPaise;
    return {
      ...it,
      display_stock: fmt.toDisplay(it.current_stock, it.base_per_display),
      display_cost_rupees: fmt.cpToRupees(it.unit_cost_cp),
      valuation_paise: valPaise,
      valuation_rupees: fmt.paiseToRupees(valPaise),
      is_low_stock: it.current_stock <= it.reorder_level ? 1 : 0
    };
  });

  res.json({ totalValuation_paise: totalValPaise, totalValuation_rupees: fmt.paiseToRupees(totalValPaise), items: enriched });
});

// ── Stock Ledger ────────────────────────────────────────────────
router.get('/stock-ledger', authenticate, (req, res) => {
  const { item_id } = req.query;
  let sql = `
    SELECT t.*, i.sku, i.name as item_name, i.base_uom, i.display_uom, i.base_per_display,
           u.name as user_name
    FROM inventory_transactions t
    JOIN items i ON i.id = t.item_id
    LEFT JOIN users u ON u.id = t.created_by
  `;
  const params = [];
  if (item_id) { sql += ' WHERE t.item_id = ?'; params.push(Number(item_id)); }
  sql += ' ORDER BY t.created_at, t.id';

  res.json({ ledger: db.prepare(sql).all(...params) });
});

// ── Sales Register ──────────────────────────────────────────────
router.get('/sales-register', authenticate, (req, res) => {
  const orders = db.prepare(`
    SELECT so.*, c.code as customer_code, c.name as customer_name,
           c.state_code as customer_state,
           (SELECT inv.invoice_number FROM invoices inv WHERE inv.so_id = so.id LIMIT 1) as invoice_number,
           u.name as created_by_name
    FROM sales_orders so
    JOIN customers c ON c.id = so.customer_id
    LEFT JOIN users u ON u.id = so.created_by
    ORDER BY so.id DESC
  `).all();

  const enriched = orders.map(o => ({
    ...o,
    subtotal_rupees: fmt.paiseToRupees(o.subtotal_paise),
    tax_rupees: fmt.paiseToRupees(o.tax_amount_paise),
    grand_total_rupees: fmt.paiseToRupees(o.grand_total_paise)
  }));

  res.json({ salesOrders: enriched });
});

// ── GST Summary ─────────────────────────────────────────────────
router.get('/gst-summary', authenticate, (req, res) => {
  const invoices = db.prepare(`
    SELECT inv.invoice_number, inv.issue_date, inv.seller_gstin, inv.buyer_gstin,
           inv.place_of_supply, inv.tax_type, inv.status, inv.credited_paise,
           inv.subtotal_paise, inv.cgst_paise, inv.sgst_paise, inv.igst_paise,
           inv.tax_amount_paise, inv.grand_total_paise,
           c.name as customer_name
    FROM invoices inv
    JOIN customers c ON c.id = inv.customer_id
    ORDER BY inv.issue_date, inv.id
  `).all();

  const creditNotes = db.prepare(`
    SELECT cn.*, inv.invoice_number, c.name as customer_name
    FROM credit_notes cn
    JOIN invoices inv ON inv.id = cn.invoice_id
    JOIN customers c ON c.id = cn.customer_id
    ORDER BY cn.issue_date, cn.id
  `).all();

  let totalCgst = 0, totalSgst = 0, totalIgst = 0, totalTaxable = 0;
  for (const inv of invoices) {
    totalCgst += inv.cgst_paise;
    totalSgst += inv.sgst_paise;
    totalIgst += inv.igst_paise;
    totalTaxable += inv.subtotal_paise;
  }
  for (const cn of creditNotes) {
    totalCgst -= cn.cgst_paise;
    totalSgst -= cn.sgst_paise;
    totalIgst -= cn.igst_paise;
    totalTaxable -= cn.subtotal_paise;
  }

  res.json({
    invoices,
    credit_notes: creditNotes,
    totals: {
      taxable_paise: totalTaxable, taxable_rupees: fmt.paiseToRupees(totalTaxable),
      cgst_paise: totalCgst, cgst_rupees: fmt.paiseToRupees(totalCgst),
      sgst_paise: totalSgst, sgst_rupees: fmt.paiseToRupees(totalSgst),
      igst_paise: totalIgst, igst_rupees: fmt.paiseToRupees(totalIgst),
      total_tax_paise: totalCgst + totalSgst + totalIgst,
      total_tax_rupees: fmt.paiseToRupees(totalCgst + totalSgst + totalIgst)
    }
  });
});

// ── Customer Outstanding with Ageing (0–30, 31–60, 61+ days) ────
router.get('/customer-outstanding', authenticate, (req, res) => {
  const asOfDate = (req.query.as_of && /^\d{4}-\d{2}-\d{2}$/.test(req.query.as_of))
    ? req.query.as_of
    : new Date().toISOString().slice(0, 10);
  const asOfMs = Date.parse(`${asOfDate}T00:00:00Z`);

  const customers = db.prepare(
    'SELECT id, code, name, payment_terms FROM customers ORDER BY name'
  ).all();

  const invoiceRows = db.prepare(`
    SELECT inv.id, inv.customer_id, inv.issue_date, inv.due_date,
           inv.grand_total_paise, inv.credited_paise, inv.status,
           COALESCE((SELECT SUM(p.amount_paise) FROM payments p WHERE p.invoice_id = inv.id), 0) as paid_paise
    FROM invoices inv
  `).all();

  const invByCustomer = new Map();
  for (const inv of invoiceRows) {
    if (!invByCustomer.has(inv.customer_id)) invByCustomer.set(inv.customer_id, []);
    invByCustomer.get(inv.customer_id).push(inv);
  }

  const overall = {
    total_invoiced_paise: 0,
    total_credited_paise: 0,
    total_paid_paise: 0,
    total_outstanding_paise: 0,
    total_customer_credit_paise: 0,
    bucket_0_30_paise: 0,
    bucket_31_60_paise: 0,
    bucket_61_plus_paise: 0
  };

  const enriched = customers.map(c => {
    const custInvs = invByCustomer.get(c.id) || [];
    const daysMatch = (c.payment_terms || 'Net 30').match(/\d+/);
    const termDays = daysMatch ? Number(daysMatch[0]) : 30;

    let totalInvoiced = 0;
    let totalCredited = 0;
    let totalPaid = 0;
    let outstanding = 0;
    let customerCredit = 0;
    let bucket0_30 = 0;
    let bucket31_60 = 0;
    let bucket61Plus = 0;
    let openInvoiceCount = 0;

    for (const inv of custInvs) {
      const credited = inv.credited_paise || 0;
      const netInvoice = inv.grand_total_paise - credited;
      const balance = netInvoice - inv.paid_paise;

      totalInvoiced += inv.grand_total_paise;
      totalCredited += credited;
      totalPaid += inv.paid_paise;

      if (balance < 0) {
        // Paid exceeds net invoice (e.g. credit note issued after payment): preserve explicit refund/credit
        customerCredit += Math.abs(balance);
        continue;
      }

      if (balance === 0 || inv.status === 'CANCELLED') {
        // Fully paid or cancelled invoices are excluded from ageing buckets
        continue;
      }

      openInvoiceCount++;
      outstanding += balance;

      // Determine due date (stored due_date, or issue_date + payment_terms fallback)
      let dueStr = inv.due_date ? String(inv.due_date).slice(0, 10) : '';
      let dueMs = dueStr ? Date.parse(`${dueStr}T00:00:00Z`) : NaN;
      if (Number.isNaN(dueMs) && inv.issue_date) {
        const issueMs = Date.parse(`${String(inv.issue_date).slice(0, 10)}T00:00:00Z`);
        dueMs = issueMs + termDays * 86400000;
      }

      const daysPastDue = Number.isNaN(dueMs) ? 0 : Math.floor((asOfMs - dueMs) / 86400000);
      if (daysPastDue <= 30) {
        bucket0_30 += balance;
      } else if (daysPastDue <= 60) {
        bucket31_60 += balance;
      } else {
        bucket61Plus += balance;
      }
    }

    overall.total_invoiced_paise += totalInvoiced;
    overall.total_credited_paise += totalCredited;
    overall.total_paid_paise += totalPaid;
    overall.total_outstanding_paise += outstanding;
    overall.total_customer_credit_paise += customerCredit;
    overall.bucket_0_30_paise += bucket0_30;
    overall.bucket_31_60_paise += bucket31_60;
    overall.bucket_61_plus_paise += bucket61Plus;

    return {
      ...c,
      open_invoice_count: openInvoiceCount,
      total_invoiced_paise: totalInvoiced,
      total_invoiced_rupees: fmt.paiseToRupees(totalInvoiced),
      total_credited_paise: totalCredited,
      total_credited_rupees: fmt.paiseToRupees(totalCredited),
      total_paid_paise: totalPaid,
      total_paid_rupees: fmt.paiseToRupees(totalPaid),
      outstanding_paise: outstanding,
      outstanding_rupees: fmt.paiseToRupees(outstanding),
      customer_credit_paise: customerCredit,
      customer_credit_rupees: fmt.paiseToRupees(customerCredit),
      bucket_0_30_paise: bucket0_30,
      bucket_0_30_rupees: fmt.paiseToRupees(bucket0_30),
      bucket_31_60_paise: bucket31_60,
      bucket_31_60_rupees: fmt.paiseToRupees(bucket31_60),
      bucket_61_plus_paise: bucket61Plus,
      bucket_61_plus_rupees: fmt.paiseToRupees(bucket61Plus)
    };
  });

  res.json({
    as_of_date: asOfDate,
    customers: enriched,
    overall: {
      ...overall,
      total_invoiced_rupees: fmt.paiseToRupees(overall.total_invoiced_paise),
      total_credited_rupees: fmt.paiseToRupees(overall.total_credited_paise),
      total_paid_rupees: fmt.paiseToRupees(overall.total_paid_paise),
      total_outstanding_rupees: fmt.paiseToRupees(overall.total_outstanding_paise),
      total_customer_credit_rupees: fmt.paiseToRupees(overall.total_customer_credit_paise),
      bucket_0_30_rupees: fmt.paiseToRupees(overall.bucket_0_30_paise),
      bucket_31_60_rupees: fmt.paiseToRupees(overall.bucket_31_60_paise),
      bucket_61_plus_rupees: fmt.paiseToRupees(overall.bucket_61_plus_paise)
    }
  });
});

// ── Purchase Register ───────────────────────────────────────────
router.get('/purchase-register', authenticate, (req, res) => {
  const purchases = db.prepare(`
    SELECT p.*, i.sku as item_sku, i.name as item_name,
           i.display_uom, i.base_per_display,
           u.name as created_by_name
    FROM purchases p
    JOIN items i ON i.id = p.item_id
    LEFT JOIN users u ON u.id = p.created_by
    ORDER BY p.id DESC
  `).all();

  const enriched = purchases.map(p => ({
    ...p,
    display_qty: fmt.toDisplay(p.quantity, p.base_per_display),
    unit_cost_rupees: fmt.cpToRupees(p.unit_cost_cp),
    total_cost_rupees: fmt.paiseToRupees(p.total_cost_paise)
  }));

  res.json({ purchases: enriched });
});

// ── Profitability ───────────────────────────────────────────────
router.get('/profitability', authenticate, (req, res) => {
  // FG items with eligible invoiced/dispatched sales data, net of any credit notes
  const products = db.prepare(`
    SELECT fi.id, fi.sku, fi.name, fi.unit_cost_cp, fi.selling_price_paise,
      COALESCE(SUM(eligible.net_units), 0) as units_sold,
      COALESCE(SUM(eligible.net_revenue_paise), 0) as revenue_paise
    FROM items fi
    LEFT JOIN (
      SELECT soi.item_id,
        CASE
          WHEN inv.id IS NOT NULL AND inv.status = 'CANCELLED' THEN 0
          ELSE soi.quantity
        END as net_units,
        CASE
          WHEN inv.id IS NOT NULL AND inv.status = 'CANCELLED' THEN 0
          WHEN inv.id IS NOT NULL AND inv.credited_paise > 0 AND inv.subtotal_paise > 0 THEN
            MAX(0, soi.total_price_paise - ROUND(
              CAST(soi.total_price_paise AS REAL) *
              COALESCE((SELECT SUM(cn.subtotal_paise) FROM credit_notes cn WHERE cn.invoice_id = inv.id), 0) /
              inv.subtotal_paise
            ))
          ELSE soi.total_price_paise
        END as net_revenue_paise
      FROM sales_order_items soi
      JOIN sales_orders so ON so.id = soi.so_id
      LEFT JOIN invoices inv ON inv.so_id = so.id
      WHERE so.status IN ('INVOICED','DISPATCHED')
    ) eligible ON eligible.item_id = fi.id
    WHERE fi.category = 'FINISHED'
    GROUP BY fi.id
  `).all();

  let totalRevenue = 0, totalCogs = 0;
  const enriched = products.map(p => {
    // COGS per unit = unit_cost_cp / 100 (cp → paise)
    const cogsPaise = Math.round(p.units_sold * p.unit_cost_cp / 100);
    totalRevenue += p.revenue_paise;
    totalCogs += cogsPaise;
    return {
      ...p,
      cogs_paise: cogsPaise,
      gross_profit_paise: p.revenue_paise - cogsPaise,
      margin_pct: p.revenue_paise > 0 ? Number(((p.revenue_paise - cogsPaise) / p.revenue_paise * 100).toFixed(1)) : 0,
      revenue_rupees: fmt.paiseToRupees(p.revenue_paise),
      cogs_rupees: fmt.paiseToRupees(cogsPaise)
    };
  });

  res.json({
    overall: {
      revenue_paise: totalRevenue, revenue_rupees: fmt.paiseToRupees(totalRevenue),
      cogs_paise: totalCogs, cogs_rupees: fmt.paiseToRupees(totalCogs),
      gross_profit_paise: totalRevenue - totalCogs, gross_profit_rupees: fmt.paiseToRupees(totalRevenue - totalCogs),
      margin_pct: totalRevenue > 0 ? Number(((totalRevenue - totalCogs) / totalRevenue * 100).toFixed(1)) : 0
    },
    products: enriched
  });
});

// ── Audit Trail ─────────────────────────────────────────────────
router.get('/audit-trail', authenticate, (req, res) => {
  res.json({
    logs: db.prepare(`
      SELECT a.*, u.name as user_name, u.email as user_email, u.role as user_role
      FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.created_at DESC, a.id DESC LIMIT 200
    `).all()
  });
});

module.exports = router;
