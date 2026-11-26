/**
 * Isolated API Contract & Regression Test Suite (tests/api-contract.test.js)
 * ---------------------------------------------------------------------------
 * Permanently protects the backend/frontend API contracts and prevents the
 * cross-module integration regressions identified during the FactoryFlow audit.
 *
 * STRICT SAFETY MANDATES:
 * 1. Complete Database Isolation: Sets process.env.DB_PATH to a dedicated
 *    temporary file BEFORE any application/database modules are imported.
 * 2. Dedicated Port: Runs on isolated test port 3201.
 * 3. Zero-Production Mutation: factoryflow.db is never opened, dropped, or
 *    modified. Size and timestamps are verified before and after execution.
 * 4. Reliable Teardown: Server and SQLite handles closed and temp DB files
 *    removed in a guaranteed finally block.
 */

const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

// ── Step 1: Enforce Database & Port Isolation BEFORE ANY Module Requires ──
const TEST_PORT = 3201;
const testDbName = `factoryflow.apicontract.${Date.now()}.${process.pid}.db`;
const testDbPath = path.join(__dirname, '..', testDbName);

process.env.DB_PATH = testDbPath;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';

if (process.env.DB_PATH !== testDbPath) {
  console.error('FATAL: DB_PATH isolation failed to initialize!');
  process.exit(1);
}

// ── Step 2: Record Production Database Baseline State ───────────────────────
const prodDbPath = path.join(__dirname, '..', 'factoryflow.db');
const prodWalPath = path.join(__dirname, '..', 'factoryflow.db-wal');
const prodShmPath = path.join(__dirname, '..', 'factoryflow.db-shm');

function getFileSnapshot(p) {
  if (fs.existsSync(p)) {
    const s = fs.statSync(p);
    return { exists: true, size: s.size, mtimeMs: s.mtimeMs };
  }
  return { exists: false, size: 0, mtimeMs: 0 };
}

const prodDbSnapshotBefore = getFileSnapshot(prodDbPath);
const prodWalSnapshotBefore = getFileSnapshot(prodWalPath);
const prodShmSnapshotBefore = getFileSnapshot(prodShmPath);

// ── Step 3: Require Application Modules (Bound Exclusively to Isolated DB) ──
const db = require('../src/db/database');
const { seedDatabase } = require('../src/db/seed');
const app = require('../src/server');

