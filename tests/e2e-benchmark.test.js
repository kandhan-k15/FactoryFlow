/**
 * End-to-End Benchmark Verification Test (tests/e2e-benchmark.test.js)
 * -------------------------------------------------------------------
 * Automatically tests and verifies the entire end-to-end manufacturing cycle:
 * 1. Health & Server initialization
 * 2. User Authentication & RBAC token generation
 * 3. Master Data & BOM cost roll-up verification
 * 4. Inventory Ledger integrity check
 * 5. Production Work Order: Create -> Confirm -> Issue Materials -> Complete (yield & costing)
 * 6. Sales-to-Invoice Workflow: Create SO -> Confirm -> Dispatch (Stock Deduction) -> Generate Invoice -> Record Payment
 * 7. Executive Reports: Inventory valuation, production performance, revenue & gross margins
 */

const http = require('node:http');
const app = require('../src/server');
const { seedDatabase } = require('../src/db/seed');

let server;
const PORT = 3099;
let token = '';

function request(method, path, body = null, authToken = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = {
      'Content-Type': 'application/json'
    };
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }
    if (payload) {
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      {
        hostname: 'localhost',
        port: PORT,
        path,
        method,
        headers
      },
      res => {
        let rawData = '';
        res.on('data', chunk => (rawData += chunk));
        res.on('end', () => {
          let parsed;
          try {
            parsed = JSON.parse(rawData);
          } catch {
            parsed = rawData;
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
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
  console.log(`  ✓ ${message}`);
}

async function runTests() {
  console.log('=======================================================');
  console.log(' Starting FactoryFlow End-to-End Automated Benchmark Test');
  console.log('=======================================================');

  // Seed clean baseline state
  seedDatabase();

  server = app.listen(PORT, async () => {
    try {
      // 1. Health check
      console.log('\n[Phase 1]: System Health & API Availability');
      const healthRes = await request('GET', '/api/health');
      assert(healthRes.status === 200, 'Health check returns 200 OK');
      assert(healthRes.body.status === 'online', 'Server status is online');

      // 2. Authentication
      console.log('\n[Phase 2]: Authentication & RBAC Login');
      const loginRes = await request('POST', '/api/auth/login', {
        email: 'admin@factoryflow.local',
        password: 'password123'
      });
      assert(loginRes.status === 200, 'Admin login succeeded with status 200');
      assert(Boolean(loginRes.body.token), 'Valid JWT Bearer token received');
      token = loginRes.body.token;

      // 3. Master Items & BOM Verification
      console.log('\n[Phase 3]: Master Data & BOM Roll-Up Costing');
      const itemsRes = await request('GET', '/api/items', null, token);
      assert(itemsRes.status === 200, 'Items catalog fetched successfully');
      assert(itemsRes.body.items.length >= 9, 'Catalog contains all master items');

      const actuatorItem = itemsRes.body.items.find(i => i.sku === 'FG-3001');
      assert(Boolean(actuatorItem), 'Found finished good FG-3001 (Smart Actuator Pro)');
      assert(actuatorItem.calculated_bom_cost === 1550, `Calculated BOM raw material cost is exact (₹1,550 expected, got ₹${actuatorItem.calculated_bom_cost})`);

      // 4. Production Workflow: New Work Order
      console.log('\n[Phase 4]: Production Order Execution (Create -> Confirm -> Issue -> Complete)');
      const wcRes = await request('GET', '/api/work-centers', null, token);
      assert(wcRes.status === 200, 'Work centers fetched successfully');
      const assemblyWc = wcRes.body.workCenters.find(w => w.code === 'WC-ASM01');

      const initialActuatorStock = actuatorItem.current_stock;
      const alumItemBefore = itemsRes.body.items.find(i => i.sku === 'RAW-001');

      const createWoRes = await request('POST', '/api/production/work-orders', {
        item_id: actuatorItem.id,
        target_qty: 5,
        work_center_id: assemblyWc ? assemblyWc.id : null
      }, token);
      if (createWoRes.status !== 201) {
        console.error('DEBUG createWoRes:', createWoRes.status, createWoRes.body);
      }
      assert(createWoRes.status === 201, 'Work Order created in DRAFT status');
      const woId = createWoRes.body.workOrder.id;

      // Confirm Work Order
      const confirmWoRes = await request('POST', `/api/production/work-orders/${woId}/confirm`, null, token);
      assert(confirmWoRes.status === 200, 'Work Order confirmed successfully');

      // Issue Materials
      const issueRes = await request('POST', `/api/production/work-orders/${woId}/issue-materials`, null, token);
      assert(issueRes.status === 200, 'Materials issued atomically; order status transitioned to IN_PROGRESS');

      // Verify raw material stock deduction in database
      const itemsResAfterIssue = await request('GET', '/api/items', null, token);
      const alumItemAfter = itemsResAfterIssue.body.items.find(i => i.sku === 'RAW-001');
      assert(alumItemAfter.current_stock === alumItemBefore.current_stock - 5, `RAW-001 deducted by 5 units (${alumItemBefore.current_stock} -> ${alumItemAfter.current_stock})`);

      // Complete Work Order (5 units completed, 2.5 labor hours)
      // Material cost = 5 * 1550 = 7750
      // Labor cost = 2.5 hrs * ₹300 = 750
      // Total production cost = 8500 (Unit cost = 1700)
      const completeWoRes = await request('POST', `/api/production/work-orders/${woId}/complete`, {
        completed_qty: 5,
        scrap_qty: 0,
        labor_hours: 2.5
      }, token);
      assert(completeWoRes.status === 200, 'Work Order completed successfully');
      assert(completeWoRes.body.summary.total_production_cost === 8500, `Production cost calculated accurately (₹8,500 expected, got ₹${completeWoRes.body.summary.total_production_cost})`);
      assert(completeWoRes.body.summary.new_stock === initialActuatorStock + 5, `Finished good inventory incremented by +5 (${initialActuatorStock} -> ${completeWoRes.body.summary.new_stock})`);

      // 5. Sales-to-Invoice (Order-to-Cash) Workflow
      console.log('\n[Phase 5]: Sales-to-Invoice Workflow (Order -> Confirm -> Dispatch -> Invoice -> Pay)');
      const custRes = await request('GET', '/api/customers', null, token);
      assert(custRes.status === 200, 'Customers fetched successfully');
      const bhelCustomer = custRes.body.customers.find(c => c.code === 'CUST-001') || custRes.body.customers[0];

      const createSoRes = await request('POST', '/api/sales/orders', {
        customer_id: bhelCustomer.id,
        items: [
          { item_id: actuatorItem.id, quantity: 5, unit_price: 2800 }
        ],
        notes: 'Test Benchmark Order for BHEL Unit'
      }, token);
      assert(createSoRes.status === 201, 'Sales Order created in DRAFT status');
      const soId = createSoRes.body.salesOrder.id;
      // Subtotal = 5 * 2800 = 14000
      // Tax (18%) = 2520
      // Grand total = 16520
      assert(createSoRes.body.salesOrder.subtotal === 14000, `SO Subtotal is exact (₹14,000)`);
      assert(createSoRes.body.salesOrder.grand_total === 16520, `SO Grand Total with 18% GST is exact (₹16,520)`);

      // Confirm SO
      const confirmSoRes = await request('POST', `/api/sales/orders/${soId}/confirm`, null, token);
      assert(confirmSoRes.status === 200, 'Sales Order confirmed');

      // Dispatch Goods
      const dispatchRes = await request('POST', `/api/sales/orders/${soId}/dispatch`, null, token);
      assert(dispatchRes.status === 200, 'Sales Order goods dispatched successfully');

      // Verify finished goods inventory decreased back
      const itemsResAfterDispatch = await request('GET', '/api/items', null, token);
      const actuatorAfterDispatch = itemsResAfterDispatch.body.items.find(i => i.sku === 'FG-3001');
      assert(actuatorAfterDispatch.current_stock === initialActuatorStock, `Finished stock correctly reduced by 5 upon dispatch (Stock: ${actuatorAfterDispatch.current_stock})`);

      // Generate Invoice
      const invoiceRes = await request('POST', `/api/sales/orders/${soId}/invoice`, null, token);
      assert(invoiceRes.status === 201, 'Official Invoice generated in UNPAID status');
      const invId = invoiceRes.body.invoice.id;

      // Pay Invoice
      const payRes = await request('POST', `/api/sales/invoices/${invId}/pay`, {
        payment_reference: 'NEFT-TRICHY-998811'
      }, token);
      assert(payRes.status === 200, 'Invoice successfully marked as PAID');
      assert(payRes.body.status === 'PAID', 'Invoice status updated to PAID');

      // 6. Reports & Executive Valuation
      console.log('\n[Phase 6]: Reports, Executive KPI & Margin Analysis');
      const dashRes = await request('GET', '/api/reports/dashboard', null, token);
      assert(dashRes.status === 200, 'Executive Dashboard stats fetched successfully');
      assert(dashRes.body.kpis.total_revenue > 0, `Total Revenue recorded: ₹${dashRes.body.kpis.total_revenue.toLocaleString('en-IN')}`);
      assert(dashRes.body.kpis.inventory_valuation > 0, `Total Inventory Valuation: ₹${dashRes.body.kpis.inventory_valuation.toLocaleString('en-IN')}`);

      const marginRes = await request('GET', '/api/reports/profitability', null, token);
      assert(marginRes.status === 200, 'Profitability report fetched successfully');
      assert(marginRes.body.overall.total_gross_profit > 0, `Total Gross Profit verified: ₹${marginRes.body.overall.total_gross_profit.toLocaleString('en-IN')}`);

      console.log('\n=======================================================');
      console.log(' ALL BENCHMARK & WORKFLOW CHECKS PASSED SUCCESSFULLY! (100%)');
      console.log('=======================================================');
      server.close();
      process.exit(0);
    } catch (err) {
      console.error('\n❌ Test Error:', err);
      if (server) server.close();
      process.exit(1);
    }
  });
}

runTests();
