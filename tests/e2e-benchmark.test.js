/**
 * End-to-End Benchmark Verification Test (tests/e2e-benchmark.test.js)
 * -------------------------------------------------------------------
 * Official NIT Tiruchirappalli Murukku 200g Food Processing Benchmark.
 *
 * STRICT SAFETY MANDATES:
 * 1. Complete Database Isolation: Sets process.env.DB_PATH to a temporary
 *    unique file BEFORE any application modules are imported.
 * 2. Dedicated Port: Runs on isolated test port 3199 to prevent port contention.
 * 3. Zero-Production Mutation: factoryflow.db is never opened, dropped, or modified.
 *    Size and timestamps of factoryflow.db are verified before and after execution.
 * 4. Reliable Teardown: Server and SQLite handles closed in a guaranteed finally block.
 *
 * VALIDATION PHASES:
 *   Phase 1: System Health, 5-Role Authentication & RBAC Mutation Guard
 *   Phase 2: Master Data Opening Balances & Stock Ledger Reconciliation
 *   Phase 3: Raw Material Purchase & Exact Weighted-Average Costing (WAC)
 *   Phase 4: Work Order Production Run, Actual Consumptions, Scrap & Costing
 *   Phase 5: Sales Order for Retailer A (TN-33), 5% Tax Invoice & Partial Payment
 *   Phase 6: Sales Order for Distributor B (KA-29), Stock Shortage & IGST Check
 *   Phase 7: Final Closing Stock Verification & Complete Ledger Reconciliation
 *   Phase 8: Transaction Atomicity & Duplicate Operation Safeguards
 */

const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

// ── Step 1: Enforce Database & Port Isolation BEFORE ANY Module Requires ──
const TEST_PORT = 3199;
const testDbName = `factoryflow.test.${Date.now()}.${process.pid}.db`;
const testDbPath = path.join(__dirname, '..', testDbName);

// Set isolation environment variables
process.env.DB_PATH = testDbPath;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';

// Verify isolation is active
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

// ── Step 3: Require Application Modules (Bind Exclusively to Isolated DB) ──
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

function assert(condition, message) {
  if (!condition) {
    console.error(`\n❌ ASSERTION FAILED: ${message}`);
    throw new Error(`Assertion Failed: ${message}`);
  }
  console.log(`  ✓ ${message}`);
}

