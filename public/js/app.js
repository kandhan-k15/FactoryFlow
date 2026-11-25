/**
 * Application Controller (public/js/app.js)
 * -----------------------------------------
 * Implements client-side Single-Page Navigation, Data Rendering,
 * Real-Time Calculations, and Modal Workflows.
 */

let currentView = 'dashboard';

// Format currency in Indian Rupees (INR)
function formatINR(val) {
  const num = Number(val) || 0;
  return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

// -------------------------------------------------------------
// Authentication & Initialization
// -------------------------------------------------------------
function quickFillLogin(email, password) {
  document.getElementById('login-email').value = email;
  document.getElementById('login-password').value = password;
  document.getElementById('form-login').dispatchEvent(new Event('submit'));
}

async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const btn = document.getElementById('btn-login-submit');

  btn.disabled = true;
  btn.innerText = 'Authenticating...';

  try {
    const res = await API.post('/api/auth/login', { email, password });
    API.setSession(res.token, res.user);
    API.showToast(`Welcome back, ${res.user.name}!`, 'success');
    initApp();
  } catch (err) {
    btn.disabled = false;
    btn.innerText = 'Sign In to FactoryFlow';
  }
}

function handleLogout() {
  API.clearSession();
  document.getElementById('view-app').classList.add('hidden');
  document.getElementById('view-auth').classList.remove('hidden');
  API.showToast('You have been logged out.', 'info');
}

function initApp() {
  const token = API.getToken();
  const user = API.getUser();

  if (!token || !user) {
    document.getElementById('view-app').classList.add('hidden');
    document.getElementById('view-auth').classList.remove('hidden');
    return;
  }

  document.getElementById('view-auth').classList.add('hidden');
  document.getElementById('view-app').classList.remove('hidden');

  document.getElementById('current-user-name').innerText = user.name;
  const roleEl = document.getElementById('current-user-role');
  roleEl.innerText = user.role.replace('_', ' ');
  roleEl.className = `user-role-badge role-${user.role.startsWith('admin') ? 'admin' : user.role.startsWith('prod') ? 'prod' : user.role.startsWith('inv') ? 'inv' : 'sales'}`;

  navigateTo(currentView);
}

// -------------------------------------------------------------
// View Navigation
// -------------------------------------------------------------
function navigateTo(view) {
  currentView = view;
  document.querySelectorAll('.sidebar-nav .nav-link').forEach(link => {
    link.classList.remove('active');
  });

  const heading = document.getElementById('page-heading');
  const subheading = document.getElementById('page-subheading');

  const titles = {
    dashboard: ['Executive Dashboard', 'Overview of Manufacturing, Inventory Valuation & Order Health'],
    items: ['Items & Materials Master', 'Raw Materials, Sub-Assemblies & Finished Products with BOM Costing'],
    boms: ['Bills of Materials (BOM)', 'Engineering Multi-Level Recipes & Component Cost Roll-Ups'],
    'work-centers': ['Manufacturing Work Centers', 'Machine Routing, Work Stations & Hourly Labor Costs'],
    customers: ['Customers Directory', 'Commercial Profiles, GSTIN & Payment Terms'],
    inventory: ['Inventory & Audit Ledger', 'Real-time Stock Balances, Low-Stock Reorder Alerts & Movement Trail'],
    production: ['Production & Work Orders', 'Manufacturing Shop Floor Execution, Material Issuance & Yield'],
    sales: ['Sales Orders & Dispatch', 'Customer Purchase Orders, Available-To-Promise (ATP) & Fulfillment'],
    invoices: ['Invoices (Order-to-Cash)', 'GST Tax Invoices, Payment Tracking & Receivables Reconciliation'],
    reports: ['Performance, Cost & Margin Analytics', 'Work Center Utilization, Yield Rates & Product Profitability'],
    audit: ['System Compliance Audit Trail', 'Cryptographic & Time-Stamped Security Ledger of Operational Actions']
  };

  if (titles[view]) {
    heading.innerText = titles[view][0];
    subheading.innerText = titles[view][1];
  }

  // Active nav highlighting
  const currentLink = Array.from(document.querySelectorAll('.sidebar-nav .nav-link')).find(l => {
    return l.getAttribute('onclick') && l.getAttribute('onclick').includes(view);
  });
  if (currentLink) currentLink.classList.add('active');

  refreshCurrentView();
}

function refreshCurrentView() {
  switch (currentView) {
    case 'dashboard': renderDashboard(); break;
    case 'items': renderItems(); break;
    case 'boms': renderBoms(); break;
    case 'work-centers': renderWorkCenters(); break;
    case 'customers': renderCustomers(); break;
    case 'inventory': renderInventory(); break;
    case 'production': renderProduction(); break;
    case 'sales': renderSales(); break;
    case 'invoices': renderInvoices(); break;
    case 'reports': renderReports(); break;
    case 'audit': renderAudit(); break;
    default: renderDashboard(); break;
  }
}

