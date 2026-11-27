/**
 * Seed Script (src/db/seed.js)
 * ----------------------------
 * Populates FactoryFlow with the exact NIT Tiruchirappalli
 * Murukku 200 g benchmark data.
 *
 * Run:  npm run seed
 *
 * Steps:
 *   0  Drop old tables, recreate with new schema
 *   1  Users  (6 — one per official role)
 *   2  Items  (3 raw, 2 packaging, 1 finished)
 *   3  Work centre
 *   4  BOM + BOM items
 *   5  Customers (Retailer A in TN, Distributor B in KA)
 *   6  Opening-balance ledger entries
 *   7  Reconciliation check
 *
 * All money:  centi-paise  (1 ₹ = 10,000 cp)
 * All qty:    base units   (g, mL, pcs, pkts)
 */

const bcrypt = require('bcryptjs');
const db     = require('./database');

function seedDatabase() {
  console.log('=== FactoryFlow Seed Script ===\n');

  /* ---- 0. Rebuild schema ---- */
  console.log('[0] Dropping old tables …');
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec(`
    DROP TABLE IF EXISTS audit_logs;
    DROP TABLE IF EXISTS payments;
    DROP TABLE IF EXISTS invoice_items;
    DROP TABLE IF EXISTS invoices;
    DROP TABLE IF EXISTS sales_order_items;
    DROP TABLE IF EXISTS sales_orders;
    DROP TABLE IF EXISTS work_order_materials;
    DROP TABLE IF EXISTS work_orders;
    DROP TABLE IF EXISTS purchases;
    DROP TABLE IF EXISTS inventory_transactions;
    DROP TABLE IF EXISTS bom_items;
    DROP TABLE IF EXISTS boms;
    DROP TABLE IF EXISTS work_centers;
    DROP TABLE IF EXISTS customers;
    DROP TABLE IF EXISTS items;
    DROP TABLE IF EXISTS users;
  `);
  // Reset auto-increment counters (sqlite_sequence is internal; cannot be dropped)
  db.exec(`DELETE FROM sqlite_sequence;`);
  db.exec('PRAGMA foreign_keys = ON;');
  db.initSchema();
  console.log('  ✓ 16 tables created\n');

  /* ---- 1. Users ---- */
  console.log('[1] Users …');
  const hash = bcrypt.hashSync('password123', bcrypt.genSaltSync(10));
  const ins = db.prepare(
    'INSERT INTO users (name,email,password_hash,role,department) VALUES (?,?,?,?,?)'
  );
  ins.run('Kandhan (Owner)',   'owner@factoryflow.local',      hash, 'owner',                   'Management');
  ins.run('Ravi Kumar',        'admin@factoryflow.local',      hash, 'factory_admin',            'Factory Office');
  ins.run('Ramesh Sharma',     'production@factoryflow.local', hash, 'production_supervisor',    'Production Floor');
  ins.run('Salesman A',        'salesmana@factoryflow.local',  hash, 'salesman',                 'Field Sales');
  ins.run('Salesman B',        'salesmanb@factoryflow.local',  hash, 'salesman',                 'Field Sales');
  ins.run('Meena Rajan',       'accountant@factoryflow.local', hash, 'accountant',               'Accounts');
  console.log('  ✓ 6 users (password: password123)\n');

  /* ---- 2. Items ----
   * unit_cost_cp = centi-paise per display-unit (₹42/kg → 420 000 cp/kg)
   * selling_price_paise = paise per sales-unit (₹50 → 5 000 p)
   * current_stock = base units
   */
  console.log('[2] Items …');
  const iI = db.prepare(`
    INSERT INTO items
      (sku,name,description,category,base_uom,display_uom,base_per_display,
       unit_cost_cp,selling_price_paise,current_stock,reorder_level,hsn_code,gst_rate_bp)
    VALUES (?,?,?,?,?,?,?, ?,?,?,?,?,?)
  `);

  const flour   = iI.run('RM-FLOUR',  'Flour (Maida)',
    'Fine wheat flour for Murukku dough',
    'RAW','g','kg',1000,  420000,0,100000,10000, '11010000',500);

  const oil     = iI.run('RM-OIL',    'Cooking Oil',
    'Refined cooking oil for deep frying',
    'RAW','mL','L',1000,  1400000,0,30000,5000,  '15079010',500);

  const spice   = iI.run('RM-SPICE',  'Salt & Spice Mix',
    'Pre-mixed salt, chilli, cumin, asafoetida',
    'RAW','g','kg',1000,  2000000,0,5000,500,     '09109100',500);

  const pouch   = iI.run('PK-POUCH',  '200g Pouch',
    'Food-grade laminated pouch',
    'PACKAGING','pcs','pcs',1,  25000,0,500,50,    '39232990',500);

  const carton  = iI.run('PK-CARTON', 'Carton (holds 20 pkts)',
    'Corrugated shipping carton, 20-packet capacity',
    'PACKAGING','pcs','pcs',1,  150000,0,30,5,     '48191000',500);

  const murukku = iI.run('FG-MUR200', 'Murukku 200g',
    'Traditional South Indian Murukku, 200 g net packet',
    'FINISHED','pkts','pkts',1, 300000,5000,50,10,  '19059030',500);

  console.log('  ✓ RM-FLOUR  100 kg  @ ₹42/kg');
  console.log('  ✓ RM-OIL     30 L   @ ₹140/L');
  console.log('  ✓ RM-SPICE    5 kg  @ ₹200/kg');
  console.log('  ✓ PK-POUCH  500 pcs @ ₹2.50');
  console.log('  ✓ PK-CARTON  30 pcs @ ₹15');
  console.log('  ✓ FG-MUR200  50 pkts@ ₹30 (fictional opening baseline)\n');

  /* ---- 3. Work centre ---- */
  console.log('[3] Work centre …');
  db.prepare('INSERT INTO work_centers (code,name,status) VALUES (?,?,?)')
    .run('WC-MUR01', 'Murukku Production Line', 'ACTIVE');
  console.log('  ✓ WC-MUR01\n');

  /* ---- 4. BOM ---- */
  console.log('[4] BOM …');
  const mId = Number(murukku.lastInsertRowid);
  const bomR = db.prepare(`
    INSERT INTO boms (bom_number,item_id,version,name,expected_output,status,notes)
    VALUES (?,?,?,?,?,?,?)
  `).run('BOM-MUR-001', mId, 'v1.0',
    'Murukku 200g Standard Recipe', 200, 'ACTIVE',
    'Per-batch quantities. Expected output: 200 packets.');
  const bomId = Number(bomR.lastInsertRowid);

  const bI = db.prepare(
    'INSERT INTO bom_items (bom_id,component_item_id,quantity,notes) VALUES (?,?,?,?)'
  );
  bI.run(bomId, Number(flour.lastInsertRowid),  40000, '40 kg flour');
  bI.run(bomId, Number(oil.lastInsertRowid),    10000, '10 L oil');
  bI.run(bomId, Number(spice.lastInsertRowid),   1200, '1.2 kg spice');
  bI.run(bomId, Number(pouch.lastInsertRowid),    200, '200 pouches');
  bI.run(bomId, Number(carton.lastInsertRowid),    10, '10 cartons');
  console.log('  ✓ BOM-MUR-001  (5 components, 200 expected output)\n');

  /* ---- 5. Customers ---- */
  console.log('[5] Customers …');
  const cI = db.prepare(`
    INSERT INTO customers
      (code,name,email,phone,address,gstin,state_code,customer_type,salesman_id,payment_terms)
    VALUES (?,?,?,?,?,?,?,?,?,?)
  `);
  cI.run('CUST-RA','Retailer A',
    'retailerA@example.com','+91-44-2345-6789',
    '123 Anna Nagar, Chennai-600040, Tamil Nadu',
    '33AABCR5678B1Z3','33','retailer', 4,'Net 30');
  cI.run('CUST-DB','Distributor B',
    'distributorB@example.com','+91-80-6789-0123',
    '456 Jayanagar, Bengaluru-560041, Karnataka',
    '29AABCD1234E1Z6','29','distributor', 5,'Net 15');
  console.log('  ✓ CUST-RA  Retailer A   (TN, state 33)');
  console.log('  ✓ CUST-DB  Distributor B (KA, state 29)');
  console.log('  (GSTINs are fictional exercise assumptions)\n');

  /* ---- 6. Opening-balance ledger entries ---- */
  console.log('[6] Opening balances …');
  const tI = db.prepare(`
    INSERT INTO inventory_transactions
      (item_id,type,quantity,unit_cost_cp,balance_after,reference_type,notes,created_by)
    VALUES (?,'OPENING_BALANCE',?,?,?,'SEED',?,1)
  `);

  const openings = [
    { id: Number(flour.lastInsertRowid),   qty: 100000, cp: 420000,  lbl: 'Flour 100 kg @ ₹42/kg' },
    { id: Number(oil.lastInsertRowid),     qty: 30000,  cp: 1400000, lbl: 'Oil 30 L @ ₹140/L' },
    { id: Number(spice.lastInsertRowid),   qty: 5000,   cp: 2000000, lbl: 'Spice 5 kg @ ₹200/kg' },
    { id: Number(pouch.lastInsertRowid),   qty: 500,    cp: 25000,   lbl: 'Pouches 500 pcs @ ₹2.50' },
    { id: Number(carton.lastInsertRowid),  qty: 30,     cp: 150000,  lbl: 'Cartons 30 pcs @ ₹15' },
    { id: Number(murukku.lastInsertRowid), qty: 50,     cp: 300000,  lbl: 'Murukku 50 pkts @ ₹30 (fictional)' },
  ];
  for (const o of openings) {
    tI.run(o.id, o.qty, o.cp, o.qty, `Opening stock: ${o.lbl}`);
  }
  console.log('  ✓ 6 OPENING_BALANCE ledger entries\n');

  /* ---- 7. Reconciliation ---- */
  console.log('[7] Reconciliation check …');
  const all = db.prepare('SELECT id,sku,current_stock FROM items').all();
  let pass = true;
  for (const it of all) {
    const s = db.prepare(
      'SELECT COALESCE(SUM(quantity),0) as t FROM inventory_transactions WHERE item_id=?'
    ).get(it.id);
    const ok = it.current_stock === s.t;
    if (!ok) pass = false;
    console.log(`  ${ok?'✓':'✗'} ${it.sku}  stock=${it.current_stock}  ledger=${s.t}`);
  }
  console.log(pass
    ? '\n✓ All balances reconciled.'
    : '\n✗ RECONCILIATION FAILED — check seed logic.');

  console.log('\n=== Seed complete ===');
  console.log('Login:  any email above  /  password123');
  console.log('Start:  npm start');
}

/**
 * Safe one-time seed helper for server startup / Railway deployment.
 * Only seeds when the database is brand new (no users, items, or customers).
 * Never runs destructive seedDatabase() on an already-initialized database.
 */
function ensureDatabaseSeeded() {
  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  const itemCount = db.prepare('SELECT COUNT(*) as c FROM items').get().c;
  const custCount = db.prepare('SELECT COUNT(*) as c FROM customers').get().c;

  if (userCount === 0 && itemCount === 0 && custCount === 0) {
    console.log('[DB Init] Brand-new empty database detected. Running one-time benchmark seed...');
    seedDatabase();
    return { seeded: true };
  }

  console.log(
    `[DB Init] Existing database detected (${userCount} users, ${itemCount} items, ${custCount} customers) — skipping seed.`
  );
  return { seeded: false };
}

if (require.main === module) seedDatabase();
module.exports = { seedDatabase, ensureDatabaseSeeded };