// ── Main Test Runner ───────────────────────────────────────────────────────
async function runBenchmarkTests() {
  console.log('================================================================');
  console.log(' FactoryFlow: Isolated Automated End-to-End Benchmark Suite');
  console.log(` Database Target: ${testDbName} (Isolated Temporary Test DB)`);
  console.log(` Production DB:   factoryflow.db (Protected & Untouched)`);
  console.log(` Test Server:     http://localhost:${TEST_PORT}`);
  console.log('================================================================\n');

  let server;
  let testDbCleaned = false;

  try {
    // Populate the isolated test database with deterministic Murukku seed data
    console.log('[Setup]: Initializing isolated schema and seed dataset...');
    seedDatabase();
    console.log('✓ Isolated test database initialized and seeded.\n');

    // Start isolated test server
    server = http.createServer(app);
    await new Promise((resolve, reject) => {
      server.listen(TEST_PORT, () => resolve());
      server.on('error', reject);
    });
    console.log(`✓ Test HTTP server listening on port ${TEST_PORT}.\n`);

    // ──────────────────────────────────────────────────────────────────────────
    // Phase 1: Health, 5-Role Authentication & RBAC Mutation Guard
    // ──────────────────────────────────────────────────────────────────────────
    console.log('[Phase 1]: System Health, 5-Role Authentication & RBAC Guard');
    const healthRes = await request('GET', '/api/health');
    assert(healthRes.status === 200, 'Health check returns 200 OK');
    assert(healthRes.body.status === 'online', 'Server status is online');

    const rolesToTest = [
      { role: 'owner', email: 'owner@factoryflow.local' },
      { role: 'factory_admin', email: 'admin@factoryflow.local' },
      { role: 'production_supervisor', email: 'production@factoryflow.local' },
      { role: 'salesman_a', email: 'salesmana@factoryflow.local' },
      { role: 'salesman_b', email: 'salesmanb@factoryflow.local' },
      { role: 'accountant', email: 'accountant@factoryflow.local' }
    ];

    const tokens = {};
    for (const r of rolesToTest) {
      const loginRes = await request('POST', '/api/auth/login', {
        email: r.email,
        password: 'password123'
      });
      assert(loginRes.status === 200, `Login successful for ${r.role} (${r.email})`);
      assert(Boolean(loginRes.body.token), `Valid JWT token generated for ${r.role}`);
      tokens[r.role] = loginRes.body.token;
    }

    // RBAC: Accountant must be strictly read-only on all mutations
    const acctMutation = await request('POST', '/api/inventory/adjustment', {
      item_id: 1,
      qty_base: 10,
      reason: 'Unauthorized test adjustment'
    }, tokens['accountant']);
    assert(acctMutation.status === 403, 'RBAC Guard: Accountant mutation attempt blocked with 403 Forbidden');
    assert(acctMutation.body.error === 'Accountant role is read-only.', 'Accountant read-only error message verified');

    // ──────────────────────────────────────────────────────────────────────────
    // Phase 2: Opening Balances & Stock Ledger Reconciliation
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n[Phase 2]: Master Data Opening Balances & Ledger Reconciliation');
    const itemsRes = await request('GET', '/api/items', null, tokens['factory_admin']);
    assert(itemsRes.status === 200, 'Items catalog fetched successfully');
    const itemsList = itemsRes.body.items;
    assert(itemsList.length === 6, 'Master catalog contains exact 6 items (3 RM, 2 PK, 1 FG)');

    const itemMap = {};
    itemsList.forEach(i => { itemMap[i.sku] = i; });

    // Verify exact opening quantities and unit costs
    assert(itemMap['RM-FLOUR'].current_stock === 100000, 'Flour opening stock: 100,000 g (100 kg)');
    assert(itemMap['RM-FLOUR'].unit_cost_cp === 420000, 'Flour opening cost: 420,000 cp/kg (₹42.00/kg)');

    assert(itemMap['RM-OIL'].current_stock === 30000, 'Oil opening stock: 30,000 mL (30 L)');
    assert(itemMap['RM-OIL'].unit_cost_cp === 1400000, 'Oil opening cost: 1,400,000 cp/L (₹140.00/L)');

    assert(itemMap['RM-SPICE'].current_stock === 5000, 'Spice Mix opening stock: 5,000 g (5 kg)');
    assert(itemMap['RM-SPICE'].unit_cost_cp === 2000000, 'Spice Mix opening cost: 2,000,000 cp/kg (₹200.00/kg)');

    assert(itemMap['PK-POUCH'].current_stock === 500, 'Pouches opening stock: 500 pcs');
    assert(itemMap['PK-POUCH'].unit_cost_cp === 25000, 'Pouches opening cost: 25,000 cp/pc (₹2.50/pc)');

    assert(itemMap['PK-CARTON'].current_stock === 30, 'Cartons opening stock: 30 pcs');
    assert(itemMap['PK-CARTON'].unit_cost_cp === 150000, 'Cartons opening cost: 150,000 cp/pc (₹15.00/pc)');

    assert(itemMap['FG-MUR200'].current_stock === 50, 'Finished Murukku 200g opening stock: 50 pkts');
    assert(itemMap['FG-MUR200'].selling_price_paise === 5000, 'Murukku 200g selling price: 5,000 paise (₹50.00/pkt)');

    // Verify opening inventory ledger entries
    const ledgerRes = await request('GET', '/api/inventory/ledger', null, tokens['factory_admin']);
    assert(ledgerRes.status === 200, 'Inventory ledger fetched');
    assert(ledgerRes.body.transactions.length === 6, 'Ledger contains exactly 6 opening balance entries');
    ledgerRes.body.transactions.forEach(t => {
      assert(t.type === 'OPENING_BALANCE', `Ledger entry ${t.id} type is OPENING_BALANCE`);
      assert(t.quantity === t.balance_after, `Ledger entry ${t.id} quantity matches balance_after`);
    });

    // Verify BOM definition
    const bomsRes = await request('GET', '/api/boms', null, tokens['factory_admin']);
    assert(bomsRes.status === 200, 'BOM list fetched');
    assert(bomsRes.body.boms.length === 1, 'Found active BOM (BOM-MUR-001)');
    const activeBom = bomsRes.body.boms[0];
    assert(activeBom.expected_output === 200, 'BOM expected output is 200 packets per batch');

    // ──────────────────────────────────────────────────────────────────────────
    // Phase 3: Raw Material Purchase & Weighted-Average Costing (WAC)
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n[Phase 3]: Raw Material Purchase & Weighted-Average Costing (WAC)');
    // Benchmark Step 1: Purchase 60 kg flour @ ₹45/kg
    const poRes = await request('POST', '/api/inventory/purchase', {
      item_id: itemMap['RM-FLOUR'].id,
      quantity_display: 60,
      unit_cost_rupees: 45,
      supplier_name: 'Murugan Flour Mills',
      notes: 'NIT Benchmark PO-01: 60 kg Flour @ ₹45/kg'
    }, tokens['factory_admin']);

    assert(poRes.status === 201, 'Purchase PO-01 recorded successfully with HTTP 201');
    assert(poRes.body.purchase.new_stock_base === 160000, 'Flour stock incremented to 160,000 g (160 kg)');

    // Exact WAC verification:
    // (100 kg * 420,000 cp + 60 kg * 450,000 cp) / 160 kg = 431,250 cp/kg = ₹43.125/kg
    assert(poRes.body.purchase.new_wac_cp === 431250, 'Flour WAC calculated as exactly 431,250 cp/kg (zero premature rounding)');
    assert(poRes.body.purchase.new_wac_rupees === 43.125, 'Flour WAC rupees representation is exactly ₹43.125/kg');

    // Verify in master items endpoint
    const itemsAfterPo = await request('GET', '/api/items', null, tokens['factory_admin']);
    const flourAfterPo = itemsAfterPo.body.items.find(i => i.sku === 'RM-FLOUR');
    assert(flourAfterPo.current_stock === 160000, 'Flour current_stock updated in DB (160,000 g)');
    assert(flourAfterPo.unit_cost_cp === 431250, 'Flour unit_cost_cp persisted in DB (431,250 cp)');

    // ──────────────────────────────────────────────────────────────────────────
    // Phase 4: Production Run, Actual Consumptions, Scrap & Costing
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n[Phase 4]: Work Order Production Run, Actual Consumption & Costing');
    const wcRes = await request('GET', '/api/work-centers', null, tokens['production_supervisor']);
    assert(wcRes.status === 200, 'Work centers fetched');
    const wcId = wcRes.body.workCenters[0].id;

    // 1. Create Work Order
    const createWoRes = await request('POST', '/api/production/work-orders', {
      item_id: itemMap['FG-MUR200'].id,
      bom_id: activeBom.id,
      work_center_id: wcId,
      target_qty: 200,
      planned_start: new Date().toISOString()
    }, tokens['production_supervisor']);
    assert(createWoRes.status === 201, 'Work Order created in DRAFT status');
    const woId = createWoRes.body.workOrder.id;
    const woNumber = createWoRes.body.workOrder.wo_number;

    // 2. Confirm Work Order
    const confirmWoRes = await request('POST', `/api/production/work-orders/${woId}/confirm`, {}, tokens['production_supervisor']);
    assert(confirmWoRes.status === 200, `Work Order ${woNumber} confirmed`);

    // 3. Issue Actual Materials
    // Benchmark Step 2: Issue actual materials:
    // - Flour: 40 kg (40,000 g)
    // - Oil: 10.5 L (10,500 mL) -> 0.5 L above standard (+5.00% variance)
    // - Spice: 1.2 kg (1,200 g)
    // - Pouches: 194 pcs (188 good packets + 6 damaged)
    // - Cartons: 9 pcs (9 used)
    const issueRes = await request('POST', `/api/production/work-orders/${woId}/issue`, {
      materials: [
        { component_item_id: itemMap['RM-FLOUR'].id, issued_qty: 40000 },
        { component_item_id: itemMap['RM-OIL'].id, issued_qty: 10500 },
        { component_item_id: itemMap['RM-SPICE'].id, issued_qty: 1200 },
        { component_item_id: itemMap['PK-POUCH'].id, issued_qty: 194 },
        { component_item_id: itemMap['PK-CARTON'].id, issued_qty: 9 }
      ]
    }, tokens['production_supervisor']);

    assert(issueRes.status === 200, 'Materials issued atomically and status updated to IN_PROGRESS');
    // Material cost check:
    // Flour:  40,000 * 431,250 / 100,000 = 172,500 paise (₹1,725.00)
    // Oil:    10,500 * 1,400,000 / 100,000 = 147,000 paise (₹1,470.00)
    // Spice:   1,200 * 2,000,000 / 100,000 =  24,000 paise (₹240.00)
    // Pouch:     194 * 25,000 / 100        =  48,500 paise (₹485.00)
    // Carton:      9 * 150,000 / 100       =  13,500 paise (₹135.00)
    // Total Material Cost = 405,500 paise = ₹4,055.00
    assert(issueRes.body.material_cost_paise === 405500, 'Total material cost calculated as exactly 405,500 paise (₹4,055.00)');
    assert(issueRes.body.material_cost_rupees === 4055, 'Total material cost rupees is ₹4,055.00');

    // 4. Complete Work Order
    // Benchmark Step 3 & Step 8:
    // - 188 good packets produced
    // - 6 damaged pouches
    // - 9 cartons used
    // - Labour: ₹1,200 (120,000 paise)
    // - Gas/power: ₹600 (60,000 paise)
    const completeWoRes = await request('POST', `/api/production/work-orders/${woId}/complete`, {
      completed_qty: 188,
      damaged_pouches: 6,
      cartons_used: 9,
      labour_cost_paise: 120000,
      overhead_cost_paise: 60000,
      variance_notes: 'Yield -6%, Oil variance +5%, Carton capacity discrepancy (9 cartons for 188 pkts) logged per benchmark'
    }, tokens['production_supervisor']);

    assert(completeWoRes.status === 200, 'Work Order marked COMPLETED');
    const summary = completeWoRes.body.summary;

    // Total batch cost check:
    // Material ₹4,055 + Labour ₹1,200 + Overhead ₹600 = ₹5,855.00 (585,500 paise)
    assert(summary.total_production_cost_paise === 585500, 'Total production batch cost is authoritative: exactly 585,500 paise (₹5,855.00)');
    assert(summary.total_production_cost_rupees === 5855, 'Total production cost rupees is ₹5,855.00');

    // Unit cost per good packet check:
    // 585,500 / 188 = 3,114.36 paise -> 311,436 cp -> ₹31.14 displayed
    assert(summary.unit_cost_cp === 311436, 'Unit cost is 311,436 cp/pkt (₹31.1436)');
    assert(summary.unit_cost_rupees === 31.1436, 'Unit cost rupees representation is ₹31.1436 (~₹31.14)');

    // Yield and variance assertions:
    assert(summary.production_yield_pct === 94, 'Production Yield is exactly 94.00% (188 / 200)');
    assert(summary.packaging_yield_pct === 96.91, 'Packaging Yield is exactly 96.91% (188 / 194)');

    // Verify finished goods stock increment: 50 opening + 188 produced = 238 packets
    const itemsAfterProd = await request('GET', '/api/items', null, tokens['factory_admin']);
    const fgAfterProd = itemsAfterProd.body.items.find(i => i.sku === 'FG-MUR200');
    assert(fgAfterProd.current_stock === 238, 'Finished Goods stock incremented to 238 packets (50 + 188)');

    // ──────────────────────────────────────────────────────────────────────────
    // Phase 5: Retailer A Sales, 5% Tax Invoicing & Partial Payment
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n[Phase 5]: Retailer A Sales, 5% Tax Invoicing & Partial Payment');
    const custRes = await request('GET', '/api/customers', null, tokens['factory_admin']);
    const retailerA = custRes.body.customers.find(c => c.code === 'CUST-RA');
    const distributorB = custRes.body.customers.find(c => c.code === 'CUST-DB');

    // 1. Salesman A creates Sales Order for Retailer A (150 packets @ ₹50)
    const createSoRes = await request('POST', '/api/sales/orders', {
      customer_id: retailerA.id,
      items: [
        { item_id: itemMap['FG-MUR200'].id, quantity: 150, unit_price_paise: 5000 }
      ],
      notes: 'NIT Benchmark Order: 150 packets for Retailer A (Tamil Nadu)'
    }, tokens['salesman_a']);

    assert(createSoRes.status === 201, 'Sales Order created for Retailer A in DRAFT status');
    const soAId = createSoRes.body.salesOrder.id;
    const soANumber = createSoRes.body.salesOrder.so_number;

    // Subtotal: 150 * 5,000 = 750,000 paise (₹7,500.00)
    // CGST (2.5%): 18,750 paise (₹187.50)
    // SGST (2.5%): 18,750 paise (₹187.50)
    // Grand Total: 787,500 paise (₹7,875.00)
    assert(createSoRes.body.salesOrder.subtotal_paise === 750000, 'SO Subtotal: 750,000 paise (₹7,500.00)');
    assert(createSoRes.body.salesOrder.tax.taxType === 'CGST_SGST', 'Tax Type: CGST_SGST (Intrastate Tamil Nadu)');
    assert(createSoRes.body.salesOrder.tax.cgst === 18750, 'CGST (2.5%): 18,750 paise (₹187.50)');
    assert(createSoRes.body.salesOrder.tax.sgst === 18750, 'SGST (2.5%): 18,750 paise (₹187.50)');
    assert(createSoRes.body.salesOrder.tax.igst === 0, 'IGST: 0 paise');
    assert(createSoRes.body.salesOrder.grand_total_paise === 787500, 'SO Grand Total: 787,500 paise (₹7,875.00)');

    // 2. Factory Admin Approves Order
    const approveSoRes = await request('POST', `/api/sales/orders/${soAId}/approve`, {}, tokens['factory_admin']);
    assert(approveSoRes.status === 200, `Sales Order ${soANumber} approved`);

    // 3. Factory Admin Generates Official GST Invoice
    const invoiceRes = await request('POST', `/api/sales/orders/${soAId}/invoice`, {}, tokens['factory_admin']);
    assert(invoiceRes.status === 201, 'Official GST Tax Invoice generated');
    const invAId = invoiceRes.body.invoice.id;
    const invANumber = invoiceRes.body.invoice.invoice_number;
    assert(invoiceRes.body.invoice.grand_total_paise === 787500, 'Invoice total matches SO total (₹7,875.00)');

    // 4. Goods Dispatch: Deducts Finished Goods stock
    const dispatchRes = await request('POST', `/api/sales/orders/${soAId}/dispatch`, {}, tokens['factory_admin']);
    assert(dispatchRes.status === 200, `Sales Order ${soANumber} dispatched`);

    // Verify stock dropped: 238 - 150 = 88 packets
    const itemsAfterDispatch = await request('GET', '/api/items', null, tokens['factory_admin']);
    const fgAfterDispatch = itemsAfterDispatch.body.items.find(i => i.sku === 'FG-MUR200');
    assert(fgAfterDispatch.current_stock === 88, 'Finished Goods stock decremented to 88 packets (238 - 150)');

    // 5. Record Partial Payment (Benchmark Step 7: ₹4,000 received)
    const paymentRes = await request('POST', `/api/sales/invoices/${invAId}/payment`, {
      amount_paise: 400000,
      payment_method: 'BANK_TRANSFER',
      reference_no: 'UTR-NIT-TRICHY-4000',
      notes: 'Partial payment received from Retailer A'
    }, tokens['factory_admin']);

    assert(paymentRes.status === 200, 'Partial payment of ₹4,000 recorded');
    assert(paymentRes.body.status === 'PARTIAL', 'Invoice status updated to PARTIAL');
    assert(paymentRes.body.total_paid_paise === 400000, 'Total paid: 400,000 paise (₹4,000.00)');
    // Outstanding: 787,500 - 400,000 = 387,500 paise (₹3,875.00)
    assert(paymentRes.body.outstanding_paise === 387500, 'Outstanding balance: 387,500 paise (₹3,875.00)');

    // ──────────────────────────────────────────────────────────────────────────
    // Phase 6: Distributor B Shortage & Interstate IGST Validation
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n[Phase 6]: Distributor B Shortage & Interstate IGST Validation');
    // Benchmark Step 6: Salesman B places order for Distributor B in Karnataka: 120 packets
    const createDistSoRes = await request('POST', '/api/sales/orders', {
      customer_id: distributorB.id,
      items: [
        { item_id: itemMap['FG-MUR200'].id, quantity: 120, unit_price_paise: 5000 }
      ],
      notes: 'NIT Benchmark Order: 120 packets for Distributor B (Karnataka)'
    }, tokens['salesman_b']);

    assert(createDistSoRes.status === 201, 'Sales Order created for Distributor B in DRAFT status');
    const soBId = createDistSoRes.body.salesOrder.id;

    // Available stock is 88 packets. Demand is 120 packets. Shortage = 32 packets.
    assert(createDistSoRes.body.salesOrder.shortage_flag === 1, 'Shortage flag is 1 (shortage detected)');
    assert(createDistSoRes.body.salesOrder.shortage_qty === 32, 'Exact shortage flagged: 32 packets (120 ordered - 88 available)');

    // Tax check: Interstate Tamil Nadu (33) -> Karnataka (29) = IGST (5%)
    // Subtotal: 120 * 5,000 = 600,000 paise (₹6,000.00)
    // IGST (5%): 30,000 paise (₹300.00)
    // Grand Total: 630,000 paise (₹6,300.00)
    assert(createDistSoRes.body.salesOrder.tax.taxType === 'IGST', 'Tax Type: IGST (Interstate TN -> KA)');
    assert(createDistSoRes.body.salesOrder.tax.igst === 30000, 'IGST (5%): 30,000 paise (₹300.00)');
    assert(createDistSoRes.body.salesOrder.tax.cgst === 0, 'CGST is 0 for interstate order');
    assert(createDistSoRes.body.salesOrder.tax.sgst === 0, 'SGST is 0 for interstate order');
    assert(createDistSoRes.body.salesOrder.grand_total_paise === 630000, 'Grand Total: 630,000 paise (₹6,300.00)');

    // Attempt dispatch with deficit: Must be blocked with 400 Bad Request
    const blockedDispatchRes = await request('POST', `/api/sales/orders/${soBId}/dispatch`, {}, tokens['factory_admin']);
    assert(blockedDispatchRes.status === 400, 'ATP Guard: Dispatch blocked with 400 Bad Request due to inventory shortage');

    // ──────────────────────────────────────────────────────────────────────────
    // Phase 7: Final Closing Stock Verification & Complete Ledger Reconciliation
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n[Phase 7]: Final Closing Stock Verification & Ledger Reconciliation');
    const finalItemsRes = await request('GET', '/api/items', null, tokens['factory_admin']);
    const finalItemMap = {};
    finalItemsRes.body.items.forEach(i => { finalItemMap[i.sku] = i; });

    // Assert exact benchmark closing stocks
    assert(finalItemMap['RM-FLOUR'].current_stock === 120000, 'Flour closing stock: 120,000 g (120 kg)');
    assert(finalItemMap['RM-OIL'].current_stock === 19500, 'Cooking Oil closing stock: 19,500 mL (19.5 L)');
    assert(finalItemMap['RM-SPICE'].current_stock === 3800, 'Spice Mix closing stock: 3,800 g (3.8 kg)');
    assert(finalItemMap['PK-POUCH'].current_stock === 306, 'Pouches closing stock: exactly 306 pcs (500 - 194)');
    assert(finalItemMap['PK-CARTON'].current_stock === 21, 'Cartons closing stock: exactly 21 pcs (30 - 9)');
    assert(finalItemMap['FG-MUR200'].current_stock === 88, 'Finished Goods closing stock: exactly 88 pkts (50 + 188 - 150)');

    // Reconcile current_stock against SUM(inventory_transactions.quantity)
    for (const sku of Object.keys(finalItemMap)) {
      const it = finalItemMap[sku];
      const sumRow = db.prepare('SELECT COALESCE(SUM(quantity), 0) as total FROM inventory_transactions WHERE item_id = ?').get(it.id);
      assert(it.current_stock === sumRow.total, `Ledger Reconciled: ${sku} current_stock (${it.current_stock}) === ledger sum (${sumRow.total})`);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // Phase 8: Transaction Atomicity & Duplicate Operation Safeguards
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n[Phase 8]: Transaction Atomicity & Duplicate Operation Protection');
    // 1. Double confirm WO
    const dupConfirm = await request('POST', `/api/production/work-orders/${woId}/confirm`, {}, tokens['production_supervisor']);
    assert(dupConfirm.status === 400, 'Duplicate WO confirmation rejected with 400');

    // 2. Double issue materials on completed WO
    const dupIssue = await request('POST', `/api/production/work-orders/${woId}/issue`, {}, tokens['production_supervisor']);
    assert(dupIssue.status === 400, 'Issuing materials on completed WO rejected with 400');

    // 3. Double complete WO
    const dupComplete = await request('POST', `/api/production/work-orders/${woId}/complete`, { completed_qty: 10 }, tokens['production_supervisor']);
    assert(dupComplete.status === 400, 'Duplicate WO completion rejected with 400');

    // 4. Double invoice SO
    const dupInvoice = await request('POST', `/api/sales/orders/${soAId}/invoice`, {}, tokens['factory_admin']);
    assert(dupInvoice.status === 400, 'Duplicate invoice generation rejected with 400');

    // 5. Double dispatch SO
    const dupDispatch = await request('POST', `/api/sales/orders/${soAId}/dispatch`, {}, tokens['factory_admin']);
    assert(dupDispatch.status === 400, 'Duplicate dispatch rejected with 400');

    // 6. Over-payment rejection check
    const overPayment = await request('POST', `/api/sales/invoices/${invAId}/payment`, {
      amount_paise: -500
    }, tokens['factory_admin']);
    assert(overPayment.status === 400, 'Negative or zero payment rejected with 400');

    console.log('\n================================================================');
    console.log(' ALL 8 BENCHMARK PHASES & SAFEGUARD CHECKS PASSED SUCCESSFULLY!');
    console.log(' 100% Exact NIT Tiruchirappalli Murukku 200g Alignment Verified');
    console.log('================================================================\n');

  } catch (err) {
    console.error('\n❌ TEST RUN FAILED WITH ERROR:', err.message);
    throw err;
  } finally {
    console.log('--- Teardown & Database Isolation Verification ---');
    // Close server
    if (server) {
      await new Promise(resolve => server.close(resolve));
      console.log('✓ Test HTTP server closed.');
    }

    // Close SQLite connection before file removal
    if (db && typeof db.close === 'function') {
      try {
        db.close();
        console.log('✓ Test SQLite connection closed.');
      } catch (dbCloseErr) {
        console.error('Error closing test DB:', dbCloseErr.message);
      }
    }

    // Verify production factoryflow.db was 100% untouched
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
    console.log('✓ VERIFIED: factoryflow.db was 100% isolated and NEVER touched.');

    // Remove isolated test files
    try {
      if (fs.existsSync(testDbPath)) fs.rmSync(testDbPath, { force: true });
      if (fs.existsSync(`${testDbPath}-wal`)) fs.rmSync(`${testDbPath}-wal`, { force: true });
      if (fs.existsSync(`${testDbPath}-shm`)) fs.rmSync(`${testDbPath}-shm`, { force: true });
      testDbCleaned = true;
      console.log(`✓ Temporary test database cleaned up: ${testDbName}`);
    } catch (cleanupErr) {
      console.error(`⚠️ Cleanup Warning: Failed to delete temporary database (${testDbName}):`, cleanupErr.message);
      console.error('Preserved temporary test files for investigation.');
    }
  }
}

// Execute tests if invoked directly
if (require.main === module) {
  runBenchmarkTests()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}

module.exports = { runBenchmarkTests };