// -------------------------------------------------------------
// 1. Dashboard Controller
// -------------------------------------------------------------
async function renderDashboard() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading dashboard metrics...</div>';

  try {
    const data = await API.get('/api/reports/dashboard');
    const { kpis, production_summary, recent_activity } = data;

    container.innerHTML = `
      <!-- KPI Stats Grid -->
      <div class="kpi-grid">
        <div class="kpi-card" style="border-left: 4px solid var(--primary);">
          <div class="kpi-title">Invoiced Revenue</div>
          <div class="kpi-value">${formatINR(kpis.total_revenue)}</div>
          <div class="kpi-subtitle">Collected: ${formatINR(kpis.total_collected)} | Outstanding: ${formatINR(kpis.total_outstanding)}</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid var(--success);">
          <div class="kpi-title">Inventory Valuation</div>
          <div class="kpi-value">${formatINR(kpis.inventory_valuation)}</div>
          <div class="kpi-subtitle">Total SKUs in Warehouse Catalog</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid var(--info);">
          <div class="kpi-title">Active Work Orders</div>
          <div class="kpi-value">${kpis.active_work_orders} In Progress</div>
          <div class="kpi-subtitle">${kpis.completed_work_orders} Completed Production Orders</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid ${kpis.low_stock_items > 0 ? 'var(--danger)' : 'var(--success)'};">
          <div class="kpi-title">Stock Reorder Alerts</div>
          <div class="kpi-value">${kpis.low_stock_items} SKUs Low</div>
          <div class="kpi-subtitle">${kpis.low_stock_items > 0 ? 'Urgent purchase order required' : 'All items above reorder thresholds'}</div>
        </div>
      </div>

      <!-- Quick Action Bar -->
      <div class="card" style="margin-bottom: 24px; padding: 18px 20px; background: #ffffff;">
        <div style="font-size: 13px; font-weight: 700; text-transform: uppercase; color: var(--text-muted); margin-bottom: 12px;">
          🚀 Quick ERP Workflow Launchers
        </div>
        <div style="display: flex; gap: 10px; flex-wrap: wrap;">
          <button class="btn btn-primary" onclick="showNewWorkOrderModal()">+ New Work Order</button>
          <button class="btn btn-secondary" onclick="showNewSalesOrderModal()">+ New Sales Order</button>
          <button class="btn btn-secondary" onclick="showReceivePoModal()">+ Receive Supplier Inward</button>
          <button class="btn btn-secondary" onclick="showStockAdjustmentModal()">⚖️ Stock Adjustment</button>
        </div>
      </div>

      <!-- Benchmark Overview Card -->
      <div class="card">
        <div class="card-header">
          <div class="card-title">🏭 NIT Tiruchirappalli Benchmark Manufacturing Flow</div>
          <span class="status-pill status-active">Verified Baseline</span>
        </div>
        <div style="padding: 20px; font-size: 13.5px; line-height: 1.6; color: var(--text-main);">
          <p>
            FactoryFlow integrates the complete <strong>Precision Manufacturing Cycle</strong>:
          </p>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin-top: 14px;">
            <div style="background: var(--bg-main); padding: 14px; border-radius: 8px; border: 1px solid var(--border);">
              <strong>1. Master Data &amp; BOM</strong>
              <p style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">
                Raw materials, active multi-component BOMs, and automatic material cost roll-up.
              </p>
            </div>
            <div style="background: var(--bg-main); padding: 14px; border-radius: 8px; border: 1px solid var(--border);">
              <strong>2. Shop-Floor Production</strong>
              <p style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">
                Work Orders (WO) allocate BOM components, deduct stock upon issuance, and receipt finished yield with labor costing.
              </p>
            </div>
            <div style="background: var(--bg-main); padding: 14px; border-radius: 8px; border: 1px solid var(--border);">
              <strong>3. Sales-to-Invoice (Order-to-Cash)</strong>
              <p style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">
                Customer Sales Orders, Available-To-Promise stock check, goods dispatch, 18% GST Invoicing &amp; payment reconciliation.
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- Recent System Activity -->
      <div class="card">
        <div class="card-header">
          <div class="card-title">🛡️ Recent System Activity &amp; Audit Trail</div>
          <button class="btn btn-secondary btn-sm" onclick="navigateTo('audit')">View All Logs</button>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Operator</th>
                <th>Role</th>
                <th>Action</th>
                <th>Target Entity</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              ${recent_activity.map(a => `
                <tr>
                  <td>${a.created_at}</td>
                  <td><strong>${a.user_name || 'System'}</strong></td>
                  <td><span class="user-role-badge role-admin">${a.user_role || 'ADMIN'}</span></td>
                  <td><span class="status-pill status-in_progress">${a.action}</span></td>
                  <td>${a.entity} #${a.entity_id || ''}</td>
                  <td style="font-family: monospace; font-size: 12px;">${typeof a.details === 'string' ? a.details : JSON.stringify(a.details)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load dashboard: ${err.message}</div>`;
  }
}

// -------------------------------------------------------------
// 2. Items & Master Data Controller
// -------------------------------------------------------------
async function renderItems() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading items catalog...</div>';

  try {
    const data = await API.get('/api/items');
    const items = data.items;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div style="display: flex; align-items: center; gap: 14px;">
            <div class="card-title">Items &amp; Materials Master Catalog (${items.length} Records)</div>
            <input type="text" id="items-search-input" placeholder="🔍 Search SKU or Name..." class="form-control" style="width: 220px; padding: 5px 10px;" oninput="filterItemsTable()">
          </div>
          <button class="btn btn-primary" onclick="showNewItemModal()">+ Add New Item</button>
        </div>
        <div class="table-responsive">
          <table class="data-table" id="items-table">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Description</th>
                <th>Category</th>
                <th>UOM</th>
                <th>Current Stock</th>
                <th>Reorder Level</th>
                <th>Standard Unit Cost</th>
                <th>Rolled-Up BOM Cost</th>
                <th>Selling Price</th>
                <th>Stock Status</th>
              </tr>
            </thead>
            <tbody>
              ${items.map(i => {
                const isLow = i.current_stock <= i.reorder_level;
                return `
                  <tr class="item-row" data-text="${i.sku.toLowerCase()} ${i.name.toLowerCase()}">
                    <td><strong>${i.sku}</strong></td>
                    <td>
                      <div>${i.name}</div>
                      <small style="color: var(--text-muted)">${i.description || ''}</small>
                    </td>
                    <td>
                      <span class="status-pill ${i.category === 'RAW' ? 'status-draft' : i.category === 'SUB_ASSEMBLY' ? 'status-in_progress' : 'status-completed'}">
                        ${i.category}
                      </span>
                    </td>
                    <td>${i.uom}</td>
                    <td><strong style="color: ${isLow ? 'var(--danger)' : 'var(--text-main)'}">${i.current_stock}</strong></td>
                    <td>${i.reorder_level}</td>
                    <td>${formatINR(i.unit_cost)}</td>
                    <td>
                      ${i.category === 'FINISHED' 
                        ? `<span title="Calculated from active BOM line components" style="font-weight: 600; color: var(--primary);">${formatINR(i.calculated_bom_cost || 0)}</span>` 
                        : '<span style="color: var(--text-muted)">—</span>'}
                    </td>
                    <td>${i.category === 'FINISHED' ? `<strong>${formatINR(i.selling_price)}</strong>` : '<span style="color: var(--text-muted)">—</span>'}</td>
                    <td>
                      ${isLow 
                        ? '<span class="status-pill status-danger">⚠️ Low Stock</span>' 
                        : '<span class="status-pill status-active">✓ Adequate</span>'}
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load items: ${err.message}</div>`;
  }
}

function filterItemsTable() {
  const query = document.getElementById('items-search-input').value.toLowerCase();
  document.querySelectorAll('#items-table tbody tr.item-row').forEach(row => {
    const text = row.getAttribute('data-text');
    row.style.display = text.includes(query) ? '' : 'none';
  });
}

function showNewItemModal() {
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Create Master Item</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handleCreateItem(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>SKU (Stock Keeping Unit)</label>
            <input type="text" id="item-sku" class="form-control" required placeholder="e.g. RAW-007 or FG-3003">
          </div>
          <div class="form-group">
            <label>Item Name</label>
            <input type="text" id="item-name" class="form-control" required placeholder="e.g. Precision Shaft 10mm">
          </div>
          <div class="form-group">
            <label>Category</label>
            <select id="item-category" class="form-control" required>
              <option value="RAW">Raw Material (Purchased)</option>
              <option value="SUB_ASSEMBLY">Sub-Assembly</option>
              <option value="FINISHED">Finished Good (Manufactured for Sale)</option>
            </select>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Unit of Measure (UOM)</label>
              <input type="text" id="item-uom" class="form-control" value="pcs" required>
            </div>
            <div class="form-group">
              <label>Reorder Threshold</label>
              <input type="number" id="item-reorder" class="form-control" value="10" required>
            </div>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Unit Cost (₹)</label>
              <input type="number" step="0.01" id="item-cost" class="form-control" value="0.00" required>
            </div>
            <div class="form-group">
              <label>Catalog Selling Price (₹)</label>
              <input type="number" step="0.01" id="item-price" class="form-control" value="0.00">
            </div>
          </div>
          <div class="form-group">
            <label>Initial Opening Stock</label>
            <input type="number" id="item-stock" class="form-control" value="0" required>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Item</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handleCreateItem(e) {
  e.preventDefault();
  const payload = {
    sku: document.getElementById('item-sku').value.trim(),
    name: document.getElementById('item-name').value.trim(),
    category: document.getElementById('item-category').value,
    uom: document.getElementById('item-uom').value.trim(),
    reorder_level: Number(document.getElementById('item-reorder').value),
    unit_cost: Number(document.getElementById('item-cost').value),
    selling_price: Number(document.getElementById('item-price').value),
    current_stock: Number(document.getElementById('item-stock').value)
  };

  try {
    await API.post('/api/items', payload);
    API.showToast(`Item ${payload.sku} created successfully.`, 'success');
    closeModal();
    renderItems();
  } catch (err) {}
}

// -------------------------------------------------------------
// 3. Bills of Materials (BOM) Controller
// -------------------------------------------------------------
async function renderBoms() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading Bills of Materials...</div>';

  try {
    const data = await API.get('/api/boms');
    const boms = data.boms;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">Bills of Materials (BOM Engineering Recipes)</div>
          <button class="btn btn-primary" onclick="showNewBomModal()">+ Create New BOM</button>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>BOM Number</th>
                <th>Finished Product</th>
                <th>Version</th>
                <th>Components Count</th>
                <th>Rolled-Up Material Cost</th>
                <th>Catalog Price</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${boms.map(b => `
                <tr>
                  <td><strong>${b.bom_number}</strong></td>
                  <td>
                    <div><strong>${b.finished_good_name}</strong></div>
                    <small style="color: var(--text-muted);">${b.finished_good_sku} (${b.finished_good_uom})</small>
                  </td>
                  <td>${b.version}</td>
                  <td>${b.component_count} components</td>
                  <td><strong style="color: var(--primary);">${formatINR(b.calculated_material_cost)}</strong></td>
                  <td>${formatINR(b.finished_good_selling_price)}</td>
                  <td><span class="status-pill status-active">${b.status}</span></td>
                  <td>
                    <button class="btn btn-secondary btn-sm" onclick="viewBomDetails(${b.id})">🔍 Inspect Recipe</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load BOMs: ${err.message}</div>`;
  }
}

async function viewBomDetails(bomId) {
  try {
    const data = await API.get(`/api/boms/${bomId}`);
    const { bom } = data;

    const modal = document.getElementById('modal-container');
    modal.innerHTML = `
      <div class="modal-content" style="max-width: 680px;">
        <div class="modal-header">
          <div class="modal-title">BOM Recipe: ${bom.bom_number} (${bom.finished_good_name})</div>
          <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
        </div>
        <div class="modal-body">
          <div style="background: var(--bg-main); padding: 12px; border-radius: 6px; margin-bottom: 16px; font-size: 13px;">
            <div><strong>Finished Good:</strong> ${bom.finished_good_name} (${bom.finished_good_sku})</div>
            <div><strong>Version:</strong> ${bom.version} | <strong>Status:</strong> ${bom.status}</div>
            <div><strong>Notes:</strong> ${bom.notes || 'Standard manufacturing routing'}</div>
          </div>

          <h4 style="font-size: 13px; font-weight: 700; margin-bottom: 8px;">Required Raw Materials &amp; Components:</h4>
          <table class="data-table">
            <thead>
              <tr>
                <th>Component SKU</th>
                <th>Component Name</th>
                <th>Qty Required</th>
                <th>Current Stock</th>
                <th>Unit Cost</th>
                <th>Extended Cost</th>
              </tr>
            </thead>
            <tbody>
              ${bom.components.map(c => `
                <tr>
                  <td><strong>${c.component_sku}</strong></td>
                  <td>${c.component_name}</td>
                  <td>${c.quantity} ${c.component_uom}</td>
                  <td style="color: ${c.component_stock < c.quantity ? 'var(--danger)' : 'var(--success)'}">${c.component_stock}</td>
                  <td>${formatINR(c.component_unit_cost)}</td>
                  <td><strong>${formatINR(c.line_cost)}</strong></td>
                </tr>
              `).join('')}
            </tbody>
            <tfoot>
              <tr style="background: var(--bg-main); font-weight: 700;">
                <td colspan="5" style="text-align: right;">Total Material Cost per Finished Unit:</td>
                <td style="color: var(--primary);">${formatINR(bom.total_material_cost)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="closeModal()">Close</button>
        </div>
      </div>
    `;
    modal.classList.remove('hidden');
  } catch (err) {}
}

async function showNewBomModal() {
  const itemsData = await API.get('/api/items');
  const finishedGoods = itemsData.items.filter(i => i.category === 'FINISHED');
  const components = itemsData.items.filter(i => i.category !== 'FINISHED');

  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 650px;">
      <div class="modal-header">
        <div class="modal-title">Create Bill of Materials (BOM)</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handleCreateBom(event)">
        <div class="modal-body">
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>BOM Number</label>
              <input type="text" id="bom-number" class="form-control" required placeholder="e.g. BOM-PRO-003">
            </div>
            <div class="form-group">
              <label>Version</label>
              <input type="text" id="bom-version" class="form-control" value="v1.0" required>
            </div>
          </div>
          <div class="form-group">
            <label>Finished Product</label>
            <select id="bom-item-id" class="form-control" required>
              ${finishedGoods.map(fg => `<option value="${fg.id}">${fg.sku} - ${fg.name}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label>Recipe Name / Description</label>
            <input type="text" id="bom-name" class="form-control" required placeholder="e.g. Standard High-Yield Recipe">
          </div>

          <div style="margin-top: 16px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
              <label style="font-weight: 700; font-size: 13px;">Components &amp; Materials</label>
              <button type="button" class="btn btn-secondary btn-sm" onclick="addBomComponentRow()">+ Add Component Line</button>
            </div>
            <div id="bom-components-container">
              <!-- Initial Component Row -->
              <div class="bom-comp-row" style="display: grid; grid-template-columns: 2fr 1fr 30px; gap: 8px; margin-bottom: 8px;">
                <select class="form-control comp-item-select" required>
                  ${components.map(c => `<option value="${c.id}">${c.sku} - ${c.name} (${formatINR(c.unit_cost)})</option>`).join('')}
                </select>
                <input type="number" step="0.1" class="form-control comp-qty-input" placeholder="Qty per unit" value="1" required>
                <button type="button" class="btn btn-danger btn-sm" onclick="this.parentElement.remove()">✕</button>
              </div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save BOM</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

function addBomComponentRow() {
  const container = document.getElementById('bom-components-container');
  const firstRow = container.querySelector('.bom-comp-row');
  if (firstRow) {
    const clone = firstRow.cloneNode(true);
    clone.querySelector('.comp-qty-input').value = '1';
    container.appendChild(clone);
  }
}

async function handleCreateBom(e) {
  e.preventDefault();
  const rows = document.querySelectorAll('#bom-components-container .bom-comp-row');
  const components = [];
  rows.forEach(r => {
    const compId = r.querySelector('.comp-item-select').value;
    const qty = Number(r.querySelector('.comp-qty-input').value);
    if (compId && qty > 0) {
      components.push({ component_item_id: Number(compId), quantity: qty });
    }
  });

  if (components.length === 0) {
    API.showToast('Please add at least one component to the BOM.', 'error');
    return;
  }

  const payload = {
    bom_number: document.getElementById('bom-number').value.trim(),
    version: document.getElementById('bom-version').value.trim(),
    item_id: Number(document.getElementById('bom-item-id').value),
    name: document.getElementById('bom-name').value.trim(),
    components
  };

  try {
    await API.post('/api/boms', payload);
    API.showToast(`BOM ${payload.bom_number} registered successfully!`, 'success');
    closeModal();
    renderBoms();
  } catch (err) {}
}

// -------------------------------------------------------------
// 4. Work Centers Controller
// -------------------------------------------------------------
async function renderWorkCenters() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading work centers...</div>';

  try {
    const data = await API.get('/api/work-centers');
    const { workCenters } = data;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">Manufacturing Work Centers (${workCenters.length})</div>
          <button class="btn btn-primary" onclick="showNewWorkCenterModal()">+ Add Work Center</button>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name / Cell</th>
                <th>Hourly Operating Rate</th>
                <th>Daily Capacity</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${workCenters.map(wc => `
                <tr>
                  <td><strong>${wc.code}</strong></td>
                  <td>${wc.name}</td>
                  <td><strong>${formatINR(wc.cost_per_hour)}/hr</strong></td>
                  <td>${wc.capacity_hours_per_day} hrs/day</td>
                  <td><span class="status-pill status-active">${wc.status}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load work centers: ${err.message}</div>`;
  }
}

function showNewWorkCenterModal() {
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Add Work Center</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handleCreateWorkCenter(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>Work Center Code</label>
            <input type="text" id="wc-code" class="form-control" required placeholder="e.g. WC-CNC02">
          </div>
          <div class="form-group">
            <label>Work Center Name / Machine</label>
            <input type="text" id="wc-name" class="form-control" required placeholder="e.g. 5-Axis Precision Machining Station">
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Cost Per Hour (₹)</label>
              <input type="number" step="0.01" id="wc-rate" class="form-control" value="350.00" required>
            </div>
            <div class="form-group">
              <label>Daily Hours Capacity</label>
              <input type="number" step="0.5" id="wc-cap" class="form-control" value="8.0" required>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Work Center</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handleCreateWorkCenter(e) {
  e.preventDefault();
  const payload = {
    code: document.getElementById('wc-code').value.trim(),
    name: document.getElementById('wc-name').value.trim(),
    cost_per_hour: Number(document.getElementById('wc-rate').value),
    capacity_hours_per_day: Number(document.getElementById('wc-cap').value)
  };
  try {
    await API.post('/api/work-centers', payload);
    API.showToast(`Work Center ${payload.code} added.`, 'success');
    closeModal();
    renderWorkCenters();
  } catch (err) {}
}

// -------------------------------------------------------------
// 5. Customers Directory Controller
// -------------------------------------------------------------
async function renderCustomers() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading customers...</div>';

  try {
    const data = await API.get('/api/customers');
    const { customers } = data;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">Customers Master Directory (${customers.length})</div>
          <button class="btn btn-primary" onclick="showNewCustomerModal()">+ Register Customer</button>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Company Name</th>
                <th>GSTIN / Tax ID</th>
                <th>Contact</th>
                <th>Payment Terms</th>
                <th>Total Invoiced</th>
                <th>Outstanding Balance</th>
              </tr>
            </thead>
            <tbody>
              ${customers.map(c => `
                <tr>
                  <td><strong>${c.code}</strong></td>
                  <td>
                    <div><strong>${c.name}</strong></div>
                    <small style="color: var(--text-muted)">${c.address || ''}</small>
                  </td>
                  <td><code>${c.tax_id || '—'}</code></td>
                  <td>
                    <div>${c.email || '—'}</div>
                    <small style="color: var(--text-muted)">${c.phone || ''}</small>
                  </td>
                  <td>${c.payment_terms || 'Net 30'}</td>
                  <td>${formatINR(c.total_invoiced)}</td>
                  <td>
                    <strong style="color: ${c.outstanding_balance > 0 ? 'var(--danger)' : 'var(--success)'}">
                      ${formatINR(c.outstanding_balance)}
                    </strong>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load customers: ${err.message}</div>`;
  }
}

function showNewCustomerModal() {
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Register Customer</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handleCreateCustomer(event)">
        <div class="modal-body">
          <div style="display: grid; grid-template-columns: 1fr 2fr; gap: 12px;">
            <div class="form-group">
              <label>Customer Code</label>
              <input type="text" id="cust-code" class="form-control" required placeholder="e.g. CUST-003">
            </div>
            <div class="form-group">
              <label>Customer / Enterprise Name</label>
              <input type="text" id="cust-name" class="form-control" required placeholder="e.g. Larsen & Toubro Valves Div">
            </div>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Email</label>
              <input type="email" id="cust-email" class="form-control" placeholder="procurement@company.com">
            </div>
            <div class="form-group">
              <label>Phone</label>
              <input type="text" id="cust-phone" class="form-control" placeholder="+91-...">
            </div>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>GSTIN</label>
              <input type="text" id="cust-tax" class="form-control" placeholder="33AAAAA0000A1Z5">
            </div>
            <div class="form-group">
              <label>Payment Terms</label>
              <select id="cust-terms" class="form-control">
                <option value="Net 30">Net 30 Days</option>
                <option value="Net 15">Net 15 Days</option>
                <option value="Immediate">Immediate / Advance</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label>Plant / Delivery Address</label>
            <input type="text" id="cust-address" class="form-control" placeholder="Industrial Estate, Tiruchirappalli">
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Customer</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handleCreateCustomer(e) {
  e.preventDefault();
  const payload = {
    code: document.getElementById('cust-code').value.trim(),
    name: document.getElementById('cust-name').value.trim(),
    email: document.getElementById('cust-email').value.trim(),
    phone: document.getElementById('cust-phone').value.trim(),
    tax_id: document.getElementById('cust-tax').value.trim(),
    payment_terms: document.getElementById('cust-terms').value,
    address: document.getElementById('cust-address').value.trim()
  };
  try {
    await API.post('/api/customers', payload);
    API.showToast(`Customer ${payload.code} registered.`, 'success');
    closeModal();
    renderCustomers();
  } catch (err) {}
}

// -------------------------------------------------------------
// 6. Inventory & Audit Ledger Controller
// -------------------------------------------------------------
async function renderInventory() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading inventory ledger...</div>';

  try {
    const summaryData = await API.get('/api/inventory/summary');
    const ledgerData = await API.get('/api/inventory/ledger?limit=50');

    const { grand_total, by_category, low_stock_items } = summaryData;
    const { transactions } = ledgerData;

    container.innerHTML = `
      <!-- Category Valuation Cards -->
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-title">Total Warehouse Valuation</div>
          <div class="kpi-value">${formatINR(grand_total.total_valuation)}</div>
          <div class="kpi-subtitle">${grand_total.total_units} total physical units across ${grand_total.total_skus} SKUs</div>
        </div>
        ${by_category.map(c => `
          <div class="kpi-card">
            <div class="kpi-title">${c.category} Valuation</div>
            <div class="kpi-value">${formatINR(c.total_value)}</div>
            <div class="kpi-subtitle">${c.total_units} units in inventory</div>
          </div>
        `).join('')}
      </div>

      <!-- Inventory Action Bar -->
      <div class="card" style="padding: 16px 20px; margin-bottom: 24px;">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
          <div style="font-size: 14px; font-weight: 700;">Inventory Actions &amp; Auditing</div>
          <div style="display: flex; gap: 10px;">
            <button class="btn btn-primary" onclick="showReceivePoModal()">+ Receive Supplier Goods (PO)</button>
            <button class="btn btn-secondary" onclick="showStockAdjustmentModal()">⚖️ Physical Stock Count Adjustment</button>
          </div>
        </div>
      </div>

      <!-- Transaction Ledger Table -->
      <div class="card">
        <div class="card-header">
          <div class="card-title">Inventory Transaction Audit Trail (Last 50 Entries)</div>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date &amp; Time</th>
                <th>Item SKU</th>
                <th>Item Name</th>
                <th>Transaction Type</th>
                <th>Quantity</th>
                <th>Unit Cost</th>
                <th>Balance After</th>
                <th>Reference</th>
                <th>Operator</th>
              </tr>
            </thead>
            <tbody>
              ${transactions.map(t => {
                const isPositive = t.quantity > 0;
                return `
                  <tr>
                    <td>${t.created_at}</td>
                    <td><strong>${t.item_sku}</strong></td>
                    <td>${t.item_name}</td>
                    <td>
                      <span class="status-pill ${
                        t.type === 'PURCHASE_RECEIPT' ? 'status-active' :
                        t.type === 'PROD_RECEIPT' ? 'status-active' :
                        t.type === 'PROD_ISSUE' ? 'status-warning' :
                        t.type === 'SALES_DISPATCH' ? 'status-in_progress' : 'status-draft'
                      }">
                        ${t.type}
                      </span>
                    </td>
                    <td>
                      <strong style="color: ${isPositive ? 'var(--success)' : 'var(--danger)'}">
                        ${isPositive ? '+' : ''}${t.quantity} ${t.item_uom}
                      </strong>
                    </td>
                    <td>${formatINR(t.unit_cost)}</td>
                    <td><strong>${t.balance_after}</strong></td>
                    <td><small>${t.reference_type || ''}: ${t.notes || ''}</small></td>
                    <td>${t.created_by_name || 'System'}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load inventory: ${err.message}</div>`;
  }
}

async function showReceivePoModal() {
  const itemsData = await API.get('/api/items');
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Receive Supplier Material (Purchase Inward)</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handleReceivePo(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>Select Item to Receive</label>
            <select id="po-item-id" class="form-control" required onchange="updatePoCostDefault(this.value)">
              ${itemsData.items.map(i => `<option value="${i.id}" data-cost="${i.unit_cost}">${i.sku} - ${i.name} (Current Stock: ${i.current_stock})</option>`).join('')}
            </select>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Quantity Inward</label>
              <input type="number" id="po-qty" class="form-control" value="50" min="1" required>
            </div>
            <div class="form-group">
              <label>Purchase Unit Cost (₹)</label>
              <input type="number" step="0.01" id="po-cost" class="form-control" value="0.00" required>
            </div>
          </div>
          <div class="form-group">
            <label>Supplier PO / Inward Reference</label>
            <input type="text" id="po-ref" class="form-control" placeholder="e.g. PO-SUP-2026-881">
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-success">Receive into Stock</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
  const firstOpt = modal.querySelector('#po-item-id option');
  if (firstOpt) updatePoCostDefault(firstOpt.value);
}

function updatePoCostDefault(itemId) {
  const opt = document.querySelector(`#po-item-id option[value="${itemId}"]`);
  if (opt) {
    document.getElementById('po-cost').value = opt.getAttribute('data-cost') || '0.00';
  }
}

async function handleReceivePo(e) {
  e.preventDefault();
  const payload = {
    item_id: Number(document.getElementById('po-item-id').value),
    quantity: Number(document.getElementById('po-qty').value),
    unit_cost: Number(document.getElementById('po-cost').value),
    reference_no: document.getElementById('po-ref').value.trim()
  };

  try {
    const res = await API.post('/api/inventory/receipt', payload);
    API.showToast(res.message, 'success');
    closeModal();
    renderInventory();
  } catch (err) {}
}

async function showStockAdjustmentModal() {
  const itemsData = await API.get('/api/items');
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Physical Inventory Cycle Count Adjustment</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handleStockAdjustment(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>Item</label>
            <select id="adj-item-id" class="form-control" required>
              ${itemsData.items.map(i => `<option value="${i.id}">${i.sku} - ${i.name} (Current: ${i.current_stock})</option>`).join('')}
            </select>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Adjustment Type</label>
              <select id="adj-type" class="form-control" required>
                <option value="SET_EXACT">Set Exact Physical Count</option>
                <option value="INCREASE">Increase Stock (+)</option>
                <option value="DECREASE">Decrease Stock (-)</option>
              </select>
            </div>
            <div class="form-group">
              <label>Quantity</label>
              <input type="number" id="adj-qty" class="form-control" value="0" min="0" required>
            </div>
          </div>
          <div class="form-group">
            <label>Reason / Audit Note</label>
            <input type="text" id="adj-reason" class="form-control" required placeholder="e.g. Month-end physical verification recount">
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Apply Adjustment</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handleStockAdjustment(e) {
  e.preventDefault();
  const payload = {
    item_id: Number(document.getElementById('adj-item-id').value),
    adjustment_type: document.getElementById('adj-type').value,
    quantity: Number(document.getElementById('adj-qty').value),
    reason: document.getElementById('adj-reason').value.trim()
  };

  try {
    const res = await API.post('/api/inventory/adjustment', payload);
    API.showToast(res.message, 'success');
    closeModal();
    renderInventory();
  } catch (err) {}
}

// -------------------------------------------------------------
// 7. Production & Work Orders Controller
// -------------------------------------------------------------
async function renderProduction() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading production orders...</div>';

  try {
    const data = await API.get('/api/production/work-orders');
    const { workOrders } = data;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">Production Work Orders (Shop-Floor Execution)</div>
          <button class="btn btn-primary" onclick="showNewWorkOrderModal()">+ New Work Order</button>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>WO Number</th>
                <th>Finished Good</th>
                <th>Target Qty</th>
                <th>Completed Qty</th>
                <th>Work Center</th>
                <th>Status</th>
                <th>Total Production Cost</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${workOrders.map(wo => {
                let actionBtns = '';
                if (wo.status === 'DRAFT') {
                  actionBtns = `<button class="btn btn-secondary btn-sm" onclick="confirmWorkOrder(${wo.id})">✓ Confirm</button>`;
                } else if (wo.status === 'CONFIRMED') {
                  actionBtns = `<button class="btn btn-primary btn-sm" onclick="issueMaterials(${wo.id})">📦 Issue Materials</button>`;
                } else if (wo.status === 'IN_PROGRESS') {
                  actionBtns = `<button class="btn btn-success btn-sm" onclick="showCompleteWorkOrderModal(${wo.id})">🏁 Complete WO</button>`;
                } else {
                  actionBtns = `<span class="status-pill status-completed">Completed</span>`;
                }

                return `
                  <tr>
                    <td><strong>${wo.wo_number}</strong></td>
                    <td>
                      <div><strong>${wo.item_name}</strong></div>
                      <small style="color: var(--text-muted);">${wo.item_sku} | Recipe: ${wo.bom_number}</small>
                    </td>
                    <td><strong>${wo.target_qty} ${wo.item_uom}</strong></td>
                    <td>${wo.completed_qty} ${wo.item_uom}</td>
                    <td>${wo.work_center_name || '—'}</td>
                    <td>
                      <span class="status-pill status-${wo.status.toLowerCase()}">${wo.status}</span>
                    </td>
                    <td>
                      ${wo.total_production_cost > 0 
                        ? `<strong style="color: var(--primary);">${formatINR(wo.total_production_cost)}</strong>` 
                        : '<span style="color: var(--text-muted)">Pending completion</span>'}
                    </td>
                    <td>
                      <div style="display: flex; gap: 6px;">
                        <button class="btn btn-secondary btn-sm" onclick="inspectWorkOrder(${wo.id})">🔍</button>
                        ${actionBtns}
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load work orders: ${err.message}</div>`;
  }
}

async function inspectWorkOrder(woId) {
  try {
    const data = await API.get(`/api/production/work-orders/${woId}`);
    const { workOrder: wo } = data;

    const modal = document.getElementById('modal-container');
    modal.innerHTML = `
      <div class="modal-content" style="max-width: 650px;">
        <div class="modal-header">
          <div class="modal-title">Work Order Execution Card: ${wo.wo_number}</div>
          <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
        </div>
        <div class="modal-body">
          <div style="background: var(--bg-main); padding: 12px; border-radius: 6px; margin-bottom: 16px; font-size: 13px;">
            <div><strong>Product:</strong> ${wo.item_name} (${wo.item_sku})</div>
            <div><strong>Target Quantity:</strong> ${wo.target_qty} ${wo.item_uom} | <strong>Status:</strong> ${wo.status}</div>
            <div><strong>Work Center:</strong> ${wo.work_center_name || 'Standard'} (Rate: ${formatINR(wo.work_center_rate || 0)}/hr)</div>
            ${wo.status === 'COMPLETED' ? `<div><strong>Completed Yield:</strong> ${wo.completed_qty} pcs | <strong>Total Cost:</strong> ${formatINR(wo.total_production_cost)}</div>` : ''}
          </div>

          <h4 style="font-size: 13px; font-weight: 700; margin-bottom: 8px;">Allocated BOM Raw Materials:</h4>
          <table class="data-table">
            <thead>
              <tr>
                <th>Component</th>
                <th>Required</th>
                <th>Issued</th>
                <th>Current Stock</th>
                <th>Availability</th>
              </tr>
            </thead>
            <tbody>
              ${wo.materials.map(m => `
                <tr>
                  <td><strong>${m.component_sku}</strong><br><small>${m.component_name}</small></td>
                  <td>${m.required_qty} ${m.component_uom}</td>
                  <td>${m.issued_qty} ${m.component_uom}</td>
                  <td>${m.component_stock}</td>
                  <td>
                    ${m.is_available === 1 
                      ? '<span class="status-pill status-active">✓ In Stock</span>' 
                      : '<span class="status-pill status-danger">⚠️ Shortage</span>'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="closeModal()">Close</button>
        </div>
      </div>
    `;
    modal.classList.remove('hidden');
  } catch (err) {}
}

async function showNewWorkOrderModal() {
  const itemsData = await API.get('/api/items');
  const finishedGoods = itemsData.items.filter(i => i.category === 'FINISHED');
  const wcData = await API.get('/api/work-centers');

  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Create Production Work Order</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handleCreateWorkOrder(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>Finished Good to Produce</label>
            <select id="wo-item-id" class="form-control" required>
              ${finishedGoods.map(fg => `<option value="${fg.id}">${fg.sku} - ${fg.name}</option>`).join('')}
            </select>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Target Quantity</label>
              <input type="number" id="wo-qty" class="form-control" value="10" min="1" required>
            </div>
            <div class="form-group">
              <label>Assigned Work Center</label>
              <select id="wo-wc-id" class="form-control" required>
                ${wcData.workCenters.map(wc => `<option value="${wc.id}">${wc.code} - ${wc.name} (${formatINR(wc.cost_per_hour)}/hr)</option>`).join('')}
              </select>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Generate Work Order</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handleCreateWorkOrder(e) {
  e.preventDefault();
  const payload = {
    item_id: Number(document.getElementById('wo-item-id').value),
    target_qty: Number(document.getElementById('wo-qty').value),
    work_center_id: Number(document.getElementById('wo-wc-id').value)
  };

  try {
    const res = await API.post('/api/production/work-orders', payload);
    API.showToast(res.message, 'success');
    closeModal();
    renderProduction();
  } catch (err) {}
}

async function confirmWorkOrder(woId) {
  try {
    const res = await API.post(`/api/production/work-orders/${woId}/confirm`);
    API.showToast(res.message, 'success');
    renderProduction();
  } catch (err) {}
}

async function issueMaterials(woId) {
  try {
    const res = await API.post(`/api/production/work-orders/${woId}/issue-materials`);
    API.showToast(res.message, 'success');
    renderProduction();
  } catch (err) {}
}

function showCompleteWorkOrderModal(woId) {
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Complete Work Order &amp; Receive Yield</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handleCompleteWorkOrder(event, ${woId})">
        <div class="modal-body">
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Completed Good Units</label>
              <input type="number" id="complete-qty" class="form-control" value="10" min="1" required>
            </div>
            <div class="form-group">
              <label>Scrap / Defect Quantity</label>
              <input type="number" id="complete-scrap" class="form-control" value="0" min="0">
            </div>
          </div>
          <div class="form-group">
            <label>Labor / Machine Hours Logged</label>
            <input type="number" step="0.25" id="complete-hours" class="form-control" value="5.0" required>
            <small style="color: var(--text-muted)">Multiplied by work center hourly rate to compute total manufacturing cost.</small>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-success">Complete &amp; Receipt Yield</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handleCompleteWorkOrder(e, woId) {
  e.preventDefault();
  const payload = {
    completed_qty: Number(document.getElementById('complete-qty').value),
    scrap_qty: Number(document.getElementById('complete-scrap').value),
    labor_hours: Number(document.getElementById('complete-hours').value)
  };

  try {
    const res = await API.post(`/api/production/work-orders/${woId}/complete`, payload);
    API.showToast(res.message, 'success');
    closeModal();
    renderProduction();
  } catch (err) {}
}

// -------------------------------------------------------------
// 8. Sales Orders & Dispatch Controller
// -------------------------------------------------------------
async function renderSales() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading sales orders...</div>';

  try {
    const data = await API.get('/api/sales/orders');
    const { salesOrders } = data;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">Sales Orders &amp; Fulfillment (${salesOrders.length})</div>
          <button class="btn btn-primary" onclick="showNewSalesOrderModal()">+ New Sales Order</button>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>SO Number</th>
                <th>Customer</th>
                <th>Order Date</th>
                <th>Items Count</th>
                <th>Subtotal</th>
                <th>GST (18%)</th>
                <th>Grand Total</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${salesOrders.map(so => {
                let actionBtn = '';
                if (so.status === 'DRAFT') {
                  actionBtn = `<button class="btn btn-secondary btn-sm" onclick="confirmSalesOrder(${so.id})">✓ Confirm</button>`;
                } else if (so.status === 'CONFIRMED') {
                  actionBtn = `<button class="btn btn-primary btn-sm" onclick="dispatchSalesOrder(${so.id})">🚚 Dispatch Goods</button>`;
                } else if (so.status === 'DISPATCHED') {
                  actionBtn = `<button class="btn btn-success btn-sm" onclick="generateInvoice(${so.id})">🧾 Generate Invoice</button>`;
                } else if (so.status === 'INVOICED') {
                  actionBtn = `<span class="status-pill status-completed">Invoiced (${so.invoice_number || ''})</span>`;
                }

                return `
                  <tr>
                    <td><strong>${so.so_number}</strong></td>
                    <td>
                      <div><strong>${so.customer_name}</strong></div>
                      <small style="color: var(--text-muted)">${so.customer_code}</small>
                    </td>
                    <td>${so.order_date}</td>
                    <td>${so.item_count} items</td>
                    <td>${formatINR(so.subtotal)}</td>
                    <td>${formatINR(so.tax_amount)}</td>
                    <td><strong style="color: var(--primary);">${formatINR(so.grand_total)}</strong></td>
                    <td>
                      <span class="status-pill status-${so.status.toLowerCase()}">${so.status}</span>
                    </td>
                    <td>
                      <div style="display: flex; gap: 6px;">
                        ${actionBtn}
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load sales orders: ${err.message}</div>`;
  }
}

async function showNewSalesOrderModal() {
  const custData = await API.get('/api/customers');
  const itemsData = await API.get('/api/items');
  const finishedGoods = itemsData.items.filter(i => i.category === 'FINISHED');

  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 620px;">
      <div class="modal-header">
        <div class="modal-title">Create Sales Order</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handleCreateSalesOrder(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>Customer</label>
            <select id="so-cust-id" class="form-control" required>
              ${custData.customers.map(c => `<option value="${c.id}">${c.code} - ${c.name}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label>Finished Product to Order</label>
            <select id="so-item-id" class="form-control" required onchange="updateSoPriceDefault(this)">
              ${finishedGoods.map(fg => `
                <option value="${fg.id}" data-price="${fg.selling_price}" data-stock="${fg.current_stock}">
                  ${fg.sku} - ${fg.name} (Stock: ${fg.current_stock} pcs | Price: ${formatINR(fg.selling_price)})
                </option>
              `).join('')}
            </select>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Order Quantity</label>
              <input type="number" id="so-qty" class="form-control" value="5" min="1" required oninput="calcSoTotal()">
            </div>
            <div class="form-group">
              <label>Agreed Unit Price (₹)</label>
              <input type="number" step="0.01" id="so-price" class="form-control" value="2800" required oninput="calcSoTotal()">
            </div>
          </div>
          <div style="background: var(--bg-main); padding: 12px; border-radius: 6px; font-size: 13px;">
            <div style="display: flex; justify-content: space-between;">
              <span>Subtotal:</span>
              <strong id="so-calc-subtotal">₹0</strong>
            </div>
            <div style="display: flex; justify-content: space-between; margin-top: 4px;">
              <span>GST (18%):</span>
              <strong id="so-calc-tax">₹0</strong>
            </div>
            <div style="display: flex; justify-content: space-between; margin-top: 4px; font-size: 15px; color: var(--primary);">
              <span>Grand Total:</span>
              <strong id="so-calc-grand">₹0</strong>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Order</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
  const sel = modal.querySelector('#so-item-id');
  if (sel) updateSoPriceDefault(sel);
}

function updateSoPriceDefault(selectEl) {
  const opt = selectEl.options[selectEl.selectedIndex];
  if (opt) {
    document.getElementById('so-price').value = opt.getAttribute('data-price') || '0';
    calcSoTotal();
  }
}

function calcSoTotal() {
  const qty = Number(document.getElementById('so-qty').value) || 0;
  const price = Number(document.getElementById('so-price').value) || 0;
  const subtotal = qty * price;
  const tax = subtotal * 0.18;
  const grand = subtotal + tax;

  document.getElementById('so-calc-subtotal').innerText = formatINR(subtotal);
  document.getElementById('so-calc-tax').innerText = formatINR(tax);
  document.getElementById('so-calc-grand').innerText = formatINR(grand);
}

async function handleCreateSalesOrder(e) {
  e.preventDefault();
  const payload = {
    customer_id: Number(document.getElementById('so-cust-id').value),
    items: [
      {
        item_id: Number(document.getElementById('so-item-id').value),
        quantity: Number(document.getElementById('so-qty').value),
        unit_price: Number(document.getElementById('so-price').value)
      }
    ]
  };

  try {
    const res = await API.post('/api/sales/orders', payload);
    API.showToast(res.message, 'success');
    closeModal();
    renderSales();
  } catch (err) {}
}

async function confirmSalesOrder(soId) {
  try {
    const res = await API.post(`/api/sales/orders/${soId}/confirm`);
    API.showToast(res.message, 'success');
    renderSales();
  } catch (err) {}
}

async function dispatchSalesOrder(soId) {
  try {
    const res = await API.post(`/api/sales/orders/${soId}/dispatch`);
    API.showToast(res.message, 'success');
    renderSales();
  } catch (err) {}
}

async function generateInvoice(soId) {
  try {
    const res = await API.post(`/api/sales/orders/${soId}/invoice`);
    API.showToast(res.message, 'success');
    renderSales();
  } catch (err) {}
}

// -------------------------------------------------------------
// 9. Invoices & Order-to-Cash Controller
// -------------------------------------------------------------
async function renderInvoices() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading invoices...</div>';

  try {
    const data = await API.get('/api/sales/invoices');
    const { invoices } = data;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">Tax Invoices &amp; Accounts Receivable (${invoices.length})</div>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Invoice Number</th>
                <th>Order Ref</th>
                <th>Customer</th>
                <th>Issue Date</th>
                <th>Due Date</th>
                <th>Subtotal</th>
                <th>GST (18%)</th>
                <th>Grand Total</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${invoices.map(inv => `
                <tr>
                  <td><strong>${inv.invoice_number}</strong></td>
                  <td>${inv.so_number}</td>
                  <td>
                    <div><strong>${inv.customer_name}</strong></div>
                    <small style="color: var(--text-muted)">GSTIN: ${inv.customer_tax_id || '—'}</small>
                  </td>
                  <td>${inv.issue_date}</td>
                  <td>${inv.due_date}</td>
                  <td>${formatINR(inv.subtotal)}</td>
                  <td>${formatINR(inv.tax_amount)}</td>
                  <td><strong style="color: var(--primary);">${formatINR(inv.grand_total)}</strong></td>
                  <td>
                    <span class="status-pill status-${inv.status.toLowerCase()}">${inv.status}</span>
                  </td>
                  <td>
                    <div style="display: flex; gap: 6px;">
                      <button class="btn btn-secondary btn-sm" onclick="viewInvoiceModal(${inv.id})">👁️ Preview</button>
                      ${inv.status === 'UNPAID' 
                        ? `<button class="btn btn-success btn-sm" onclick="showPayInvoiceModal(${inv.id})">💰 Pay</button>` 
                        : '<span style="font-size: 11px; color: var(--success); font-weight: 600;">✓ Settled</span>'}
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load invoices: ${err.message}</div>`;
  }
}

async function viewInvoiceModal(invId) {
  try {
    const data = await API.get(`/api/sales/invoices/${invId}`);
    const { invoice: inv } = data;

    const modal = document.getElementById('modal-container');
    modal.innerHTML = `
      <div class="modal-content" style="max-width: 680px;">
        <div class="modal-header">
          <div class="modal-title">Tax Invoice Preview: ${inv.invoice_number}</div>
          <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
        </div>
        <div class="modal-body" style="font-size: 13.5px;">
          <!-- Header Banner -->
          <div style="display: flex; justify-content: space-between; border-bottom: 2px solid var(--border); padding-bottom: 12px; margin-bottom: 16px;">
            <div>
              <h2 style="font-size: 18px; color: var(--primary);">FactoryFlow Precision Ltd</h2>
              <div style="color: var(--text-muted); font-size: 12px;">NIT Tiruchirappalli Industrial Zone, Tamil Nadu</div>
              <div style="color: var(--text-muted); font-size: 12px;">GSTIN: 33AAACF1000P1Z1</div>
            </div>
            <div style="text-align: right;">
              <div style="font-size: 18px; font-weight: 800;">TAX INVOICE</div>
              <div><strong>${inv.invoice_number}</strong></div>
              <div style="font-size: 12px; color: var(--text-muted);">Issue Date: ${inv.issue_date}</div>
              <div style="font-size: 12px; color: var(--text-muted);">Due Date: ${inv.due_date}</div>
            </div>
          </div>

          <!-- Billed To -->
          <div style="background: var(--bg-main); padding: 12px; border-radius: 6px; margin-bottom: 16px;">
            <div style="font-weight: 700; color: var(--text-muted); font-size: 11px; text-transform: uppercase;">Billed To:</div>
            <div style="font-size: 14px; font-weight: 700;">${inv.customer_name}</div>
            <div>${inv.customer_address || ''}</div>
            <div>GSTIN: <strong>${inv.customer_tax_id || 'N/A'}</strong></div>
          </div>

          <!-- Line Items -->
          <table class="data-table" style="margin-bottom: 16px;">
            <thead>
              <tr>
                <th>Item / SKU</th>
                <th>Quantity</th>
                <th>Unit Price</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              ${inv.items.map(item => `
                <tr>
                  <td><strong>${item.item_sku}</strong> - ${item.item_name}</td>
                  <td>${item.quantity} ${item.item_uom}</td>
                  <td>${formatINR(item.unit_price)}</td>
                  <td><strong>${formatINR(item.total_price)}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>

          <!-- Totals Breakdown -->
          <div style="display: flex; justify-content: flex-end;">
            <div style="width: 260px;">
              <div style="display: flex; justify-content: space-between; padding: 4px 0;">
                <span>Subtotal:</span>
                <strong>${formatINR(inv.subtotal)}</strong>
              </div>
              <div style="display: flex; justify-content: space-between; padding: 4px 0;">
                <span>CGST (9%):</span>
                <strong>${formatINR(inv.tax_amount / 2)}</strong>
              </div>
              <div style="display: flex; justify-content: space-between; padding: 4px 0;">
                <span>SGST (9%):</span>
                <strong>${formatINR(inv.tax_amount / 2)}</strong>
              </div>
              <div style="display: flex; justify-content: space-between; padding: 8px 0; border-top: 2px solid var(--border); font-size: 16px; color: var(--primary);">
                <span>Total Payable:</span>
                <strong>${formatINR(inv.grand_total)}</strong>
              </div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="closeModal()">Close</button>
          <button class="btn btn-primary" onclick="window.print()">🖨️ Print Invoice</button>
        </div>
      </div>
    `;
    modal.classList.remove('hidden');
  } catch (err) {}
}

function showPayInvoiceModal(invId) {
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Record Payment Received</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()">✕</button>
      </div>
      <form onsubmit="handlePayInvoice(event, ${invId})">
        <div class="modal-body">
          <div class="form-group">
            <label>Payment Reference / NEFT UTR</label>
            <input type="text" id="pay-ref" class="form-control" required placeholder="e.g. SBIN-NEFT-20261122-998">
          </div>
          <div class="form-group">
            <label>Notes</label>
            <input type="text" id="pay-notes" class="form-control" placeholder="Direct bank credit confirmed">
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-success">Mark Paid</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handlePayInvoice(e, invId) {
  e.preventDefault();
  const payload = {
    payment_reference: document.getElementById('pay-ref').value.trim(),
    notes: document.getElementById('pay-notes').value.trim()
  };

  try {
    const res = await API.post(`/api/sales/invoices/${invId}/pay`, payload);
    API.showToast(res.message, 'success');
    closeModal();
    renderInvoices();
  } catch (err) {}
}

// -------------------------------------------------------------
// 10. Reports & Profit Margins Controller
// -------------------------------------------------------------
async function renderReports() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading profitability & yield reports...</div>';

  try {
    const prodData = await API.get('/api/reports/production');
    const marginData = await API.get('/api/reports/profitability');

    const { workOrderPerformance, workCenterStats } = prodData;
    const { overall, products } = marginData;

    container.innerHTML = `
      <!-- Overall Profitability KPIs -->
      <div class="kpi-grid">
        <div class="kpi-card" style="border-left: 4px solid var(--primary);">
          <div class="kpi-title">Gross Revenue Realized</div>
          <div class="kpi-value">${formatINR(overall.total_revenue)}</div>
          <div class="kpi-subtitle">From delivered finished products</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid var(--danger);">
          <div class="kpi-title">Cost of Goods Sold (COGS)</div>
          <div class="kpi-value">${formatINR(overall.total_cogs)}</div>
          <div class="kpi-subtitle">BOM Materials &amp; Labor consumed</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid var(--success);">
          <div class="kpi-title">Gross Profit Margin</div>
          <div class="kpi-value">${formatINR(overall.total_gross_profit)}</div>
          <div class="kpi-subtitle">Average Margin: <strong>${overall.margin_pct}%</strong></div>
        </div>
      </div>

      <!-- Product-by-Product Margin Table -->
      <div class="card">
        <div class="card-header">
          <div class="card-title">Product Profitability Breakdown (BOM COGS vs Selling Price)</div>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Finished Product</th>
                <th>Standard COGS (BOM)</th>
                <th>Selling Price</th>
                <th>Unit Margin</th>
                <th>Margin %</th>
                <th>Units Sold</th>
                <th>Total Revenue</th>
                <th>Total Gross Profit</th>
              </tr>
            </thead>
            <tbody>
              ${products.map(p => `
                <tr>
                  <td><strong>${p.name}</strong> (${p.sku})</td>
                  <td>${formatINR(p.unit_cogs)}</td>
                  <td>${formatINR(p.unit_price)}</td>
                  <td><strong style="color: var(--success);">${formatINR(p.unit_gross_margin)}</strong></td>
                  <td><span class="status-pill status-active">${p.margin_percentage.toFixed(1)}%</span></td>
                  <td>${p.total_units_sold}</td>
                  <td>${formatINR(p.total_revenue)}</td>
                  <td><strong style="color: var(--primary);">${formatINR(p.total_gross_profit)}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Work Center Load & Utilization -->
      <div class="card">
        <div class="card-header">
          <div class="card-title">Work Center Utilization &amp; Labor Costing</div>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Work Center</th>
                <th>Operating Rate</th>
                <th>Total Assigned Orders</th>
                <th>Total Logged Hours</th>
                <th>Total Labor Cost Absorbed</th>
                <th>Operational Status</th>
              </tr>
            </thead>
            <tbody>
              ${workCenterStats.map(wc => `
                <tr>
                  <td><strong>${wc.code}</strong> - ${wc.name}</td>
                  <td>${formatINR(wc.cost_per_hour)}/hr</td>
                  <td>${wc.total_assigned_orders} orders</td>
                  <td><strong>${wc.total_logged_hours} hrs</strong></td>
                  <td><strong style="color: var(--primary);">${formatINR(wc.total_labor_cost)}</strong></td>
                  <td><span class="status-pill status-active">${wc.status}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load reports: ${err.message}</div>`;
  }
}

// -------------------------------------------------------------
// 11. System Audit Trail Controller
// -------------------------------------------------------------
async function renderAudit() {
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading audit trail...</div>';

  try {
    const data = await API.get('/api/reports/audit-trail');
    const { logs } = data;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">System Compliance &amp; Security Audit Trail (${logs.length} Actions)</div>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Operator</th>
                <th>Role</th>
                <th>Action</th>
                <th>Target Entity</th>
                <th>Operational Details</th>
              </tr>
            </thead>
            <tbody>
              ${logs.map(l => `
                <tr>
                  <td>${l.created_at}</td>
                  <td><strong>${l.user_name || 'System'}</strong><br><small style="color: var(--text-muted)">${l.user_email || ''}</small></td>
                  <td><span class="user-role-badge role-admin">${l.user_role || 'ADMIN'}</span></td>
                  <td><span class="status-pill status-in_progress">${l.action}</span></td>
                  <td>${l.entity} #${l.entity_id || ''}</td>
                  <td style="font-family: monospace; font-size: 11.5px; max-width: 380px; word-break: break-all;">
                    ${typeof l.details === 'string' ? l.details : JSON.stringify(l.details)}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="toast toast-error">Failed to load audit logs: ${err.message}</div>`;
  }
}

// -------------------------------------------------------------
// Reusable Modal Utilities
// -------------------------------------------------------------
function closeModal() {
  const modal = document.getElementById('modal-container');
  modal.classList.add('hidden');
  modal.innerHTML = '';
}

// Close modal on click outside backdrop
document.addEventListener('click', (e) => {
  const modal = document.getElementById('modal-container');
  if (e.target === modal) {
    closeModal();
  }
});

// Boot application upon page load
window.addEventListener('DOMContentLoaded', () => {
  initApp();
});