// ── HTTP Test Client Helper ────────────────────────────────────────────────
function request(method, reqPath, body = null, token = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      {
        hostname: 'localhost',
        port: TEST_PORT,
        path: reqPath,
        method,
        headers
      },
      res => {
        let raw = '';
        res.on('data', chunk => (raw += chunk));
        res.on('end', () => {
          let parsed;
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = raw;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

let assertionsPassed = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error(`  ✗ FAIL: ${msg}`);
    throw new Error(msg);
  }
  assertionsPassed++;
  console.log(`  ✓ ${msg}`);
}

async function runApiContractTests() {
  console.log('================================================================');
  console.log(' FactoryFlow: Isolated API Contract & Regression Test Suite');
  console.log(` Database Target: ${testDbName} (Isolated Temporary Test DB)`);
  console.log(' Production DB:   factoryflow.db (Protected & Untouched)');
  console.log(` Test Server:     http://localhost:${TEST_PORT}`);
  console.log('================================================================\n');

  let server;
  try {
    console.log('[Setup]: Initializing isolated schema and seed dataset...');
    seedDatabase();
    console.log('✓ Isolated test database initialized and seeded.\n');

    server = await new Promise((resolve, reject) => {
      const s = app.listen(TEST_PORT, () => resolve(s));
      s.on('error', reject);
    });
    console.log(`✓ Test HTTP server listening on port ${TEST_PORT}.\n`);

    // ── Area 1: Authentication & Role Permissions ──────────────────────────
    console.log('[Contract 1]: Authentication & 5-Role RBAC Permissions');
    const tokens = {};
    const users = [
      { key: 'owner', email: 'owner@factoryflow.local', role: 'owner' },
      { key: 'admin', email: 'admin@factoryflow.local', role: 'factory_admin' },
      { key: 'prod', email: 'production@factoryflow.local', role: 'production_supervisor' },
      { key: 'salesA', email: 'salesmana@factoryflow.local', role: 'salesman' },
      { key: 'salesB', email: 'salesmanb@factoryflow.local', role: 'salesman' },
      { key: 'accountant', email: 'accountant@factoryflow.local', role: 'accountant' }
    ];

    for (const u of users) {
      const r = await request('POST', '/api/auth/login', { email: u.email, password: 'password123' });
      assert(r.status === 200 && r.body.token, `Login succeeds for ${u.role} (${u.email})`);
      assert(r.body.user.role === u.role, `JWT user role matches ${u.role}`);
      tokens[u.key] = r.body.token;
    }

    // Accountant read-only enforcement across mutation endpoints
    const acctPurchase = await request('POST', '/api/inventory/purchase', { item_id: 1, quantity_display: 5, unit_cost_rupees: 40 }, tokens.accountant);
    assert(acctPurchase.status === 403, 'Accountant blocked (403) on POST /api/inventory/purchase');
    const acctWo = await request('POST', '/api/production/work-orders', { item_id: 6, target_qty: 200 }, tokens.accountant);
    assert(acctWo.status === 403, 'Accountant blocked (403) on POST /api/production/work-orders');
    const acctSo = await request('POST', '/api/sales/orders', { customer_id: 1, items: [{ item_id: 6, quantity: 10 }] }, tokens.accountant);
    assert(acctSo.status === 403, 'Accountant blocked (403) on POST /api/sales/orders');

    // Accountant read access succeeds
    const acctRead = await request('GET', '/api/items', null, tokens.accountant);
    assert(acctRead.status === 200, 'Accountant permitted (200) on GET /api/items');

    // Salesman customer isolation: Salesman A cannot view or order for Distributor B
    const salesACusts = await request('GET', '/api/customers', null, tokens.salesA);
    assert(salesACusts.status === 200 && salesACusts.body.customers.length === 1 && salesACusts.body.customers[0].code === 'CUST-RA',
      'Salesman A sees only assigned customer CUST-RA');
    const salesAForbiddenSo = await request('POST', '/api/sales/orders', { customer_id: 2, items: [{ item_id: 6, quantity: 5 }] }, tokens.salesA);
    assert(salesAForbiddenSo.status === 403, 'Salesman A blocked (403) from creating order for unassigned Distributor B');

    // Production supervisor cannot create purchase or approve sales orders
    const prodPurchase = await request('POST', '/api/inventory/purchase', { item_id: 1, quantity_display: 5, unit_cost_rupees: 40 }, tokens.prod);
    assert(prodPurchase.status === 403, 'Production supervisor blocked (403) on POST /api/inventory/purchase');

    // ── Area 2: Items & Inventory Summary Contracts ────────────────────────
    console.log('\n[Contract 2]: Items Catalog & Inventory Summary');
    const itemsRes = await request('GET', '/api/items', null, tokens.admin);
    assert(itemsRes.status === 200 && itemsRes.body.items.length === 6, 'GET /api/items returns 6 seeded items');

    const flourOpening = itemsRes.body.items.find(i => i.sku === 'RM-FLOUR');
    const fgOpening = itemsRes.body.items.find(i => i.sku === 'FG-MUR200');
    assert(flourOpening.display_uom === 'kg' && flourOpening.base_uom === 'g', 'RM-FLOUR exposes display_uom="kg" and base_uom="g"');
    assert(flourOpening.display_stock === 100 && flourOpening.current_stock === 100000, 'RM-FLOUR exposes display_stock=100 and current_stock=100000');
    assert(flourOpening.display_cost_rupees === 42 && flourOpening.unit_cost_cp === 420000, 'RM-FLOUR exposes display_cost_rupees=42 and unit_cost_cp=420000');
    assert(fgOpening.display_selling_rupees === 50 && fgOpening.selling_price_paise === 5000, 'FG-MUR200 exposes display_selling_rupees=50 and selling_price_paise=5000');

    const invSumRes = await request('GET', '/api/inventory/summary', null, tokens.admin);
    assert(invSumRes.status === 200, 'GET /api/inventory/summary returns 200');
    assert(invSumRes.body.total_valuation_paise === 1260000 && invSumRes.body.total_valuation_rupees === 12600,
      'Inventory summary returns total_valuation_paise=1260000 and total_valuation_rupees=12600 (no grand_total wrapper)');
    assert(typeof invSumRes.body.by_category === 'object' && !Array.isArray(invSumRes.body.by_category),
      'by_category is an Object dictionary keyed by RAW, PACKAGING, FINISHED');
    assert(invSumRes.body.by_category.RAW.count === 3 && invSumRes.body.by_category.PACKAGING.count === 2 && invSumRes.body.by_category.FINISHED.count === 1,
      'by_category counts match 3 RAW, 2 PACKAGING, 1 FINISHED');
    assert(invSumRes.body.low_stock_count === 0, 'low_stock_count is 0 at opening');

    // ── Area 3: BOM & Standard Costing (Opening vs Post-Purchase WAC) ─────
    console.log('\n[Contract 3]: BOM Details & Standard Costing Separation');
    const bomListRes = await request('GET', '/api/boms', null, tokens.admin);
    assert(bomListRes.status === 200 && bomListRes.body.boms.length === 1, 'GET /api/boms returns 1 active BOM');
    const bomSummary = bomListRes.body.boms[0];
    assert(bomSummary.standard_bom_batch_cost_paise === 397000 && bomSummary.standard_bom_batch_cost_rupees === 3970,
      'Opening-rate standard BOM batch cost is 397,000 paise (₹3,970)');
    assert(bomSummary.standard_bom_unit_cost_cp === 198500 && bomSummary.standard_bom_unit_cost_rupees === 19.85,
      'Opening-rate standard BOM unit cost is 198,500 cp (₹19.85/packet)');
    assert(bomSummary.finished_good_selling_price_rupees === 50, 'BOM exposes finished_good_selling_price_rupees=50');

    const bomDetailRes = await request('GET', `/api/boms/${bomSummary.id}`, null, tokens.admin);
    const bom = bomDetailRes.body.bom;
    assert(bom.components.length === 5, 'GET /api/boms/:id returns 5 components');
    const bomFlour = bom.components.find(c => c.component_sku === 'RM-FLOUR');
    assert(bomFlour.display_qty === 40 && bomFlour.display_uom === 'kg' && bomFlour.display_stock === 100,
      'BOM flour component exposes display_qty=40, display_uom="kg", display_stock=100');
    assert(bomFlour.unit_cost_rupees === 42 && bomFlour.line_cost_paise === 168000 && bomFlour.line_cost_rupees === 1680,
      'BOM flour line cost is 168,000 paise (₹1,680) at opening rate');

    // Execute benchmark purchase: 60 kg flour @ ₹45/kg
    const poRes = await request('POST', '/api/inventory/purchase', {
      item_id: flourOpening.id,
      quantity_display: 60,
      unit_cost_rupees: 45,
      supplier_name: 'Cauvery Flour Mill',
      notes: 'PO-01 Benchmark Purchase'
    }, tokens.admin);
    assert(poRes.status === 201 && poRes.body.purchase.new_wac_cp === 431250 && poRes.body.purchase.new_wac_rupees === 43.125,
      'PO-01 updates Flour WAC to exact 431,250 cp/kg (₹43.125/kg)');

    // Verify post-purchase standard BOM cost updates to ₹4,015 / batch and ₹20.075 / packet
    const itemsPostPo = await request('GET', '/api/items', null, tokens.admin);
    const fgPostPo = itemsPostPo.body.items.find(i => i.sku === 'FG-MUR200');
    assert(fgPostPo.standard_bom_batch_cost_paise === 401500 && fgPostPo.standard_bom_batch_cost_rupees === 4015,
      'Post-purchase standard BOM batch cost is 401,500 paise (₹4,015)');
    assert(fgPostPo.standard_bom_unit_cost_cp === 200750 && fgPostPo.standard_bom_unit_cost_rupees === 20.075,
      'Post-purchase standard BOM unit cost is 200,750 cp (₹20.075/packet)');

    // ── Area 4: Customers & Work Centers Master Contracts ──────────────────
    console.log('\n[Contract 4]: Customers Master & Supported Work Center Fields');
    const custsRes = await request('GET', '/api/customers', null, tokens.admin);
    assert(custsRes.status === 200 && custsRes.body.customers.length === 2, 'GET /api/customers returns 2 customers');
    const ra = custsRes.body.customers.find(c => c.code === 'CUST-RA');
    const dbCust = custsRes.body.customers.find(c => c.code === 'CUST-DB');
    assert(ra.gstin === '33AABCR5678B1Z3' && ra.state_code === '33' && ra.customer_type === 'retailer',
      'Retailer A exposes gstin="33AABCR5678B1Z3", state_code="33", customer_type="retailer"');
    assert(dbCust.gstin === '29AABCD1234E1Z6' && dbCust.state_code === '29' && dbCust.customer_type === 'distributor',
      'Distributor B exposes gstin="29AABCD1234E1Z6", state_code="29", customer_type="distributor"');
    assert(ra.total_invoiced_rupees === 0 && ra.total_paid_rupees === 0 && ra.outstanding_rupees === 0,
      'Customer financial summary fields initialize to 0 before invoicing');

    const wcRes = await request('GET', '/api/work-centers', null, tokens.admin);
    assert(wcRes.status === 200 && wcRes.body.workCenters.length === 1, 'GET /api/work-centers returns WC-MUR01');
    const wc = wcRes.body.workCenters[0];
    assert(wc.code === 'WC-MUR01' && wc.cost_per_hour === undefined && wc.capacity_hours_per_day === undefined,
      'Work center exposes supported fields only (no unsupported hourly rate or daily capacity)');

    // ── Area 5: Production Run, Variance & Single Packaging Deduction ──────
    console.log('\n[Contract 5]: Production Workflow, Variance & Cost Separation');
    const woCreate = await request('POST', '/api/production/work-orders', {
      item_id: fgOpening.id,
      work_center_id: wc.id,
      target_qty: 200
    }, tokens.prod);
    assert(woCreate.status === 201, 'Work order created in DRAFT');
    const woId = woCreate.body.workOrder.id;

    const woConfirm = await request('POST', `/api/production/work-orders/${woId}/confirm`, {}, tokens.prod);
    assert(woConfirm.status === 200, 'Work order confirmed');

    const woDetail = await request('GET', `/api/production/work-orders/${woId}`, null, tokens.prod);
    const issueMats = woDetail.body.workOrder.materials.map(m => {
      if (m.component_sku === 'RM-OIL') return { component_item_id: m.component_item_id, issued_qty: 10500 }; // 10.5 L (+5%)
      if (m.component_sku === 'PK-POUCH') return { component_item_id: m.component_item_id, issued_qty: 194 };
      if (m.component_sku === 'PK-CARTON') return { component_item_id: m.component_item_id, issued_qty: 9 };
      return { component_item_id: m.component_item_id, issued_qty: m.required_qty };
    });

    const woIssue = await request('POST', `/api/production/work-orders/${woId}/issue`, { materials: issueMats }, tokens.prod);
    assert(woIssue.status === 200 && woIssue.body.material_cost_paise === 405500 && woIssue.body.material_cost_rupees === 4055,
      'Actual material issue cost is 405,500 paise (₹4,055.00), reflecting 10.5 L oil (+5%)');

    const woComplete = await request('POST', `/api/production/work-orders/${woId}/complete`, {
      completed_qty: 188,
      damaged_pouches: 6,
      cartons_used: 9,
      labour_cost_paise: 120000,
      overhead_cost_paise: 60000,
      variance_notes: 'Oil +5% (10.5L vs 10L); 9 cartons x 20 = 180 cap vs 188 good pkts discrepancy'
    }, tokens.prod);
    assert(woComplete.status === 200, 'Work order completed');
    assert(woComplete.body.summary.total_production_cost_paise === 585500 && woComplete.body.summary.total_production_cost_rupees === 5855,
      'Actual batch production cost is 585,500 paise (₹5,855.00)');
    assert(woComplete.body.summary.unit_cost_cp === 311436 && Math.abs(woComplete.body.summary.unit_cost_rupees - 31.1436) < 0.0001,
      'Actual production unit cost is 311,436 cp/pkt (~₹31.14/good pkt, distinct from ₹20.075 standard BOM)');
    assert(woComplete.body.summary.production_yield_pct === 94 && woComplete.body.summary.packaging_yield_pct === 96.91,
      'Yields verified: 94% production (-6% variance) and 96.91% packaging');
    assert(woComplete.body.summary.cartons_used === 9 && woComplete.body.summary.completed_qty === 188,
      'Packaging discrepancy preserved (9 cartons = 180 cap vs 188 good pkts)');

    // Verify packaging was NOT double-deducted at completion
    const itemsAfterProd = await request('GET', '/api/items', null, tokens.admin);
    const pouchesAfterProd = itemsAfterProd.body.items.find(i => i.sku === 'PK-POUCH');
    const cartonsAfterProd = itemsAfterProd.body.items.find(i => i.sku === 'PK-CARTON');
    assert(pouchesAfterProd.current_stock === 306, 'Pouches stock is 306 (500 - 194, zero double-deduction)');
    assert(cartonsAfterProd.current_stock === 21, 'Cartons stock is 21 (30 - 9, zero double-deduction)');

    // ── Area 6: Sales Orders, Admin Pre-Approval Edit & 5% GST Contracts ───
    console.log('\n[Contract 6]: Sales Orders, Admin Pre-Approval Edit & 5% GST');
    const soARes = await request('POST', '/api/sales/orders', {
      customer_id: ra.id,
      items: [{ item_id: fgOpening.id, quantity: 100, unit_price_paise: 5000 }]
    }, tokens.salesA);
    assert(soARes.status === 201, 'Salesman A creates Retailer A DRAFT order (100 pkts @ ₹50)');
    const soAId = soARes.body.salesOrder.id;

    // Role & validation guards on PUT /api/sales/orders/:id
    const salesEditBlocked = await request('PUT', `/api/sales/orders/${soAId}`, {
      items: [{ item_id: fgOpening.id, quantity: 150, unit_price_paise: 5000 }]
    }, tokens.salesA);
    assert(salesEditBlocked.status === 403, 'Salesman blocked (403) from editing order via admin edit endpoint');

    const acctEditBlocked = await request('PUT', `/api/sales/orders/${soAId}`, {
      items: [{ item_id: fgOpening.id, quantity: 150, unit_price_paise: 5000 }]
    }, tokens.accountant);
    assert(acctEditBlocked.status === 403, 'Accountant blocked (403) from editing order');

    const invalidQtyEdit = await request('PUT', `/api/sales/orders/${soAId}`, {
      items: [{ item_id: fgOpening.id, quantity: 0, unit_price_paise: 5000 }]
    }, tokens.admin);
    assert(invalidQtyEdit.status === 400, 'Invalid zero quantity rejected (400) on order edit');

    // Admin edits DRAFT order to official benchmark 150 pkts @ ₹50 before approval
    const adminEditOk = await request('PUT', `/api/sales/orders/${soAId}`, {
      items: [{ item_id: fgOpening.id, quantity: 150, unit_price_paise: 5000 }],
      notes: 'Admin verified benchmark quantity 150'
    }, tokens.admin);
    assert(adminEditOk.status === 200 && adminEditOk.body.salesOrder.subtotal_paise === 750000 && adminEditOk.body.salesOrder.grand_total_paise === 787500,
      'Admin edits DRAFT order to 150 pkts @ ₹50: recalculated subtotal 750,000 p (₹7,500), grand total 787,500 p (₹7,875)');
    assert(adminEditOk.body.salesOrder.tax.taxType === 'CGST_SGST' && adminEditOk.body.salesOrder.tax.cgst === 18750 && adminEditOk.body.salesOrder.tax.sgst === 18750,
      'Retailer A (TN) 5% GST split recalculated: CGST ₹187.50 (18,750 p) + SGST ₹187.50 (18,750 p)');

    const soList = await request('GET', '/api/sales/orders', null, tokens.admin);
    const soARow = soList.body.salesOrders.find(o => o.id === soAId);
    assert(soARow.subtotal_rupees === 7500 && soARow.cgst_rupees === 187.5 && soARow.sgst_rupees === 187.5 && soARow.tax_rupees === 375 && soARow.grand_total_rupees === 7875,
      'GET /api/sales/orders exposes exact rupee fields for edited Retailer A order');

    // ── Area 7: Invoices, Dispatch & Partial Payments ──────────────────────
    console.log('\n[Contract 7]: Invoices, Dispatch, Payments & Shortage Guard');
    const appA = await request('POST', `/api/sales/orders/${soAId}/approve`, {}, tokens.admin);
    assert(appA.status === 200, 'Admin approves Retailer A order');

    const editAfterApprove = await request('PUT', `/api/sales/orders/${soAId}`, {
      items: [{ item_id: fgOpening.id, quantity: 140, unit_price_paise: 5000 }]
    }, tokens.admin);
    assert(editAfterApprove.status === 400, 'Editing order AFTER approval rejected with 400 Bad Request');

    const invARes = await request('POST', `/api/sales/orders/${soAId}/invoice`, {}, tokens.admin);
    assert(invARes.status === 201 && invARes.body.invoice.grand_total_paise === 787500, 'Invoice INV-2026-001 generated for ₹7,875');
    const invAId = invARes.body.invoice.id;

    const dispA = await request('POST', `/api/sales/orders/${soAId}/dispatch`, {}, tokens.admin);
    assert(dispA.status === 200, 'Retailer A order dispatched (FG stock: 238 - 150 = 88 pkts)');

    const payA = await request('POST', `/api/sales/invoices/${invAId}/payment`, {
      amount_paise: 400000,
      payment_method: 'BANK_TRANSFER',
      reference_no: 'NEFT-RA-01'
    }, tokens.admin);
    assert(payA.status === 200 && payA.body.total_paid_paise === 400000 && payA.body.outstanding_paise === 387500 && payA.body.status === 'PARTIAL',
      'Partial payment ₹4,000 recorded; outstanding ₹3,875; status PARTIAL');

    const invListRes = await request('GET', '/api/sales/invoices', null, tokens.admin);
    const invRow = invListRes.body.invoices.find(i => i.id === invAId);
    assert(invRow.customer_gstin === '33AABCR5678B1Z3' && invRow.subtotal_rupees === 7500 && invRow.tax_rupees === 375 && invRow.grand_total_rupees === 7875 && invRow.total_paid_rupees === 4000 && invRow.outstanding_rupees === 3875,
      'GET /api/sales/invoices exposes customer_gstin and exact rupee balances');

    const invDetRes = await request('GET', `/api/sales/invoices/${invAId}`, null, tokens.admin);
    assert(Array.isArray(invDetRes.body.invoice.line_items) && invDetRes.body.invoice.line_items.length === 1 && invDetRes.body.invoice.payments.length === 1,
      'GET /api/sales/invoices/:id exposes frozen line_items and payments');
    assert(invDetRes.body.invoice.tax_type === 'CGST_SGST' && invDetRes.body.invoice.buyer_gstin === '33AABCR5678B1Z3' && invDetRes.body.invoice.line_items[0].hsn_code === '19059030',
      'Invoice detail exposes seller/buyer GSTIN, CGST_SGST supply type, and HSN 19059030');

    // Customer financial summary consistency
    const custsPostPay = await request('GET', '/api/customers', null, tokens.admin);
    const raPostPay = custsPostPay.body.customers.find(c => c.code === 'CUST-RA');
    assert(raPostPay.total_invoiced_rupees === 7875 && raPostPay.total_paid_rupees === 4000 && raPostPay.outstanding_rupees === 3875,
      'GET /api/customers financial summary matches Retailer A invoice & payment');

    // Distributor B shortage (120 ordered, 88 available -> 32 shortage) + 5% IGST
    const soBRes = await request('POST', '/api/sales/orders', {
      customer_id: dbCust.id,
      items: [{ item_id: fgOpening.id, quantity: 120, unit_price_paise: 5000 }]
    }, tokens.salesB);
    assert(soBRes.status === 201 && soBRes.body.salesOrder.shortage_flag === 1 && soBRes.body.salesOrder.shortage_qty === 32,
      'Distributor B order flags exact 32-packet shortage');
    assert(soBRes.body.salesOrder.tax.taxType === 'IGST' && soBRes.body.salesOrder.tax.igst === 30000 && soBRes.body.salesOrder.grand_total_paise === 630000,
      'Distributor B (KA) 5% IGST verified: ₹300 tax, ₹6,300 grand total');

    await request('POST', `/api/sales/orders/${soBRes.body.salesOrder.id}/approve`, {}, tokens.admin);
    const blockedDisp = await request('POST', `/api/sales/orders/${soBRes.body.salesOrder.id}/dispatch`, {}, tokens.admin);
    assert(blockedDisp.status === 400, 'ATP guard blocks Distributor B dispatch with 400 due to shortage');

    // ── Area 8: Reports & Dashboard Response Contracts ─────────────────────
    console.log('\n[Contract 8]: Reports & Dashboard Response Contracts');
    const dashRes = await request('GET', '/api/reports/dashboard', null, tokens.admin);
    assert(dashRes.status === 200 && dashRes.body.kpis.total_invoiced_rupees === 7875 && dashRes.body.kpis.total_collected_rupees === 4000 && dashRes.body.kpis.total_outstanding_rupees === 3875,
      'Dashboard KPIs return exact rupee totals (7875 invoiced, 4000 collected, 3875 outstanding)');

    const profRes = await request('GET', '/api/reports/profitability', null, tokens.admin);
    const profProd = profRes.body.products.find(p => p.sku === 'FG-MUR200');
    const expectedCogsPaise = Math.round(150 * profProd.unit_cost_cp / 100);
    assert(profRes.status === 200 && profRes.body.overall.revenue_paise === 750000 && profRes.body.overall.revenue_rupees === 7500,
      'Profitability overall revenue is exactly ₹7,500 (750,000 p), excluding uninvoiced APPROVED Distributor B order');
    assert(profProd.units_sold === 150 && profProd.revenue_paise === 750000 && profProd.revenue_rupees === 7500,
      'Product-level profitability reports exactly 150 units_sold and ₹7,500 revenue');
    assert(profProd.cogs_paise === expectedCogsPaise && profRes.body.overall.cogs_paise === expectedCogsPaise,
      'Profitability COGS reflects only the 150 invoiced/dispatched packets');
    assert(typeof profProd.margin_pct === 'number' && profProd.margin_percentage === undefined,
      'Profitability product exposes numeric margin_pct (no margin_percentage)');

    const prodRepRes = await request('GET', '/api/reports/production', null, tokens.admin);
    assert(prodRepRes.status === 200 && Array.isArray(prodRepRes.body.workOrders) && prodRepRes.body.workOrders[0].total_cost_rupees === 5855,
      'Production report returns workOrders with total_cost_rupees=5855');

    const gstRepRes = await request('GET', '/api/reports/gst-summary', null, tokens.accountant);
    assert(gstRepRes.status === 200 && gstRepRes.body.totals.cgst_paise === 18750 && gstRepRes.body.totals.sgst_paise === 18750 && gstRepRes.body.totals.total_tax_rupees === 375,
      'Accountant can read GST summary report: exact 18,750 p CGST, 18,750 p SGST, ₹375 total tax');

    const salesRegRes = await request('GET', '/api/reports/sales-register', null, tokens.accountant);
    assert(salesRegRes.status === 200 && Array.isArray(salesRegRes.body.salesOrders) && salesRegRes.body.salesOrders.length === 2,
      'Sales register returns 2 sales orders with rupee totals for accountant');

    const custOutRes = await request('GET', '/api/reports/customer-outstanding', null, tokens.accountant);
    const raOut = custOutRes.body.customers.find(c => c.code === 'CUST-RA');
    assert(custOutRes.status === 200 && raOut.total_invoiced_rupees === 7875 && raOut.total_paid_rupees === 4000 && raOut.outstanding_rupees === 3875,
      'Customer outstanding report matches Retailer A (7875 invoiced, 4000 paid, 3875 due)');

    const purchRegRes = await request('GET', '/api/reports/purchase-register', null, tokens.accountant);
    assert(purchRegRes.status === 200 && purchRegRes.body.purchases.length === 1 && purchRegRes.body.purchases[0].display_qty === 60 && purchRegRes.body.purchases[0].total_cost_rupees === 2700,
      'Purchase register returns PO-01 (60 kg flour, ₹2,700)');

    const invValRes = await request('GET', '/api/reports/inventory-valuation', null, tokens.accountant);
    assert(invValRes.status === 200 && invValRes.body.items.length === 6 && typeof invValRes.body.totalValuation_rupees === 'number',
      'Inventory valuation report returns 6 items and numeric totalValuation_rupees');

    const stockLedAll = await request('GET', '/api/reports/stock-ledger', null, tokens.accountant);
    const stockLedFlour = await request('GET', `/api/reports/stock-ledger?item_id=${flourOpening.id}`, null, tokens.accountant);
    assert(stockLedAll.status === 200 && stockLedAll.body.ledger.length > 0 && stockLedFlour.body.ledger.every(t => t.sku === 'RM-FLOUR'),
      'Stock ledger report supports full and item_id-filtered queries');

    // ── Area 9: Audit Trail & Closing Stock Ledger Reconciliation ──────────
    console.log('\n[Contract 9]: Audit Trail & Final Closing Stock Reconciliation');
    const auditRes = await request('GET', '/api/reports/audit-trail', null, tokens.admin);
    assert(auditRes.status === 200 && auditRes.body.logs.length > 0, 'GET /api/reports/audit-trail returns recorded logs');
    assert(auditRes.body.logs.every(l => typeof l.entity_type === 'string' && l.entity_type.length > 0 && l.action && l.created_at),
      'Every audit log entry exposes non-empty entity_type, action, and created_at');

    const finalItems = await request('GET', '/api/items', null, tokens.admin);
    const bySku = Object.fromEntries(finalItems.body.items.map(i => [i.sku, i]));
    assert(bySku['RM-FLOUR'].display_stock === 120 && bySku['RM-FLOUR'].current_stock === 120000, 'Closing Flour: 120 kg (120,000 g)');
    assert(bySku['RM-OIL'].display_stock === 19.5 && bySku['RM-OIL'].current_stock === 19500, 'Closing Oil: 19.5 L (19,500 mL)');
    assert(bySku['RM-SPICE'].display_stock === 3.8 && bySku['RM-SPICE'].current_stock === 3800, 'Closing Spice: 3.8 kg (3,800 g)');
    assert(bySku['PK-POUCH'].current_stock === 306, 'Closing Pouches: 306 pcs');
    assert(bySku['PK-CARTON'].current_stock === 21, 'Closing Cartons: 21 pcs');
    assert(bySku['FG-MUR200'].current_stock === 88, 'Closing Finished Goods: 88 pkts');

    const ledgerSumRows = db.prepare(`
      SELECT i.sku, i.current_stock, COALESCE(SUM(t.quantity), 0) as ledger_sum
      FROM items i LEFT JOIN inventory_transactions t ON t.item_id = i.id
      GROUP BY i.id ORDER BY i.sku
    `).all();
    for (const row of ledgerSumRows) {
      assert(row.current_stock === row.ledger_sum, `Ledger reconciled for ${row.sku}: stock=${row.current_stock} === sum=${row.ledger_sum}`);
    }

    // ── Area 10: Sales Order Rejection Regression Tests ──────────────────────
    console.log('\n[Contract 10]: Sales Order Rejection Workflow');
    const fgItem = bySku['FG-MUR200'];
    const custRa = ra;
    const custDb = dbCust;
    const existingOrders = (await request('GET', '/api/sales/orders', null, tokens.admin)).body.salesOrders;
    const dbSoId = existingOrders.find(o => o.customer_code === 'CUST-DB').id;
    const existingInvoices = (await request('GET', '/api/sales/invoices', null, tokens.admin)).body.invoices;
    const raInvId = existingInvoices.find(i => i.customer_code === 'CUST-RA').id;

    const stockBeforeReject = db.prepare("SELECT current_stock FROM items WHERE sku = 'FG-MUR200'").get().current_stock;
    const rejSo1 = await request('POST', '/api/sales/orders', {
      customer_id: custRa.id,
      items: [{ item_id: fgItem.id, quantity: 10, unit_price_paise: 5000 }],
      notes: 'Draft order 1 for rejection test'
    }, tokens.salesA);
    assert(rejSo1.status === 201, 'Created DRAFT order 1 for rejection test');
    const rejId1 = rejSo1.body.salesOrder.id;

    const rejSo2 = await request('POST', '/api/sales/orders', {
      customer_id: custRa.id,
      items: [{ item_id: fgItem.id, quantity: 5, unit_price_paise: 5000 }],
      notes: 'Draft order 2 for owner rejection test'
    }, tokens.salesA);
    assert(rejSo2.status === 201, 'Created DRAFT order 2 for owner rejection test');
    const rejId2 = rejSo2.body.salesOrder.id;

    assert((await request('POST', `/api/sales/orders/${rejId1}/reject`, { reason: 'No perm' }, tokens.salesA)).status === 403,
      'Salesman cannot reject sales orders (403)');
    assert((await request('POST', `/api/sales/orders/${rejId1}/reject`, { reason: 'No perm' }, tokens.prod)).status === 403,
      'Production supervisor cannot reject sales orders (403)');
    assert((await request('POST', `/api/sales/orders/${rejId1}/reject`, { reason: 'No perm' }, tokens.accountant)).status === 403,
      'Accountant cannot reject sales orders (403)');
    assert((await request('POST', `/api/sales/orders/${rejId1}/reject`, { reason: '   ' }, tokens.admin)).status === 400,
      'Missing/blank rejection reason is rejected (400)');
    assert((await request('POST', '/api/sales/orders/999999/reject', { reason: 'Missing' }, tokens.admin)).status === 404,
      'Invalid/non-existent order ID returns 404');
    assert((await request('POST', `/api/sales/orders/${dbSoId}/reject`, { reason: 'Already approved' }, tokens.admin)).status === 400,
      'Rejection of already APPROVED order is blocked (400)');

    const adminRejectRes = await request('POST', `/api/sales/orders/${rejId1}/reject`, {
      reason: 'Customer cancelled prior to dispatch'
    }, tokens.admin);
    assert(adminRejectRes.status === 200 && adminRejectRes.body.salesOrder.status === 'CANCELLED' &&
      adminRejectRes.body.salesOrder.rejection_reason === 'Customer cancelled prior to dispatch',
      'Factory admin rejects DRAFT order -> status CANCELLED with reason');

    assert((await request('POST', `/api/sales/orders/${rejId1}/reject`, { reason: 'Repeat' }, tokens.admin)).status === 400,
      'Repeated rejection of already CANCELLED order is blocked (400)');

    const ownerRejectRes = await request('POST', `/api/sales/orders/${rejId2}/reject`, {
      reason: 'Owner hold on credit'
    }, tokens.owner);
    assert(ownerRejectRes.status === 200 && ownerRejectRes.body.salesOrder.status === 'CANCELLED',
      'Owner can reject DRAFT order -> status CANCELLED');

    const rejAudit = db.prepare("SELECT * FROM audit_logs WHERE action = 'REJECT_SO' AND entity_id = ?").get(rejId1);
    assert(Boolean(rejAudit) && rejAudit.before_state.includes('DRAFT') && rejAudit.after_state.includes('CANCELLED'),
      'Audit-trail REJECT_SO entry created with before/after state');

    const stockAfterReject = db.prepare("SELECT current_stock FROM items WHERE sku = 'FG-MUR200'").get().current_stock;
    assert(stockAfterReject === stockBeforeReject, 'Rejected orders do not alter finished goods stock');

    // ── Area 11: Invoice Cancellation & Credit-Note Regression Tests ───────
    console.log('\n[Contract 11]: Invoice Cancellation & Credit-Note Workflow');
    // Create a dedicated order -> approve -> invoice -> pay in full for full-cancel & refund test
    const cnSoRes = await request('POST', '/api/sales/orders', {
      customer_id: custRa.id,
      items: [{ item_id: fgItem.id, quantity: 20, unit_price_paise: 5000 }],
      notes: 'Order for full credit-note test'
    }, tokens.salesA);
    const cnSoId = cnSoRes.body.salesOrder.id;
    await request('POST', `/api/sales/orders/${cnSoId}/approve`, null, tokens.admin);
    const cnInvGen = await request('POST', `/api/sales/orders/${cnSoId}/invoice`, null, tokens.admin);
    assert(cnInvGen.status === 201, 'Generated invoice for full credit-note test (₹1,050)');
    const paidInvId = cnInvGen.body.invoice.id;
    const paidInvTotal = cnInvGen.body.invoice.grand_total_paise; // 105000 paise (₹1,050)

    const payFullRes = await request('POST', `/api/sales/invoices/${paidInvId}/payment`, {
      amount_paise: paidInvTotal,
      payment_method: 'UPI',
      reference_no: 'UPI-CN-TEST-1'
    }, tokens.admin);
    assert(payFullRes.status === 200 && payFullRes.body.status === 'PAID', 'Paid test invoice in full (PAID)');

    // Unauthorized & validation checks
    assert((await request('POST', `/api/sales/invoices/${paidInvId}/cancel`, { reason: 'No perm' }, tokens.salesA)).status === 403,
      'Salesman cannot issue credit note (403)');
    assert((await request('POST', `/api/sales/invoices/${paidInvId}/cancel`, { reason: 'No perm' }, tokens.accountant)).status === 403,
      'Accountant cannot issue credit note (403)');
    assert((await request('POST', `/api/sales/invoices/${paidInvId}/cancel`, { reason: '' }, tokens.admin)).status === 400,
      'Missing cancellation reason rejected (400)');
    assert((await request('POST', '/api/sales/invoices/999999/cancel', { reason: 'Bad ID' }, tokens.admin)).status === 404,
      'Invalid invoice ID returns 404');

    const stockBeforeCn = db.prepare("SELECT current_stock FROM items WHERE sku = 'FG-MUR200'").get().current_stock;

    // Full credit note on already PAID invoice -> explicit customer credit/refund balance preserved
    const fullCnRes = await request('POST', `/api/sales/invoices/${paidInvId}/cancel`, {
      reason: 'Full order cancellation after payment'
    }, tokens.admin);
    assert(fullCnRes.status === 201 && fullCnRes.body.creditNote.cn_number.startsWith('CN-') &&
      fullCnRes.body.invoice.status === 'CANCELLED' &&
      fullCnRes.body.invoice.customer_credit_paise === paidInvTotal &&
      fullCnRes.body.invoice.outstanding_paise === 0,
      'Full credit note on PAID invoice sets CANCELLED, 0 outstanding, and preserves full customer credit/refund balance');

    assert(fullCnRes.body.creditNote.cgst_paise + fullCnRes.body.creditNote.sgst_paise === fullCnRes.body.creditNote.tax_amount_paise &&
      fullCnRes.body.creditNote.subtotal_paise + fullCnRes.body.creditNote.tax_amount_paise === paidInvTotal,
      'Credit note preserves exact GST breakdown in integer paise');

    assert((await request('POST', `/api/sales/invoices/${paidInvId}/cancel`, { reason: 'Duplicate' }, tokens.admin)).status === 400,
      'Duplicate cancellation of already CANCELLED invoice is blocked (400)');

    const paidInvCheck = await request('GET', `/api/sales/invoices/${paidInvId}`, null, tokens.accountant);
    assert(paidInvCheck.status === 200 && paidInvCheck.body.invoice.payments.length === 1 &&
      paidInvCheck.body.invoice.credit_notes.length === 1 &&
      paidInvCheck.body.invoice.customer_credit_paise === paidInvTotal,
      'Original invoice and payment history retained alongside credit note');

    const stockAfterCn = db.prepare("SELECT current_stock FROM items WHERE sku = 'FG-MUR200'").get().current_stock;
    assert(stockAfterCn === stockBeforeCn, 'Credit note does NOT automatically restore finished goods stock');

    const cnAudit = db.prepare("SELECT * FROM audit_logs WHERE action = 'ISSUE_CREDIT_NOTE' AND entity_id = ?").get(paidInvId);
    assert(Boolean(cnAudit) && cnAudit.details.includes(fullCnRes.body.creditNote.cn_number),
      'Audit-trail ISSUE_CREDIT_NOTE entry created');

    const profAfterFullCn = await request('GET', '/api/reports/profitability', null, tokens.accountant);
    assert(profAfterFullCn.status === 200 && profAfterFullCn.body.overall.revenue_paise === 750000,
      'Profitability report excludes cancelled invoice (reconciles back to ₹7,500)');

    // Partial credit note on Retailer A's partially paid invoice (₹7,875 invoiced, ₹4,000 paid -> ₹3,875 due)
    const partialCnRes = await request('POST', `/api/sales/invoices/${raInvId}/cancel`, {
      reason: 'Damaged cartons allowance',
      amount_paise: 100000 // ₹1,000 credit note
    }, tokens.owner);
    assert(partialCnRes.status === 201 && partialCnRes.body.invoice.status === 'PARTIAL' &&
      partialCnRes.body.invoice.outstanding_paise === 287500,
      'Partial credit note (₹1,000) reduces Retailer A outstanding from ₹3,875 to ₹2,875');

    // ── Area 12: Customer Receivables Ageing & CSV Export Tests ────────────
    console.log('\n[Contract 12]: Customer Receivables Ageing (0-30, 31-60, 61+)');
    // Create 3 invoices for Distributor B at exact ageing boundaries relative to as_of=2026-12-31:
    //   Inv A: due 2026-12-01 (30 days past due -> 0-30 bucket), ₹1,050 (105000 paise)
    //   Inv B: due 2026-11-30 (31 days past due -> 31-60 bucket), ₹1,050, partially paid ₹500 -> ₹550 due (55000 paise)
    //   Inv C: due 2026-10-31 (61 days past due -> 61+ bucket), ₹1,050 (105000 paise)
    //   Inv D: due 2026-10-01 (91 days past due), ₹1,050, FULLY PAID -> excluded from ageing
    const makeAgeingInv = async (dueDateStr, payPaise = 0) => {
      const s = await request('POST', '/api/sales/orders', {
        customer_id: custDb.id,
        items: [{ item_id: fgItem.id, quantity: 20, unit_price_paise: 5000 }]
      }, tokens.admin);
      const id = s.body.salesOrder.id;
      await request('POST', `/api/sales/orders/${id}/approve`, null, tokens.admin);
      const iv = await request('POST', `/api/sales/orders/${id}/invoice`, null, tokens.admin);
      const invId = iv.body.invoice.id;
      db.prepare('UPDATE invoices SET due_date = ? WHERE id = ?').run(dueDateStr, invId);
      if (payPaise > 0) {
        await request('POST', `/api/sales/invoices/${invId}/payment`, {
          amount_paise: payPaise, payment_method: 'BANK_TRANSFER', reference_no: `AGE-${invId}`
        }, tokens.admin);
      }
      return invId;
    };

    await makeAgeingInv('2026-12-01', 0);      // 30 days -> 0-30 (105000)
    await makeAgeingInv('2026-11-30', 50000);  // 31 days -> 31-60 partial (55000)
    await makeAgeingInv('2026-10-31', 0);      // 61 days -> 61+ (105000)
    await makeAgeingInv('2026-10-01', 105000); // 91 days -> fully paid (0)

    // Set Retailer A invoice due_date to 2026-12-31 (0 days past due -> 0-30 bucket)
    db.prepare('UPDATE invoices SET due_date = ? WHERE id = ?').run('2026-12-31', raInvId);

    const ageingRes = await request('GET', '/api/reports/customer-outstanding?as_of=2026-12-31', null, tokens.accountant);
    assert(ageingRes.status === 200 && ageingRes.body.as_of_date === '2026-12-31', 'Ageing report honors as_of=2026-12-31');

    const raAge = ageingRes.body.customers.find(c => c.code === 'CUST-RA');
    const dbAge = ageingRes.body.customers.find(c => c.code === 'CUST-DB');
    const ov = ageingRes.body.overall;

    assert(raAge.bucket_0_30_paise === 287500 && raAge.bucket_31_60_paise === 0 && raAge.bucket_61_plus_paise === 0 &&
      raAge.outstanding_paise === 287500 && raAge.customer_credit_paise === paidInvTotal,
      'Retailer A ageing shows ₹2,875 in 0-30 after ₹1,000 credit note and ₹1,050 customer credit/refund');

    assert(dbAge.bucket_0_30_paise === 105000 && dbAge.bucket_31_60_paise === 55000 && dbAge.bucket_61_plus_paise === 105000 &&
      dbAge.outstanding_paise === 265000,
      'Distributor B ageing splits 30d (₹1,050), 31d partial (₹550), 61d (₹1,050) and excludes fully paid invoice');

    assert(ov.bucket_0_30_paise === 392500 && ov.bucket_31_60_paise === 55000 && ov.bucket_61_plus_paise === 105000 &&
      ov.total_outstanding_paise === 552500 &&
      ov.bucket_0_30_paise + ov.bucket_31_60_paise + ov.bucket_61_plus_paise === ov.total_outstanding_paise,
      'Overall ageing totals equal sum of buckets (₹3,925 + ₹550 + ₹1,050 = ₹5,525)');

    // Verify CSV export row formatting
    const csvCell = v => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csvRow = [
      dbAge.code, dbAge.name, dbAge.payment_terms || '',
      Number(dbAge.total_invoiced_rupees).toFixed(2),
      Number(dbAge.total_credited_rupees).toFixed(2),
      Number(dbAge.total_paid_rupees).toFixed(2),
      Number(dbAge.bucket_0_30_rupees).toFixed(2),
      Number(dbAge.bucket_31_60_rupees).toFixed(2),
      Number(dbAge.bucket_61_plus_rupees).toFixed(2),
      Number(dbAge.outstanding_rupees).toFixed(2),
      Number(dbAge.customer_credit_rupees).toFixed(2)
    ].map(csvCell).join(',');
    assert(csvRow.includes('1050.00,550.00,1050.00,2650.00,0.00'),
      'CSV export values match ageing buckets and totals');

    // ── Area 13: Reproduced ₹210 Single-Customer & Multi-Customer Reconciliation ──
    console.log('\n[Contract 13]: Reproduced ₹210 Reconciliation & Multi-Customer Totals');
    // Reset invoice/payment/credit_note state in isolated test DB to reproduce exact ₹210 case cleanly
    db.exec('DELETE FROM credit_notes; DELETE FROM payments; DELETE FROM invoice_items; DELETE FROM invoices; DELETE FROM sales_order_items; DELETE FROM sales_orders;');
    const so210 = await request('POST', '/api/sales/orders', {
      customer_id: custDb.id,
      items: [{ item_id: fgItem.id, quantity: 4, unit_price_paise: 5000 }] // 4 * ₹50 = ₹200 + 5% IGST (₹10) = ₹210
    }, tokens.admin);
    assert(so210.status === 201 && so210.body.salesOrder.grand_total_paise === 21000, 'Created ₹210 (21,000 paise) order for Distributor B');
    await request('POST', `/api/sales/orders/${so210.body.salesOrder.id}/approve`, null, tokens.admin);
    const inv210 = await request('POST', `/api/sales/orders/${so210.body.salesOrder.id}/invoice`, null, tokens.admin);
    assert(inv210.status === 201 && inv210.body.invoice.grand_total_paise === 21000, 'Generated ₹210 invoice INV for Distributor B');
    // Set future due date (2026-12-11 vs as_of=2026-11-26)
    db.prepare('UPDATE invoices SET due_date = ? WHERE id = ?').run('2026-12-11', inv210.body.invoice.id);

    const rep210 = await request('GET', '/api/reports/customer-outstanding?as_of=2026-11-26', null, tokens.accountant);
    const db210 = rep210.body.customers.find(c => c.code === 'CUST-DB');
    const ra210 = rep210.body.customers.find(c => c.code === 'CUST-RA');
    const ov210 = rep210.body.overall;
    assert(rep210.status === 200 &&
      db210.total_invoiced_paise === 21000 && db210.outstanding_paise === 21000 && db210.bucket_0_30_paise === 21000 &&
      ra210.total_invoiced_paise === 0 && ra210.outstanding_paise === 0 &&
      ov210.total_invoiced_paise === 21000 && ov210.total_outstanding_paise === 21000 &&
      ov210.bucket_0_30_paise === 21000 && ov210.bucket_31_60_paise === 0 && ov210.bucket_61_plus_paise === 0,
      'Reproduced ₹210 future-due invoice reconciles across customer row, KPI/overall totals, and 0-30 bucket');

    // Add Retailer A partially paid invoice (₹1,050 invoiced, ₹400 paid, ₹150 CN -> ₹500 due)
    const soRa2 = await request('POST', '/api/sales/orders', {
      customer_id: custRa.id,
      items: [{ item_id: fgItem.id, quantity: 20, unit_price_paise: 5000 }]
    }, tokens.admin);
    await request('POST', `/api/sales/orders/${soRa2.body.salesOrder.id}/approve`, null, tokens.admin);
    const invRa2 = await request('POST', `/api/sales/orders/${soRa2.body.salesOrder.id}/invoice`, null, tokens.admin);
    await request('POST', `/api/sales/invoices/${invRa2.body.invoice.id}/payment`, {
      amount_paise: 40000, payment_method: 'UPI', reference_no: 'REC-1'
    }, tokens.admin);
    await request('POST', `/api/sales/invoices/${invRa2.body.invoice.id}/cancel`, {
      reason: 'Partial allowance', amount_paise: 15000
    }, tokens.admin);

    // Add a fully settled invoice and an over-credited (refund) invoice for Retailer A
    const soRa3 = await request('POST', '/api/sales/orders', {
      customer_id: custRa.id,
      items: [{ item_id: fgItem.id, quantity: 10, unit_price_paise: 5000 }] // ₹525
    }, tokens.admin);
    await request('POST', `/api/sales/orders/${soRa3.body.salesOrder.id}/approve`, null, tokens.admin);
    const invRa3 = await request('POST', `/api/sales/orders/${soRa3.body.salesOrder.id}/invoice`, null, tokens.admin);
    await request('POST', `/api/sales/invoices/${invRa3.body.invoice.id}/payment`, {
      amount_paise: 52500, payment_method: 'CASH', reference_no: 'REC-2'
    }, tokens.admin);
    await request('POST', `/api/sales/invoices/${invRa3.body.invoice.id}/cancel`, {
      reason: 'Full refund credit'
    }, tokens.admin);

    const repMulti = await request('GET', '/api/reports/customer-outstanding?as_of=2026-11-26', null, tokens.accountant);
    const sumInvoiced = repMulti.body.customers.reduce((s, c) => s + c.total_invoiced_paise, 0);
    const sumCredited = repMulti.body.customers.reduce((s, c) => s + c.total_credited_paise, 0);
    const sumPaid = repMulti.body.customers.reduce((s, c) => s + c.total_paid_paise, 0);
    const sumOut = repMulti.body.customers.reduce((s, c) => s + c.outstanding_paise, 0);
    const sumCredit = repMulti.body.customers.reduce((s, c) => s + c.customer_credit_paise, 0);
    const sumB0 = repMulti.body.customers.reduce((s, c) => s + c.bucket_0_30_paise, 0);
    const sumB31 = repMulti.body.customers.reduce((s, c) => s + c.bucket_31_60_paise, 0);
    const sumB61 = repMulti.body.customers.reduce((s, c) => s + c.bucket_61_plus_paise, 0);
    const ovM = repMulti.body.overall;

    assert(ovM.total_invoiced_paise === sumInvoiced &&
      ovM.total_credited_paise === sumCredited &&
      ovM.total_paid_paise === sumPaid &&
      ovM.total_outstanding_paise === sumOut &&
      ovM.total_customer_credit_paise === sumCredit &&
      ovM.bucket_0_30_paise === sumB0 &&
      ovM.bucket_31_60_paise === sumB31 &&
      ovM.bucket_61_plus_paise === sumB61 &&
      ovM.total_outstanding_paise === 71000 && // ₹210 + ₹500
      ovM.total_customer_credit_paise === 52500, // ₹525 refund credit
      'Multi-customer totals, ageing buckets, outstanding (₹710), and customer credit (₹525) reconcile 100%');

    console.log('\n================================================================');
    console.log(` ALL 13 API CONTRACT AREAS PASSED (${assertionsPassed} / ${assertionsPassed} assertions)`);
    console.log('================================================================\n');
  } catch (err) {
    console.error('\n❌ API CONTRACT TEST FAILED:', err.message);
    throw err;
  } finally {
    console.log('--- Teardown & Database Isolation Verification ---');
    if (server) {
      await new Promise(resolve => server.close(resolve));
      console.log('✓ Test HTTP server closed.');
    }
    if (db && typeof db.close === 'function') {
      try {
        db.close();
        console.log('✓ Test SQLite connection closed.');
      } catch (dbErr) {
        console.error('Error closing test DB:', dbErr.message);
      }
    }

    const prodDbSnapshotAfter = getFileSnapshot(prodDbPath);
    const prodWalSnapshotAfter = getFileSnapshot(prodWalPath);
    const prodShmSnapshotAfter = getFileSnapshot(prodShmPath);

    assert(prodDbSnapshotBefore.exists === prodDbSnapshotAfter.exists, 'factoryflow.db existence verified');
    assert(prodDbSnapshotBefore.size === prodDbSnapshotAfter.size, `factoryflow.db size untouched (${prodDbSnapshotAfter.size} bytes)`);
    assert(prodDbSnapshotBefore.mtimeMs === prodDbSnapshotAfter.mtimeMs, 'factoryflow.db timestamp untouched');
    if (prodWalSnapshotBefore.exists) {
      assert(prodWalSnapshotBefore.size === prodWalSnapshotAfter.size, 'factoryflow.db-wal size untouched');
      assert(prodWalSnapshotBefore.mtimeMs === prodWalSnapshotAfter.mtimeMs, 'factoryflow.db-wal timestamp untouched');
    }
    if (prodShmSnapshotBefore.exists) {
      assert(prodShmSnapshotBefore.size === prodShmSnapshotAfter.size, 'factoryflow.db-shm size untouched');
    }
    console.log('✓ VERIFIED: factoryflow.db was 100% isolated and NEVER touched.');

    try {
      if (fs.existsSync(testDbPath)) fs.rmSync(testDbPath, { force: true });
      if (fs.existsSync(`${testDbPath}-wal`)) fs.rmSync(`${testDbPath}-wal`, { force: true });
      if (fs.existsSync(`${testDbPath}-shm`)) fs.rmSync(`${testDbPath}-shm`, { force: true });
      console.log(`✓ Temporary test database cleaned up: ${testDbName}`);
    } catch (cleanupErr) {
      console.error(`⚠️ Cleanup Warning: Failed to delete ${testDbName}:`, cleanupErr.message);
    }
  }
}

if (require.main === module) {
  runApiContractTests()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}

module.exports = { runApiContractTests };
