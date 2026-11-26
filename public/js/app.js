/**
 * Application Controller (public/js/app.js)
 * -----------------------------------------
 * Implements client-side Single-Page Navigation, Data Rendering,
 * Real-Time Calculations, and Modal Workflows.
 */

let currentView = 'dashboard';

// Format currency in Indian Rupees (INR)
function formatINR(val, maxDecimals = 2) {
  const num = Number(val) || 0;
  return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: maxDecimals });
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
  const avatarEl = document.getElementById('current-user-avatar');
  if (avatarEl && user.name) {
    avatarEl.innerText = user.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  }
  const roleEl = document.getElementById('current-user-role');
  roleEl.innerText = user.role.replace(/_/g, ' ');
  roleEl.className = `user-role-badge role-${user.role}`;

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

  // Auto-close mobile drawer on navigation
  const sidebar = document.querySelector('.sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (sidebar && sidebar.classList.contains('open')) {
    sidebar.classList.remove('open');
    if (backdrop) backdrop.classList.add('hidden');
  }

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
    const { kpis, production_summary, sales_summary, recent_activity } = data;
    const user = API.getUser() || {};
    const isReadOnly = user.role === 'accountant';

    container.innerHTML = `
      <!-- KPI Stats Grid -->
      <div class="kpi-grid">
        <div class="kpi-card" style="border-left: 4px solid var(--primary);">
          <div class="kpi-title">Invoiced Revenue</div>
          <div class="kpi-value">${formatINR(kpis.total_invoiced_rupees)}</div>
          <div class="kpi-subtitle">Collected: ${formatINR(kpis.total_collected_rupees)} | Outstanding: ${formatINR(kpis.total_outstanding_rupees)}</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid var(--success);">
          <div class="kpi-title">Inventory Valuation</div>
          <div class="kpi-value">${formatINR(kpis.inventory_valuation_rupees)}</div>
          <div class="kpi-subtitle">${kpis.total_sales_orders || 0} Total Orders (${sales_summary ? (sales_summary.draft || 0) : 0} Pending Approval)</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid var(--info);">
          <div class="kpi-title">Production Work Orders</div>
          <div class="kpi-value">${kpis.active_work_orders || 0} In Progress</div>
          <div class="kpi-subtitle">${kpis.completed_work_orders || 0} Completed (${production_summary ? (production_summary.total_produced || 0) : 0} pkts produced)</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid ${kpis.low_stock_items > 0 ? 'var(--danger)' : 'var(--success)'};">
          <div class="kpi-title">Stock Reorder Alerts</div>
          <div class="kpi-value">${kpis.low_stock_items || 0} SKUs Low</div>
          <div class="kpi-subtitle">${kpis.low_stock_items > 0 ? 'Urgent purchase order required' : 'All items above reorder thresholds'}</div>
        </div>
      </div>

      ${isReadOnly ? `
        <div class="card" style="margin-bottom: 24px; padding: 14px 20px; background: var(--info-light); border-color: var(--info);">
          <strong style="color: var(--info-text);">Read-Only Accountant / Auditor Mode:</strong>
          <span style="font-size: 13px; color: var(--info-text);">You have full visibility into inventory, GST registers, production costing, and audit logs. Mutations are disabled by role policy.</span>
        </div>
      ` : `
        <!-- Quick Action Bar -->
        <div class="card" style="margin-bottom: 24px; padding: 18px 20px; background: #ffffff;">
          <div style="font-size: 13px; font-weight: 700; text-transform: uppercase; color: var(--text-muted); margin-bottom: 12px;">
            Quick ERP Workflow Launchers
          </div>
          <div style="display: flex; gap: 10px; flex-wrap: wrap;">
            ${(user.role === 'owner' || user.role === 'factory_admin' || user.role === 'production_supervisor') ? `<button class="btn btn-primary" onclick="showNewWorkOrderModal()">+ New Work Order</button>` : ''}
            ${(user.role === 'owner' || user.role === 'factory_admin' || user.role === 'salesman') ? `<button class="btn btn-secondary" onclick="showNewSalesOrderModal()">+ New Sales Order</button>` : ''}
            ${(user.role === 'owner' || user.role === 'factory_admin') ? `<button class="btn btn-secondary" onclick="showReceivePoModal()">+ Receive Supplier Inward</button>` : ''}
            ${(user.role === 'owner' || user.role === 'factory_admin') ? `<button class="btn btn-secondary" onclick="showStockAdjustmentModal()">Stock Adjustment</button>` : ''}
          </div>
        </div>
      `}

      <!-- Benchmark Overview Card -->
      <div class="card">
        <div class="card-header">
          <div class="card-title">NIT Tiruchirappalli Benchmark Manufacturing Flow (Murukku 200g)</div>
          <span class="status-pill status-active">Verified Baseline</span>
        </div>
        <div style="padding: 20px; font-size: 13.5px; line-height: 1.6; color: var(--text-main);">
          <p>
            FactoryFlow integrates the complete <strong>Food Processing Manufacturing Cycle</strong>:
          </p>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin-top: 14px;">
            <div style="background: var(--bg-main); padding: 14px; border-radius: 8px; border: 1px solid var(--border);">
              <strong>1. Master Data &amp; BOM</strong>
              <p style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">
                Raw &amp; packaging materials, active BOM recipes, and weighted-average costing (WAC).
              </p>
            </div>
            <div style="background: var(--bg-main); padding: 14px; border-radius: 8px; border: 1px solid var(--border);">
              <strong>2. Shop-Floor Production</strong>
              <p style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">
                Work Orders issue actual materials, track oil/packaging variances, and compute yield &amp; batch cost.
              </p>
            </div>
            <div style="background: var(--bg-main); padding: 14px; border-radius: 8px; border: 1px solid var(--border);">
              <strong>3. Sales-to-Invoice (Order-to-Cash)</strong>
              <p style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">
                Salesman order entry, ATP shortage check, goods dispatch, 5% GST Invoicing (CGST/SGST &amp; IGST) &amp; partial payments.
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- Recent System Activity -->
      <div class="card">
        <div class="card-header">
          <div class="card-title">Recent System Activity &amp; Audit Trail</div>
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
                  <td><span class="user-role-badge role-${a.user_role || 'factory_admin'}">${(a.user_role || 'SYSTEM').replace(/_/g, ' ')}</span></td>
                  <td><span class="status-pill status-in_progress">${a.action}</span></td>
                  <td>${a.entity_type || 'system'}${a.entity_id ? ' #' + a.entity_id : ''}</td>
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
            <input type="text" id="items-search-input" placeholder="Search SKU or Name..." class="form-control" style="width: 220px; padding: 5px 10px;" oninput="filterItemsTable()">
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
                <th>Standard BOM Cost</th>
                <th>Selling Price</th>
                <th>Stock Status</th>
              </tr>
            </thead>
            <tbody>
              ${items.length === 0 ? `
                <tr><td colspan="10" style="text-align:center; padding:24px; color:var(--text-muted)">No items in master catalog.</td></tr>
              ` : items.map(i => {
                const isLow = i.current_stock <= i.reorder_level;
                const bpd = i.base_per_display || 1;
                const reorderDisplay = (i.reorder_level || 0) / bpd;
                const uom = i.display_uom || i.base_uom || 'pcs';
                const catClass = i.category === 'RAW' ? 'status-draft' : i.category === 'PACKAGING' ? 'status-in_progress' : 'status-completed';
                return `
                  <tr class="item-row" data-text="${i.sku.toLowerCase()} ${i.name.toLowerCase()}">
                    <td><strong>${i.sku}</strong></td>
                    <td>
                      <div>${i.name}</div>
                      <small style="color: var(--text-muted)">${i.description || ''}</small>
                    </td>
                    <td>
                      <span class="status-pill ${catClass}">
                        ${i.category}
                      </span>
                    </td>
                    <td>${uom}</td>
                    <td><strong style="color: ${isLow ? 'var(--danger)' : 'var(--text-main)'}">${i.display_stock} ${uom}</strong></td>
                    <td>${reorderDisplay} ${uom}</td>
                    <td>${formatINR(i.display_cost_rupees, 3)} / ${uom}</td>
                    <td>
                      ${i.category === 'FINISHED' && i.standard_bom_unit_cost_rupees !== null && i.standard_bom_unit_cost_rupees !== undefined
                        ? `<div title="Standard BOM material cost at current rates" style="font-weight: 600; color: var(--primary);">${formatINR(i.standard_bom_unit_cost_rupees, 3)} / ${uom}</div>
                           <small style="color: var(--text-muted)">Batch: ${formatINR(i.standard_bom_batch_cost_rupees)}</small>`
                        : '<span style="color: var(--text-muted)">—</span>'}
                    </td>
                    <td>${i.category === 'FINISHED' ? `<strong>${formatINR(i.display_selling_rupees)}</strong>` : '<span style="color: var(--text-muted)">—</span>'}</td>
                    <td>
                      ${isLow 
                        ? '<span class="status-pill status-danger">Low Stock</span>'
                        : '<span class="status-pill status-active">Adequate</span>'}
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
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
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
                <th>Components</th>
                <th>Standard BOM Material Cost</th>
                <th>Catalog Price</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${boms.length === 0 ? `
                <tr><td colspan="8" style="text-align:center; padding:24px; color:var(--text-muted)">No Bills of Materials defined yet.</td></tr>
              ` : boms.map(b => `
                <tr>
                  <td><strong>${b.bom_number}</strong></td>
                  <td>
                    <div><strong>${b.finished_good_name}</strong></div>
                    <small style="color: var(--text-muted);">${b.finished_good_sku} (Batch: ${b.expected_output} ${b.finished_good_uom})</small>
                  </td>
                  <td>${b.version}</td>
                  <td>${b.component_count} components</td>
                  <td>
                    <strong style="color: var(--primary);">${formatINR(b.standard_bom_batch_cost_rupees)} / batch</strong>
                    <br><small style="color: var(--text-muted);">${formatINR(b.standard_bom_unit_cost_rupees, 3)} / ${b.finished_good_uom}</small>
                  </td>
                  <td>${formatINR(b.finished_good_selling_price_rupees)} / ${b.finished_good_uom}</td>
                  <td><span class="status-pill status-active">${b.status}</span></td>
                  <td>
                    <button class="btn btn-secondary btn-sm" onclick="viewBomDetails(${b.id})">Inspect Recipe</button>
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
      <div class="modal-content" style="max-width: 720px;">
        <div class="modal-header">
          <div class="modal-title">BOM Recipe: ${bom.bom_number} (${bom.finished_good_name})</div>
          <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
        </div>
        <div class="modal-body">
          <div style="background: var(--bg-main); padding: 12px; border-radius: 6px; margin-bottom: 16px; font-size: 13px;">
            <div><strong>Finished Good:</strong> ${bom.finished_good_name} (${bom.finished_good_sku}) &bull; Expected Output: <strong>${bom.expected_output} ${bom.finished_good_uom}</strong></div>
            <div><strong>Version:</strong> ${bom.version} | <strong>Status:</strong> ${bom.status}</div>
            <div><strong>Notes:</strong> ${bom.notes || 'Standard manufacturing recipe'}</div>
          </div>

          <h4 style="font-size: 13px; font-weight: 700; margin-bottom: 8px;">Required Raw Materials &amp; Packaging per Batch:</h4>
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
              ${bom.components.map(c => {
                const uom = c.display_uom || c.base_uom || 'pcs';
                return `
                  <tr>
                    <td><strong>${c.component_sku}</strong></td>
                    <td>${c.component_name}</td>
                    <td><strong>${c.display_qty} ${uom}</strong></td>
                    <td style="color: ${c.component_stock < c.quantity ? 'var(--danger)' : 'var(--success)'}">${c.display_stock} ${uom}</td>
                    <td>${formatINR(c.unit_cost_rupees, 3)} / ${uom}</td>
                    <td><strong>${formatINR(c.line_cost_rupees)}</strong></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
            <tfoot>
              <tr style="background: var(--bg-main); font-weight: 700;">
                <td colspan="5" style="text-align: right;">Standard BOM Batch Material Cost (${bom.expected_output} ${bom.finished_good_uom}):</td>
                <td style="color: var(--primary);">${formatINR(bom.standard_bom_batch_cost_rupees)}</td>
              </tr>
              <tr style="background: var(--bg-main); font-weight: 700;">
                <td colspan="5" style="text-align: right;">Standard BOM Material Cost per ${bom.finished_good_uom}:</td>
                <td style="color: var(--primary);">${formatINR(bom.standard_bom_unit_cost_rupees, 3)}</td>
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
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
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
                <button type="button" class="btn btn-danger btn-sm" onclick="this.parentElement.remove()" aria-label="Remove"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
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
                <th>Name / Production Line</th>
                <th>Status</th>
                <th>Created At</th>
              </tr>
            </thead>
            <tbody>
              ${workCenters.length === 0 ? `
                <tr><td colspan="4" style="text-align:center; padding:24px; color:var(--text-muted)">No work centers registered.</td></tr>
              ` : workCenters.map(wc => `
                <tr>
                  <td><strong>${wc.code}</strong></td>
                  <td>${wc.name}</td>
                  <td><span class="status-pill status-active">${wc.status}</span></td>
                  <td>${wc.created_at || '—'}</td>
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
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>
      <form onsubmit="handleCreateWorkCenter(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>Work Center Code</label>
            <input type="text" id="wc-code" class="form-control" required placeholder="e.g. WC-MUR02">
          </div>
          <div class="form-group">
            <label>Work Center Name / Production Line</label>
            <input type="text" id="wc-name" class="form-control" required placeholder="e.g. Secondary Frying &amp; Packing Line">
          </div>
          <div class="form-group">
            <label>Operational Status</label>
            <select id="wc-status" class="form-control">
              <option value="ACTIVE">ACTIVE</option>
              <option value="MAINTENANCE">MAINTENANCE</option>
              <option value="OFFLINE">OFFLINE</option>
            </select>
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
    status: document.getElementById('wc-status').value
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
                <th>GSTIN &amp; State</th>
                <th>Type &amp; Terms</th>
                <th>Contact</th>
                <th>Total Invoiced</th>
                <th>Outstanding Balance</th>
              </tr>
            </thead>
            <tbody>
              ${customers.length === 0 ? `
                <tr><td colspan="7" style="text-align:center; padding:24px; color:var(--text-muted)">No customers registered.</td></tr>
              ` : customers.map(c => `
                <tr>
                  <td><strong>${c.code}</strong></td>
                  <td>
                    <div><strong>${c.name}</strong></div>
                    <small style="color: var(--text-muted)">${c.address || ''}</small>
                  </td>
                  <td>
                    <div><code>${c.gstin || '—'}</code></div>
                    <small style="color: var(--text-muted)">State Code: ${c.state_code || '—'}</small>
                  </td>
                  <td>
                    <span class="status-pill status-draft">${(c.customer_type || 'retailer').toUpperCase()}</span>
                    <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">${c.payment_terms || 'Net 30'} &bull; ${c.total_orders || 0} orders</div>
                  </td>
                  <td>
                    <div>${c.email || '—'}</div>
                    <small style="color: var(--text-muted)">${c.phone || ''}</small>
                  </td>
                  <td>
                    <div>${formatINR(c.total_invoiced_rupees)}</div>
                    <small style="color: var(--text-muted)">Paid: ${formatINR(c.total_paid_rupees)}</small>
                  </td>
                  <td>
                    <strong style="color: ${(c.outstanding_paise || 0) > 0 ? 'var(--danger)' : 'var(--success)'}">
                      ${formatINR(c.outstanding_rupees)}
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
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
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

    const totalValRupees = summaryData.total_valuation_rupees || 0;
    const byCategory = summaryData.by_category || {};
    const lowStockCount = summaryData.low_stock_count || 0;
    const totalSkus = Array.isArray(summaryData.items) ? summaryData.items.length : 0;
    const transactions = ledgerData.transactions || [];

    const categoryLabels = {
      RAW: 'Raw Materials',
      PACKAGING: 'Packaging Materials',
      FINISHED: 'Finished Goods'
    };

    container.innerHTML = `
      <!-- Category Valuation Cards -->
      <div class="kpi-grid">
        <div class="kpi-card" style="border-left: 4px solid var(--primary);">
          <div class="kpi-title">Total Warehouse Valuation</div>
          <div class="kpi-value">${formatINR(totalValRupees)}</div>
          <div class="kpi-subtitle">${totalSkus} SKUs tracked &bull; ${lowStockCount} low stock</div>
        </div>
        ${Object.entries(byCategory).map(([cat, stats]) => `
          <div class="kpi-card">
            <div class="kpi-title">${categoryLabels[cat] || cat} Valuation</div>
            <div class="kpi-value">${formatINR((stats.valuation_paise || 0) / 100)}</div>
            <div class="kpi-subtitle">${stats.count} SKUs in ${cat}</div>
          </div>
        `).join('')}
      </div>

      <!-- Inventory Action Bar -->
      <div class="card" style="padding: 16px 20px; margin-bottom: 24px;">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
          <div style="font-size: 14px; font-weight: 700;">Inventory Actions &amp; Auditing</div>
          <div style="display: flex; gap: 10px;">
            <button class="btn btn-primary" onclick="showReceivePoModal()">+ Receive Supplier Goods (PO)</button>
            <button class="btn btn-secondary" onclick="showStockAdjustmentModal()">Physical Stock Count Adjustment</button>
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
              ${transactions.length === 0 ? `
                <tr><td colspan="9" style="text-align:center; padding:24px; color:var(--text-muted)">No inventory transactions recorded yet.</td></tr>
              ` : transactions.map(t => {
                const isPositive = t.quantity > 0;
                const bpd = t.base_per_display || 1;
                const dispQty = t.quantity / bpd;
                const dispBal = t.balance_after / bpd;
                const uom = t.display_uom || t.base_uom || '';
                const unitCostRupees = (t.unit_cost_cp || 0) / 10000;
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
                        ${isPositive ? '+' : ''}${dispQty} ${uom}
                      </strong>
                    </td>
                    <td>${formatINR(unitCostRupees, 3)} / ${uom}</td>
                    <td><strong>${dispBal} ${uom}</strong></td>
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
  const purchasable = itemsData.items.filter(i => i.category !== 'FINISHED');
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Receive Supplier Material (Purchase Inward)</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>
      <form onsubmit="handleReceivePo(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>Select Item to Receive</label>
            <select id="po-item-id" class="form-control" required onchange="updatePoCostDefault(this.value)">
              ${purchasable.map(i => `
                <option value="${i.id}" data-cost="${i.display_cost_rupees}" data-uom="${i.display_uom}">
                  ${i.sku} - ${i.name} (Stock: ${i.display_stock} ${i.display_uom})
                </option>
              `).join('')}
            </select>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Quantity Inward (<span id="po-uom-label">kg</span>)</label>
              <input type="number" step="0.01" id="po-qty" class="form-control" value="60" min="0.01" required>
            </div>
            <div class="form-group">
              <label>Purchase Unit Cost (₹ / <span id="po-cost-uom-label">kg</span>)</label>
              <input type="number" step="0.001" id="po-cost" class="form-control" value="45.00" required>
            </div>
          </div>
          <div class="form-group">
            <label>Supplier Name</label>
            <input type="text" id="po-supplier" class="form-control" placeholder="e.g. Cauvery Flour Mill" value="Direct Supplier">
          </div>
          <div class="form-group">
            <label>Notes / Reference</label>
            <input type="text" id="po-notes" class="form-control" placeholder="e.g. PO-01 Rice Flour Batch">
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
    document.getElementById('po-cost').value = opt.getAttribute('data-cost') || '0';
    const uom = opt.getAttribute('data-uom') || 'unit';
    const u1 = document.getElementById('po-uom-label');
    const u2 = document.getElementById('po-cost-uom-label');
    if (u1) u1.innerText = uom;
    if (u2) u2.innerText = uom;
  }
}

async function handleReceivePo(e) {
  e.preventDefault();
  const payload = {
    item_id: Number(document.getElementById('po-item-id').value),
    quantity_display: Number(document.getElementById('po-qty').value),
    unit_cost_rupees: Number(document.getElementById('po-cost').value),
    supplier_name: document.getElementById('po-supplier').value.trim(),
    notes: document.getElementById('po-notes').value.trim()
  };

  try {
    const res = await API.post('/api/inventory/purchase', payload);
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
        <div class="modal-title">Physical Inventory Adjustment</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>
      <form onsubmit="handleStockAdjustment(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>Item</label>
            <select id="adj-item-id" class="form-control" required>
              ${itemsData.items.map(i => `
                <option value="${i.id}" data-bpd="${i.base_per_display}" data-base-uom="${i.base_uom}">
                  ${i.sku} - ${i.name} (Current: ${i.display_stock} ${i.display_uom} / ${i.current_stock} ${i.base_uom})
                </option>
              `).join('')}
            </select>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Adjustment Direction</label>
              <select id="adj-type" class="form-control" required>
                <option value="INCREASE">Increase Stock (+)</option>
                <option value="DECREASE">Decrease Stock (-)</option>
              </select>
            </div>
            <div class="form-group">
              <label>Quantity (in Base Units: g / mL / pcs / pkts)</label>
              <input type="number" id="adj-qty" class="form-control" value="1" min="1" required>
            </div>
          </div>
          <div class="form-group">
            <label>Reason / Audit Note</label>
            <input type="text" id="adj-reason" class="form-control" required placeholder="e.g. Physical verification recount">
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
  const dir = document.getElementById('adj-type').value;
  const rawQty = Math.abs(Number(document.getElementById('adj-qty').value));
  const payload = {
    item_id: Number(document.getElementById('adj-item-id').value),
    qty_base: dir === 'DECREASE' ? -rawQty : rawQty,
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
                <th>Target / Good Output</th>
                <th>Yield / Variance</th>
                <th>Work Center</th>
                <th>Status</th>
                <th>Actual Batch Cost</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${workOrders.length === 0 ? `
                <tr><td colspan="8" style="text-align:center; padding:24px; color:var(--text-muted)">No production work orders yet. Click "+ New Work Order" to start a batch.</td></tr>
              ` : workOrders.map(wo => {
                let actionBtns = '';
                if (wo.status === 'DRAFT') {
                  actionBtns = `<button class="btn btn-secondary btn-sm" onclick="confirmWorkOrder(${wo.id})">Confirm</button>`;
                } else if (wo.status === 'CONFIRMED') {
                  actionBtns = `<button class="btn btn-primary btn-sm" onclick="showIssueMaterialsModal(${wo.id})">Issue Materials</button>`;
                } else if (wo.status === 'IN_PROGRESS') {
                  actionBtns = `<button class="btn btn-success btn-sm" onclick="showCompleteWorkOrderModal(${wo.id})">Complete WO</button>`;
                } else {
                  actionBtns = `<span class="status-pill status-completed">Completed</span>`;
                }

                const batchCostRupees = (wo.total_production_cost_paise || 0) / 100;
                const unitCostRupees = wo.completed_qty > 0 ? batchCostRupees / wo.completed_qty : 0;
                const yieldPct = wo.completed_qty > 0 && wo.target_qty > 0
                  ? ((wo.completed_qty / wo.target_qty) * 100).toFixed(2)
                  : null;
                const variancePct = yieldPct !== null ? (Number(yieldPct) - 100).toFixed(2) : null;

                return `
                  <tr>
                    <td><strong>${wo.wo_number}</strong></td>
                    <td>
                      <div><strong>${wo.item_name}</strong></div>
                      <small style="color: var(--text-muted);">${wo.item_sku} | Recipe: ${wo.bom_number}</small>
                    </td>
                    <td>
                      <strong>${wo.target_qty} ${wo.item_uom}</strong>
                      ${wo.completed_qty > 0 ? `<div><small style="color: var(--success);">Good: ${wo.completed_qty} ${wo.item_uom}</small></div>` : ''}
                    </td>
                    <td>
                      ${yieldPct !== null
                        ? `<div><strong>${yieldPct}%</strong></div>
                           <small style="color: ${Number(variancePct) < 0 ? 'var(--danger)' : 'var(--success)'};">Variance: ${variancePct}%</small>
                           ${Math.abs(Number(variancePct)) > 3 ? `<div><span class="status-pill status-danger" style="margin-top:3px;">Alert: Variance &gt; 3%</span></div>` : ''}`
                        : '<span style="color: var(--text-muted)">—</span>'}
                    </td>
                    <td>${wo.work_center_name || '—'}</td>
                    <td>
                      <span class="status-pill status-${wo.status.toLowerCase()}">${wo.status}</span>
                    </td>
                    <td>
                      ${wo.total_production_cost_paise > 0
                        ? `<strong style="color: var(--primary);">${formatINR(batchCostRupees)}</strong>
                           <div><small style="color: var(--text-muted);">${formatINR(unitCostRupees)} / good pkt</small></div>`
                        : '<span style="color: var(--text-muted)">Pending completion</span>'}
                    </td>
                    <td>
                      <div style="display: flex; gap: 6px;">
                        <button class="btn btn-secondary btn-sm" onclick="inspectWorkOrder(${wo.id})">Inspect</button>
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

    const batchCostRupees = (wo.total_production_cost_paise || 0) / 100;
    const matCostRupees = (wo.total_material_cost_paise || 0) / 100;
    const labourRupees = (wo.labour_cost_paise || 0) / 100;
    const overheadRupees = (wo.overhead_cost_paise || 0) / 100;
    const unitCostRupees = wo.completed_qty > 0 ? batchCostRupees / wo.completed_qty : 0;
    const yieldPct = wo.completed_qty > 0 && wo.target_qty > 0 ? ((wo.completed_qty / wo.target_qty) * 100).toFixed(2) : null;
    const variancePct = yieldPct !== null ? (Number(yieldPct) - 100).toFixed(2) : null;

    const modal = document.getElementById('modal-container');
    modal.innerHTML = `
      <div class="modal-content" style="max-width: 720px;">
        <div class="modal-header">
          <div class="modal-title">Work Order Execution Card: ${wo.wo_number}</div>
          <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
        </div>
        <div class="modal-body">
          <div style="background: var(--bg-main); padding: 12px; border-radius: 6px; margin-bottom: 16px; font-size: 13px;">
            <div><strong>Product:</strong> ${wo.item_name} (${wo.item_sku}) &bull; <strong>Work Center:</strong> ${wo.work_center_name || 'Standard'}</div>
            <div><strong>Target Output:</strong> ${wo.target_qty} ${wo.item_uom} | <strong>Status:</strong> ${wo.status}</div>
            ${wo.status === 'COMPLETED' ? `
              <div style="margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border);">
                <div>
                  <strong>Good Output:</strong> ${wo.completed_qty} ${wo.item_uom} |
                  <strong>Production Yield:</strong> ${yieldPct}% (Variance: ${variancePct}%)
                  ${variancePct !== null && Math.abs(Number(variancePct)) > 3 ? `<span class="status-pill status-danger" style="margin-left:6px;">Yield Variance &gt; 3%</span>` : ''}
                </div>
                <div><strong>Damaged Pouches:</strong> ${wo.damaged_pouches || 0} pcs | <strong>Cartons Used:</strong> ${wo.cartons_used || 0} pcs (Pkg Yield: ${wo.packaging_yield_pct || 100}%)</div>
                <div><strong>Actual Cost Breakdown:</strong> Materials ${formatINR(matCostRupees)} + Labour ${formatINR(labourRupees)} + Gas/Power ${formatINR(overheadRupees)} = <strong>${formatINR(batchCostRupees)}</strong> (${formatINR(unitCostRupees)} / good pkt)</div>
                ${wo.variance_notes ? `<div style="margin-top: 4px; color: var(--text-muted);"><strong>Variance Notes:</strong> ${wo.variance_notes}</div>` : ''}
              </div>
            ` : ''}
          </div>

          <h4 style="font-size: 13px; font-weight: 700; margin-bottom: 8px;">BOM Expected vs Actual Material Consumption:</h4>
          <table class="data-table">
            <thead>
              <tr>
                <th>Component</th>
                <th>Expected (BOM)</th>
                <th>Actual Issued</th>
                <th>Variance (&gt;3% Alert)</th>
                <th>Current Stock</th>
                <th>Availability</th>
              </tr>
            </thead>
            <tbody>
              ${wo.materials.map(m => {
                const bpd = m.base_per_display || 1;
                const uom = m.display_uom || m.base_uom || 'pcs';
                const reqDisp = m.required_qty / bpd;
                const issDisp = m.issued_qty / bpd;
                const stkDisp = m.component_stock / bpd;
                const diffDisp = issDisp - reqDisp;
                const varPct = reqDisp > 0 && m.issued_qty > 0 ? ((diffDisp / reqDisp) * 100) : 0;
                const isMatAlert = m.issued_qty > 0 && Math.abs(varPct) > 3;
                const hasStock = m.component_stock >= (m.pending_qty || m.required_qty);
                return `
                  <tr style="${isMatAlert ? 'background: var(--danger-light);' : ''}">
                    <td><strong>${m.component_sku}</strong><br><small>${m.component_name}</small></td>
                    <td>${reqDisp} ${uom}</td>
                    <td><strong>${issDisp} ${uom}</strong></td>
                    <td>
                      ${m.issued_qty > 0
                        ? `<span style="color:${isMatAlert ? 'var(--danger)' : 'var(--text-muted)'}; font-weight:${isMatAlert ? '700' : '500'};">
                             ${diffDisp > 0 ? '+' : ''}${Number(diffDisp.toFixed(3))} ${uom} (${varPct > 0 ? '+' : ''}${varPct.toFixed(2)}%)
                           </span>
                           ${isMatAlert ? `<div><span class="status-pill status-danger" style="margin-top:2px;">Variance &gt; 3%</span></div>` : ''}`
                        : '<span style="color:var(--text-muted);">Pending issue</span>'}
                    </td>
                    <td>${stkDisp} ${uom}</td>
                    <td>
                      ${m.issued_qty > 0
                        ? '<span class="status-pill status-active">Issued</span>'
                        : hasStock
                          ? '<span class="status-pill status-active">In Stock</span>'
                          : '<span class="status-pill status-danger">Shortage</span>'}
                    </td>
                  </tr>
                `;
              }).join('')}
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
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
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
              <label>Target Quantity (Packets)</label>
              <input type="number" id="wo-qty" class="form-control" value="200" min="1" required>
            </div>
            <div class="form-group">
              <label>Assigned Work Center</label>
              <select id="wo-wc-id" class="form-control" required>
                ${wcData.workCenters.map(wc => `<option value="${wc.id}">${wc.code} - ${wc.name}</option>`).join('')}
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

async function showIssueMaterialsModal(woId) {
  try {
    const data = await API.get(`/api/production/work-orders/${woId}`);
    const { workOrder: wo } = data;

    const modal = document.getElementById('modal-container');
    modal.innerHTML = `
      <div class="modal-content" style="max-width: 680px;">
        <div class="modal-header">
          <div class="modal-title">Issue Raw &amp; Packaging Materials: ${wo.wo_number}</div>
          <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
        </div>
        <form onsubmit="handleIssueMaterials(event, ${woId})">
          <div class="modal-body">
            <p style="font-size: 12.5px; color: var(--text-muted); margin-bottom: 12px;">
              Enter actual quantities issued from stores (in display units). Packaging issued here is deducted once from inventory.
            </p>
            <table class="data-table">
              <thead>
                <tr>
                  <th>Material</th>
                  <th>BOM Standard</th>
                  <th>Available Stock</th>
                  <th>Actual Issue Qty</th>
                </tr>
              </thead>
              <tbody>
                ${wo.materials.map(m => {
                  const bpd = m.base_per_display || 1;
                  const uom = m.display_uom || m.base_uom || 'pcs';
                  const reqDisp = m.required_qty / bpd;
                  const stkDisp = m.component_stock / bpd;
                  return `
                    <tr>
                      <td><strong>${m.component_sku}</strong><br><small>${m.component_name}</small></td>
                      <td>${reqDisp} ${uom}</td>
                      <td>${stkDisp} ${uom}</td>
                      <td>
                        <div style="display: flex; align-items: center; gap: 6px;">
                          <input type="number" step="0.01" min="0" class="form-control issue-qty-input"
                            data-comp-id="${m.component_item_id}" data-bpd="${bpd}"
                            value="${reqDisp}" style="width: 110px;" required>
                          <span style="font-size: 12px; color: var(--text-muted);">${uom}</span>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary">Confirm Material Issue</button>
          </div>
        </form>
      </div>
    `;
    modal.classList.remove('hidden');
  } catch (err) {}
}

async function handleIssueMaterials(e, woId) {
  e.preventDefault();
  const inputs = Array.from(document.querySelectorAll('.issue-qty-input'));
  const materials = inputs.map(inp => ({
    component_item_id: Number(inp.getAttribute('data-comp-id')),
    issued_qty: Math.round(Number(inp.value) * Number(inp.getAttribute('data-bpd')))
  }));

  try {
    const res = await API.post(`/api/production/work-orders/${woId}/issue`, { materials });
    API.showToast(res.message, 'success');
    closeModal();
    renderProduction();
  } catch (err) {}
}

function showCompleteWorkOrderModal(woId) {
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Complete Work Order &amp; Receive Yield</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>
      <form onsubmit="handleCompleteWorkOrder(event, ${woId})">
        <div class="modal-body">
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Completed Good Packets</label>
              <input type="number" id="complete-qty" class="form-control" value="188" min="1" required>
            </div>
            <div class="form-group">
              <label>Damaged Pouches (Scrap Log Only)</label>
              <input type="number" id="complete-damaged" class="form-control" value="6" min="0">
            </div>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Cartons Used (Log Only)</label>
              <input type="number" id="complete-cartons" class="form-control" value="9" min="0">
            </div>
            <div class="form-group">
              <label>Labour Cost (₹)</label>
              <input type="number" step="0.01" id="complete-labour" class="form-control" value="1200" min="0" required>
            </div>
            <div class="form-group">
              <label>Gas / Power Overhead (₹)</label>
              <input type="number" step="0.01" id="complete-overhead" class="form-control" value="600" min="0" required>
            </div>
          </div>
          <div class="form-group">
            <label>Variance / Audit Notes</label>
            <input type="text" id="complete-notes" class="form-control" placeholder="e.g. 9 cartons x 20 = 180 cap vs 188 good pkts; 10.5L oil (+5%)">
          </div>
          <small style="color: var(--text-muted); display: block;">
            Packaging stock was already deducted at Material Issue; damaged pouches and cartons used are recorded for yield &amp; audit tracking without double-deduction.
          </small>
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
    damaged_pouches: Number(document.getElementById('complete-damaged').value) || 0,
    cartons_used: Number(document.getElementById('complete-cartons').value) || 0,
    labour_cost_paise: Math.round((Number(document.getElementById('complete-labour').value) || 0) * 100),
    overhead_cost_paise: Math.round((Number(document.getElementById('complete-overhead').value) || 0) * 100),
    variance_notes: document.getElementById('complete-notes').value.trim()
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
                <th>Items</th>
                <th>Subtotal</th>
                <th>GST (5%)</th>
                <th>Grand Total</th>
                <th>Status &amp; ATP</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${salesOrders.length === 0 ? `
                <tr><td colspan="9" style="text-align:center; padding:24px; color:var(--text-muted)">No sales orders placed yet.</td></tr>
              ` : salesOrders.map(so => {
                let actionBtn = '';
                const user = API.getUser() || {};
                const canAdmin = user.role === 'owner' || user.role === 'factory_admin';

                if (so.status === 'DRAFT' && canAdmin) {
                  actionBtn = `
                    <button class="btn btn-secondary btn-sm" onclick="showEditSalesOrderModal(${so.id})">Edit</button>
                    <button class="btn btn-primary btn-sm" onclick="approveSalesOrder(${so.id})">Approve</button>
                    <button class="btn btn-danger btn-sm" onclick="showRejectSalesOrderModal(${so.id}, '${so.so_number}')">Reject</button>
                  `;
                } else if (so.status === 'APPROVED' && canAdmin) {
                  actionBtn = `
                    <button class="btn btn-success btn-sm" onclick="generateInvoice(${so.id})">Generate Invoice</button>
                    <button class="btn btn-primary btn-sm" onclick="dispatchSalesOrder(${so.id})" ${so.shortage_flag ? 'title="Insufficient stock for dispatch"' : ''}>Dispatch</button>
                  `;
                } else if (so.status === 'INVOICED' && canAdmin) {
                  actionBtn = `
                    <button class="btn btn-primary btn-sm" onclick="dispatchSalesOrder(${so.id})">Dispatch</button>
                    <span class="status-pill status-completed">${so.invoice_number || 'Invoiced'}</span>
                  `;
                } else if (so.status === 'DISPATCHED') {
                  actionBtn = `<span class="status-pill status-completed">Dispatched</span>` +
                    (!so.invoice_number && canAdmin ? ` <button class="btn btn-success btn-sm" onclick="generateInvoice(${so.id})">Invoice</button>` : '');
                } else if (so.status === 'CANCELLED') {
                  actionBtn = `<span class="status-pill status-cancelled">Rejected</span>`;
                }

                const taxLabel = so.tax_type === 'CGST_SGST'
                  ? `CGST ${formatINR(so.cgst_rupees)} + SGST ${formatINR(so.sgst_rupees)}`
                  : `IGST ${formatINR(so.igst_rupees)}`;

                return `
                  <tr>
                    <td><strong>${so.so_number}</strong></td>
                    <td>
                      <div><strong>${so.customer_name}</strong></div>
                      <small style="color: var(--text-muted)">${so.customer_code} (State ${so.customer_state || '33'})</small>
                    </td>
                    <td>${so.order_date}</td>
                    <td>${so.item_count} item(s)</td>
                    <td>${formatINR(so.subtotal_rupees)}</td>
                    <td>
                      <div>${formatINR(so.tax_rupees)}</div>
                      <small style="color: var(--text-muted);">${taxLabel}</small>
                    </td>
                    <td><strong style="color: var(--primary);">${formatINR(so.grand_total_rupees)}</strong></td>
                    <td>
                      <span class="status-pill status-${so.status.toLowerCase()}">${so.status}</span>
                      ${so.shortage_flag && so.status !== 'CANCELLED' ? `<div><span class="status-pill status-danger" style="margin-top:4px;">Shortage: ${so.shortage_qty} pkts</span></div>` : ''}
                      ${so.status === 'CANCELLED' && so.rejection_reason ? `<div style="font-size:11.5px; color:var(--danger); margin-top:4px;">Reason: ${String(so.rejection_reason).replace(/</g, '&lt;')}${so.rejected_by_name ? ` (by ${String(so.rejected_by_name).replace(/</g, '&lt;')})` : ''}</div>` : ''}
                    </td>
                    <td>
                      <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                        ${actionBtn || '<span style="color:var(--text-muted); font-size:12px;">—</span>'}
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
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>
      <form onsubmit="handleCreateSalesOrder(event)">
        <div class="modal-body">
          <div class="form-group">
            <label>Customer (Permitted Accounts)</label>
            <select id="so-cust-id" class="form-control" required onchange="calcSoTotal()">
              ${custData.customers.map(c => `<option value="${c.id}" data-state="${c.state_code || '33'}">${c.code} - ${c.name} (State ${c.state_code || '33'})</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label>Finished Product to Order</label>
            <select id="so-item-id" class="form-control" required onchange="updateSoPriceDefault(this)">
              ${finishedGoods.map(fg => `
                <option value="${fg.id}" data-price="${fg.display_selling_rupees}" data-stock="${fg.current_stock}" data-uom="${fg.display_uom}" data-gst="${fg.gst_rate_bp || 500}">
                  ${fg.sku} - ${fg.name} (Available: ${fg.display_stock} ${fg.display_uom} | Price: ${formatINR(fg.display_selling_rupees)})
                </option>
              `).join('')}
            </select>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Order Quantity (Packets)</label>
              <input type="number" id="so-qty" class="form-control" value="150" min="1" required oninput="calcSoTotal()">
            </div>
            <div class="form-group">
              <label>Agreed Unit Price (₹)</label>
              <input type="number" step="0.01" id="so-price" class="form-control" value="50.00" required oninput="calcSoTotal()">
            </div>
          </div>
          <div id="so-stock-warning" class="hidden" style="background: var(--danger-light); color: var(--danger-text); padding: 10px 12px; border-radius: 6px; font-size: 12.5px; margin-bottom: 12px;"></div>
          <div style="background: var(--bg-main); padding: 12px; border-radius: 6px; font-size: 13px;">
            <div style="display: flex; justify-content: space-between;">
              <span>Taxable Subtotal:</span>
              <strong id="so-calc-subtotal">₹0</strong>
            </div>
            <div style="display: flex; justify-content: space-between; margin-top: 4px;">
              <span id="so-calc-tax-label">GST (5% Estimate):</span>
              <strong id="so-calc-tax">₹0</strong>
            </div>
            <div style="display: flex; justify-content: space-between; margin-top: 4px; font-size: 15px; color: var(--primary);">
              <span>Estimated Grand Total (Backend Authoritative):</span>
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
  const itemSel = document.getElementById('so-item-id');
  const itemOpt = itemSel ? itemSel.options[itemSel.selectedIndex] : null;
  const custSel = document.getElementById('so-cust-id');
  const custOpt = custSel ? custSel.options[custSel.selectedIndex] : null;

  const gstBp = itemOpt ? Number(itemOpt.getAttribute('data-gst') || 500) : 500;
  const availStock = itemOpt ? Number(itemOpt.getAttribute('data-stock') || 0) : 0;
  const custState = custOpt ? (custOpt.getAttribute('data-state') || '33') : '33';

  const subtotal = qty * price;
  const tax = subtotal * (gstBp / 10000);
  const grand = subtotal + tax;

  const taxLabelEl = document.getElementById('so-calc-tax-label');
  if (taxLabelEl) {
    taxLabelEl.innerText = custState === '33'
      ? `GST (${gstBp / 100}% — CGST ${gstBp / 200}% + SGST ${gstBp / 200}%):`
      : `GST (${gstBp / 100}% — IGST Interstate):`;
  }

  const warnEl = document.getElementById('so-stock-warning');
  if (warnEl) {
    if (qty > availStock) {
      warnEl.classList.remove('hidden');
      warnEl.innerText = `ATP Stock Warning: Ordering ${qty} pkts when only ${availStock} pkts are available (Shortage: ${qty - availStock} pkts). Order can be saved as DRAFT with shortage flag, but dispatch will be blocked until stock is replenished.`;
    } else {
      warnEl.classList.add('hidden');
    }
  }

  document.getElementById('so-calc-subtotal').innerText = formatINR(subtotal);
  document.getElementById('so-calc-tax').innerText = formatINR(tax);
  document.getElementById('so-calc-grand').innerText = formatINR(grand);
}

async function handleCreateSalesOrder(e) {
  e.preventDefault();
  const unitPriceRupees = Number(document.getElementById('so-price').value) || 0;
  const payload = {
    customer_id: Number(document.getElementById('so-cust-id').value),
    items: [
      {
        item_id: Number(document.getElementById('so-item-id').value),
        quantity: Number(document.getElementById('so-qty').value),
        unit_price_paise: Math.round(unitPriceRupees * 100)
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

async function approveSalesOrder(soId) {
  try {
    const res = await API.post(`/api/sales/orders/${soId}/approve`);
    API.showToast(res.message, 'success');
    renderSales();
  } catch (err) {}
}

function showRejectSalesOrderModal(soId, soNumber) {
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 500px;">
      <div class="modal-header">
        <div class="modal-title">Reject Sales Order: ${soNumber}</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>
      <form onsubmit="handleRejectSalesOrder(event, ${soId})">
        <div class="modal-body">
          <p style="font-size:13px; color:var(--text-muted); margin-bottom:12px;">
            Rejecting <strong>${soNumber}</strong> will mark it as <strong>CANCELLED</strong>. The order record and audit history will be preserved.
          </p>
          <div class="form-group">
            <label>Rejection Reason (Required)</label>
            <textarea id="so-reject-reason" class="form-control" rows="3" required placeholder="e.g. Customer requested cancellation / Credit limit exceeded"></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-danger">Confirm Rejection</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handleRejectSalesOrder(e, soId) {
  e.preventDefault();
  const reason = document.getElementById('so-reject-reason').value.trim();
  if (!reason) {
    API.showToast('Rejection reason is required.', 'error');
    return;
  }
  try {
    const res = await API.post(`/api/sales/orders/${soId}/reject`, { reason });
    API.showToast(res.message, 'success');
    closeModal();
    renderSales();
  } catch (err) {}
}

async function showEditSalesOrderModal(soId) {
  try {
    const data = await API.get(`/api/sales/orders/${soId}`);
    const { salesOrder: so } = data;
    if (!so || so.status !== 'DRAFT') {
      API.showToast('Only DRAFT orders can be edited before approval.', 'error');
      return;
    }

    const line = (so.items && so.items[0]) || {};
    const unitRupees = ((line.unit_price_paise || 0) / 100).toFixed(2);
    const gstBp = line.gst_rate_bp || 500;
    const custState = so.customer_state || '33';

    const modal = document.getElementById('modal-container');
    modal.innerHTML = `
      <div class="modal-content" style="max-width: 580px;">
        <div class="modal-header">
          <div class="modal-title">Edit Draft Sales Order: ${so.so_number}</div>
          <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
        </div>
        <form onsubmit="handleEditSalesOrder(event, ${so.id}, ${line.item_id}, ${gstBp}, '${custState}')">
          <div class="modal-body">
            <div style="background: var(--bg-main); padding: 10px 12px; border-radius: 6px; margin-bottom: 14px; font-size: 13px;">
              <div><strong>Customer:</strong> ${so.customer_name} (${so.customer_code}) &bull; State ${custState}</div>
              <div><strong>Product:</strong> ${line.item_sku || ''} - ${line.item_name || ''} (Available Stock: ${line.current_inventory || 0} ${line.display_uom || 'pkts'})</div>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
              <div class="form-group">
                <label>Order Quantity (${line.display_uom || 'pkts'})</label>
                <input type="number" id="edit-so-qty" class="form-control" value="${line.quantity || 1}" min="1" required oninput="calcEditSoTotal(${gstBp}, '${custState}')">
              </div>
              <div class="form-group">
                <label>Unit Price (₹)</label>
                <input type="number" step="0.01" min="0" id="edit-so-price" class="form-control" value="${unitRupees}" required oninput="calcEditSoTotal(${gstBp}, '${custState}')">
              </div>
            </div>
            <div class="form-group">
              <label>Order Notes</label>
              <input type="text" id="edit-so-notes" class="form-control" value="${so.notes || ''}" placeholder="Reason for admin adjustment">
            </div>
            <div style="background: var(--bg-main); padding: 12px; border-radius: 6px; font-size: 13px;">
              <div style="display: flex; justify-content: space-between;">
                <span>Taxable Subtotal:</span>
                <strong id="edit-so-subtotal">₹0</strong>
              </div>
              <div style="display: flex; justify-content: space-between; margin-top: 4px;">
                <span id="edit-so-tax-label">GST (${gstBp / 100}%):</span>
                <strong id="edit-so-tax">₹0</strong>
              </div>
              <div style="display: flex; justify-content: space-between; margin-top: 4px; font-size: 15px; color: var(--primary);">
                <span>Estimated Grand Total (Backend Authoritative):</span>
                <strong id="edit-so-grand">₹0</strong>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Order Changes</button>
          </div>
        </form>
      </div>
    `;
    modal.classList.remove('hidden');
    calcEditSoTotal(gstBp, custState);
  } catch (err) {}
}

function calcEditSoTotal(gstBp, custState) {
  const qty = Number(document.getElementById('edit-so-qty').value) || 0;
  const price = Number(document.getElementById('edit-so-price').value) || 0;
  const subtotal = qty * price;
  const tax = subtotal * ((gstBp || 500) / 10000);
  const grand = subtotal + tax;

  const lbl = document.getElementById('edit-so-tax-label');
  if (lbl) {
    lbl.innerText = custState === '33'
      ? `GST (${gstBp / 100}% — CGST ${gstBp / 200}% + SGST ${gstBp / 200}%):`
      : `GST (${gstBp / 100}% — IGST Interstate):`;
  }
  document.getElementById('edit-so-subtotal').innerText = formatINR(subtotal);
  document.getElementById('edit-so-tax').innerText = formatINR(tax);
  document.getElementById('edit-so-grand').innerText = formatINR(grand);
}

async function handleEditSalesOrder(e, soId, itemId) {
  e.preventDefault();
  const unitPriceRupees = Number(document.getElementById('edit-so-price').value) || 0;
  const payload = {
    items: [
      {
        item_id: Number(itemId),
        quantity: Number(document.getElementById('edit-so-qty').value),
        unit_price_paise: Math.round(unitPriceRupees * 100)
      }
    ],
    notes: document.getElementById('edit-so-notes').value.trim()
  };

  try {
    const res = await API.put(`/api/sales/orders/${soId}`, payload);
    API.showToast(res.message, 'success');
    closeModal();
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
                <th>Issue / Due Date</th>
                <th>Subtotal</th>
                <th>GST (5%)</th>
                <th>Grand Total</th>
                <th>Paid / Outstanding</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${invoices.length === 0 ? `
                <tr>
                  <td colspan="10" style="text-align:center; padding:32px; color:var(--text-muted);">
                    No invoices generated yet. Approve a Sales Order in <strong>Sales Orders &amp; Dispatch</strong> and click <strong>Generate Invoice</strong>.
                  </td>
                </tr>
              ` : invoices.map(inv => {
                const user = API.getUser() || {};
                const canAdmin = user.role === 'owner' || user.role === 'factory_admin';
                const canPay = (inv.status === 'UNPAID' || inv.status === 'PARTIAL') && canAdmin;
                const remainingCreditableRupees = Number((((inv.grand_total_paise || 0) - (inv.credited_paise || 0)) / 100).toFixed(2));
                const canCreditNote = inv.status !== 'CANCELLED' && remainingCreditableRupees > 0 && canAdmin;
                const cnRefs = (inv.credit_notes || []).map(cn => cn.cn_number).join(', ');
                return `
                  <tr>
                    <td>
                      <strong>${inv.invoice_number}</strong>
                      ${cnRefs ? `<div><small style="color:var(--danger);">CN: ${cnRefs}</small></div>` : ''}
                    </td>
                    <td>${inv.so_number}</td>
                    <td>
                      <div><strong>${inv.customer_name}</strong></div>
                      <small style="color: var(--text-muted)">GSTIN: ${inv.customer_gstin || '—'}</small>
                    </td>
                    <td>
                      <div>${inv.issue_date}</div>
                      <small style="color: var(--text-muted)">Due: ${inv.due_date}</small>
                    </td>
                    <td>${formatINR(inv.subtotal_rupees)}</td>
                    <td>${formatINR(inv.tax_rupees)}</td>
                    <td>
                      <strong style="color: var(--primary);">${formatINR(inv.grand_total_rupees)}</strong>
                      ${(inv.credited_paise || 0) > 0 ? `<div><small style="color:var(--danger);">Credited: -${formatINR(inv.credited_rupees)}</small></div>` : ''}
                    </td>
                    <td>
                      <div>Paid: ${formatINR(inv.total_paid_rupees)}</div>
                      <small style="color: ${(inv.outstanding_paise || 0) > 0 ? 'var(--danger)' : 'var(--success)'};">Due: ${formatINR(inv.outstanding_rupees)}</small>
                      ${(inv.customer_credit_paise || 0) > 0 ? `<div><small style="color:var(--info);">Refund/Credit: ${formatINR(inv.customer_credit_rupees)}</small></div>` : ''}
                    </td>
                    <td>
                      <span class="status-pill status-${inv.status.toLowerCase()}">${inv.status}</span>
                    </td>
                    <td>
                      <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                        <button class="btn btn-secondary btn-sm" onclick="viewInvoiceModal(${inv.id})">Preview</button>
                        ${canPay
                          ? `<button class="btn btn-success btn-sm" onclick="showPayInvoiceModal(${inv.id}, ${inv.outstanding_rupees})">Pay</button>`
                          : ''}
                        ${canCreditNote
                          ? `<button class="btn btn-danger btn-sm" onclick="showCancelInvoiceModal(${inv.id}, '${inv.invoice_number}', ${remainingCreditableRupees}, ${inv.total_paid_rupees || 0})">Credit Note</button>`
                          : ''}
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
    container.innerHTML = `<div class="toast toast-error">Failed to load invoices: ${err.message}</div>`;
  }
}

async function viewInvoiceModal(invId) {
  try {
    const data = await API.get(`/api/sales/invoices/${invId}`);
    const { invoice: inv } = data;
    const isIntraState = inv.tax_type === 'CGST_SGST';

    const modal = document.getElementById('modal-container');
    modal.innerHTML = `
      <div class="modal-content" style="max-width: 780px;">
        <div class="modal-header">
          <div class="modal-title">GST Tax Invoice: ${inv.invoice_number}</div>
          <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
        </div>
        <div class="modal-body" style="font-size: 13px;">
          <div class="invoice-print-sheet" style="border: 1px solid var(--border); border-radius: 8px; padding: 20px; background: #ffffff;">
            <!-- Header Banner -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid var(--border); padding-bottom: 14px; margin-bottom: 16px;">
              <div>
                <h2 style="font-size: 20px; color: var(--primary); margin-bottom: 2px;">FactoryFlow Foods Pvt Ltd</h2>
                <div style="color: var(--text-muted); font-size: 12px;">NIT Tiruchirappalli Food Processing Unit, Tamil Nadu (State Code: 33)</div>
                <div style="font-size: 12px; margin-top: 2px;">Seller GSTIN: <strong>${inv.seller_gstin || '33AAACF1000P1Z1'}</strong></div>
              </div>
              <div style="text-align: right;">
                <div style="font-size: 18px; font-weight: 800; letter-spacing: 0.5px;">TAX INVOICE</div>
                <div style="font-size: 14px;"><strong>${inv.invoice_number}</strong></div>
                <div style="font-size: 12px; color: var(--text-muted);">Order Ref: ${inv.so_number}</div>
                <div style="font-size: 12px; color: var(--text-muted);">Issue Date: ${inv.issue_date} | Due: ${inv.due_date}</div>
              </div>
            </div>

            <!-- Supply & Buyer Details -->
            <div style="display: grid; grid-template-columns: 1.5fr 1fr; gap: 12px; background: var(--bg-main); padding: 12px 14px; border-radius: 6px; margin-bottom: 16px;">
              <div>
                <div style="font-weight: 700; color: var(--text-muted); font-size: 11px; text-transform: uppercase;">Billed To (Buyer):</div>
                <div style="font-size: 14px; font-weight: 700; margin-top: 2px;">${inv.customer_name}</div>
                <div style="font-size: 12px;">${inv.customer_address || ''}</div>
                <div style="font-size: 12px; margin-top: 2px;">Buyer GSTIN: <strong>${inv.customer_gstin || inv.buyer_gstin || 'N/A'}</strong></div>
              </div>
              <div style="text-align: right;">
                <div style="font-weight: 700; color: var(--text-muted); font-size: 11px; text-transform: uppercase;">Supply Classification:</div>
                <div style="margin-top: 4px;">
                  <span class="status-pill ${isIntraState ? 'status-active' : 'status-in_progress'}">
                    ${isIntraState ? 'Intra-State (CGST + SGST)' : 'Inter-State (IGST)'}
                  </span>
                </div>
                <div style="font-size: 12px; margin-top: 4px;">Place of Supply: <strong>${inv.place_of_supply || (isIntraState ? 'State 33 (TN)' : 'State ' + (inv.customer_state || ''))}</strong></div>
                <div style="font-size: 12px;">Status: <strong>${inv.status}</strong></div>
              </div>
            </div>

            <!-- Line Items -->
            <table class="data-table" style="margin-bottom: 16px;">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>HSN</th>
                  <th>Qty</th>
                  <th>Rate</th>
                  <th>Taxable Value</th>
                  ${isIntraState ? '<th>CGST (2.5%)</th><th>SGST (2.5%)</th>' : '<th>IGST (5.0%)</th>'}
                  <th>Line Total</th>
                </tr>
              </thead>
              <tbody>
                ${(inv.line_items || []).map(item => `
                  <tr>
                    <td><strong>${item.description}</strong></td>
                    <td><code>${item.hsn_code || '—'}</code></td>
                    <td>${item.quantity}</td>
                    <td>${formatINR((item.unit_price_paise || 0) / 100)}</td>
                    <td>${formatINR((item.taxable_value_paise || 0) / 100)}</td>
                    ${isIntraState
                      ? `<td>${formatINR((item.cgst_paise || 0) / 100)}</td><td>${formatINR((item.sgst_paise || 0) / 100)}</td>`
                      : `<td>${formatINR((item.igst_paise || 0) / 100)}</td>`}
                    <td><strong>${formatINR((item.total_paise || 0) / 100)}</strong></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>

            <!-- Totals & Payments Breakdown -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap;">
              <div style="flex: 1; min-width: 220px;">
                <strong style="font-size: 11.5px; text-transform: uppercase; color: var(--text-muted);">Payments Recorded (${(inv.payments || []).length})</strong>
                ${(inv.payments || []).length === 0 ? '<div style="font-size:12px; color:var(--text-muted); margin-top:4px;">No payments recorded yet.</div>' : `
                  <ul style="list-style: none; margin-top: 6px; font-size: 12px;">
                    ${inv.payments.map(p => `<li style="margin-bottom: 4px;">${p.payment_date}: <strong>${formatINR(p.amount_paise / 100)}</strong> (${p.payment_method}${p.reference_no ? ' - ' + p.reference_no : ''})</li>`).join('')}
                  </ul>
                `}
                <div style="margin-top: 12px; font-size: 11px; color: var(--text-muted);">
                  Exercise 5% GST Rate Applied &bull; Computer-generated Tax Invoice
                </div>
              </div>
              <div style="width: 280px; border: 1px solid var(--border); border-radius: 6px; padding: 10px 14px;">
                <div style="display: flex; justify-content: space-between; padding: 3px 0;">
                  <span>Taxable Subtotal:</span>
                  <strong>${formatINR(inv.subtotal_rupees)}</strong>
                </div>
                ${isIntraState ? `
                  <div style="display: flex; justify-content: space-between; padding: 3px 0;">
                    <span>CGST (2.5%):</span>
                    <strong>${formatINR(inv.cgst_rupees)}</strong>
                  </div>
                  <div style="display: flex; justify-content: space-between; padding: 3px 0;">
                    <span>SGST (2.5%):</span>
                    <strong>${formatINR(inv.sgst_rupees)}</strong>
                  </div>
                ` : `
                  <div style="display: flex; justify-content: space-between; padding: 3px 0;">
                    <span>IGST (5.0%):</span>
                    <strong>${formatINR(inv.igst_rupees)}</strong>
                  </div>
                `}
                <div style="display: flex; justify-content: space-between; padding: 8px 0; margin-top: 4px; border-top: 2px solid var(--border); font-size: 15px; color: var(--primary);">
                  <span>Grand Total:</span>
                  <strong>${formatINR(inv.grand_total_rupees)}</strong>
                </div>
                <div style="display: flex; justify-content: space-between; padding: 3px 0; font-size: 12.5px;">
                  <span>Total Paid:</span>
                  <strong style="color: var(--success);">${formatINR(inv.total_paid_rupees)}</strong>
                </div>
                ${(inv.credited_paise || 0) > 0 ? `
                  <div style="display: flex; justify-content: space-between; padding: 3px 0; font-size: 12.5px;">
                    <span>Credit Notes Issued:</span>
                    <strong style="color: var(--danger);">-${formatINR(inv.credited_rupees)}</strong>
                  </div>
                ` : ''}
                <div style="display: flex; justify-content: space-between; padding: 3px 0; font-size: 12.5px;">
                  <span>Balance Due:</span>
                  <strong style="color: ${(inv.outstanding_paise || 0) > 0 ? 'var(--danger)' : 'var(--success)'};">${formatINR(inv.outstanding_rupees)}</strong>
                </div>
                ${(inv.customer_credit_paise || 0) > 0 ? `
                  <div style="display: flex; justify-content: space-between; padding: 3px 0; font-size: 12.5px;">
                    <span>Customer Credit / Refund:</span>
                    <strong style="color: var(--info);">${formatINR(inv.customer_credit_rupees)}</strong>
                  </div>
                ` : ''}
              </div>
            </div>
            ${(inv.credit_notes || []).length > 0 ? `
              <div style="margin-top: 16px; border: 1px solid var(--danger); border-radius: 6px; padding: 12px 14px; background: var(--danger-light);">
                <div style="font-weight: 700; color: var(--danger-text); font-size: 12px; text-transform: uppercase; margin-bottom: 8px;">
                  Credit Notes Issued Against ${inv.invoice_number} (Status: ${inv.status})
                </div>
                ${inv.credit_notes.map(cn => `
                  <div style="border-top: 1px solid rgba(0,0,0,0.08); padding-top: 8px; margin-top: 8px; font-size: 12px;">
                    <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
                      <div><strong>${cn.cn_number}</strong> &bull; Date: ${cn.issue_date} &bull; Issued By: ${cn.created_by_name || 'Admin'}</div>
                      <div><strong>Total Credit: ${formatINR((cn.total_paise || 0) / 100)}</strong></div>
                    </div>
                    <div style="margin-top:4px;">Reason: ${String(cn.reason || '').replace(/</g, '&lt;')}</div>
                    <div style="margin-top:4px; color:var(--text-muted);">
                      Taxable: ${formatINR((cn.subtotal_paise || 0) / 100)} |
                      ${cn.tax_type === 'CGST_SGST'
                        ? `CGST: ${formatINR((cn.cgst_paise || 0) / 100)} | SGST: ${formatINR((cn.sgst_paise || 0) / 100)}`
                        : `IGST: ${formatINR((cn.igst_paise || 0) / 100)}`}
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="closeModal()">Close</button>
          ${(() => {
            const u = API.getUser() || {};
            const canAdm = u.role === 'owner' || u.role === 'factory_admin';
            const rem = Number((((inv.grand_total_paise || 0) - (inv.credited_paise || 0)) / 100).toFixed(2));
            return (canAdm && inv.status !== 'CANCELLED' && rem > 0)
              ? `<button class="btn btn-danger" onclick="showCancelInvoiceModal(${inv.id}, '${inv.invoice_number}', ${rem}, ${inv.total_paid_rupees || 0})">Issue Credit Note</button>`
              : '';
          })()}
          <button class="btn btn-primary" onclick="window.print()">Print / Save as PDF (A4)</button>
        </div>
      </div>
    `;
    modal.classList.remove('hidden');
  } catch (err) {}
}

function showCancelInvoiceModal(invId, invNumber, remainingRupees, paidRupees = 0) {
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 540px;">
      <div class="modal-header">
        <div class="modal-title">Issue Credit Note / Cancel ${invNumber}</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>
      <form onsubmit="handleCancelInvoice(event, ${invId})">
        <div class="modal-body">
          <div style="background: var(--bg-main); padding: 10px 12px; border-radius: 6px; font-size: 12.5px; margin-bottom: 12px;">
            <div><strong>Accounting &amp; Stock Safeguards:</strong></div>
            <div>&bull; Original invoice <strong>${invNumber}</strong> and payment history (Paid: ${formatINR(paidRupees)}) are preserved.</div>
            <div>&bull; Finished goods stock is <strong>not</strong> automatically restocked.</div>
            <div>&bull; If credit exceeds net unpaid balance, customer credit/refund balance is recorded.</div>
          </div>
          <div class="form-group">
            <label>Credit Note Amount (₹) — Max ${formatINR(remainingRupees)}</label>
            <input type="number" step="0.01" min="0.01" max="${remainingRupees}" id="cn-amount" class="form-control" value="${remainingRupees}" required>
          </div>
          <div class="form-group">
            <label>Cancellation / Credit Note Reason (Required)</label>
            <textarea id="cn-reason" class="form-control" rows="3" required placeholder="e.g. Order cancelled / Billing correction / Rate adjustment"></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-danger">Confirm &amp; Issue Credit Note</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handleCancelInvoice(e, invId) {
  e.preventDefault();
  const amountRupees = Number(document.getElementById('cn-amount').value);
  const reason = document.getElementById('cn-reason').value.trim();
  if (!reason) {
    API.showToast('Cancellation reason is required.', 'error');
    return;
  }
  const payload = {
    reason,
    amount_paise: Math.round(amountRupees * 100)
  };
  try {
    const res = await API.post(`/api/sales/invoices/${invId}/cancel`, payload);
    API.showToast(res.message, 'success');
    closeModal();
    renderInvoices();
  } catch (err) {}
}

function showPayInvoiceModal(invId, outstandingRupees = 0) {
  const modal = document.getElementById('modal-container');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Record Payment Received</div>
        <button class="btn btn-secondary btn-sm" onclick="closeModal()" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>
      <form onsubmit="handlePayInvoice(event, ${invId})">
        <div class="modal-body">
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div class="form-group">
              <label>Amount Received (₹)</label>
              <input type="number" step="0.01" min="0.01" id="pay-amount" class="form-control" value="${outstandingRupees || ''}" required placeholder="e.g. 4000">
            </div>
            <div class="form-group">
              <label>Payment Method</label>
              <select id="pay-method" class="form-control">
                <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                <option value="UPI">UPI</option>
                <option value="CHEQUE">CHEQUE</option>
                <option value="CASH">CASH</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label>Payment Reference / UTR</label>
            <input type="text" id="pay-ref" class="form-control" required placeholder="e.g. NEFT-2026-001">
          </div>
          <div class="form-group">
            <label>Notes</label>
            <input type="text" id="pay-notes" class="form-control" placeholder="Partial or full settlement">
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-success">Record Payment</button>
        </div>
      </form>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function handlePayInvoice(e, invId) {
  e.preventDefault();
  const amountRupees = Number(document.getElementById('pay-amount').value) || 0;
  const payload = {
    amount_paise: Math.round(amountRupees * 100),
    payment_method: document.getElementById('pay-method').value,
    reference_no: document.getElementById('pay-ref').value.trim(),
    notes: document.getElementById('pay-notes').value.trim()
  };

  try {
    const res = await API.post(`/api/sales/invoices/${invId}/payment`, payload);
    API.showToast(res.message, 'success');
    closeModal();
    renderInvoices();
  } catch (err) {}
}

// -------------------------------------------------------------
// 10. Reports, Audit & CSV Export Controller
// -------------------------------------------------------------
let currentReportTab = 'profitability';
let reportDateFrom = '';
let reportDateTo = '';
let reportStockItemId = '';
let lastReportExport = { filename: 'factoryflow-report.csv', headers: [], rows: [] };

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\n\r]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function buildCsvContent(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

function downloadCsv(filename, headers, rows) {
  if (!rows || rows.length === 0) {
    API.showToast('No rows available to export for the current filters.', 'info');
    return;
  }
  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  API.showToast(`Exported ${rows.length} row(s) to ${filename}`, 'success');
}

function exportCurrentReportCsv() {
  downloadCsv(lastReportExport.filename, lastReportExport.headers, lastReportExport.rows);
}

function matchesDateRange(dateStr, fromDate, toDate) {
  if (!fromDate && !toDate) return true;
  if (!dateStr) return false;
  const d = String(dateStr).slice(0, 10);
  if (fromDate && d < fromDate) return false;
  if (toDate && d > toDate) return false;
  return true;
}

function getReportDateSuffix() {
  if (reportDateFrom && reportDateTo) return `${reportDateFrom}-to-${reportDateTo}`;
  if (reportDateFrom) return `from-${reportDateFrom}`;
  if (reportDateTo) return `to-${reportDateTo}`;
  return 'all';
}

function switchReportTab(tab) {
  currentReportTab = tab;
  renderReports(tab);
}

function applyReportFilters() {
  const fromEl = document.getElementById('rep-date-from');
  const toEl = document.getElementById('rep-date-to');
  const itemEl = document.getElementById('rep-item-filter');
  reportDateFrom = fromEl ? fromEl.value : '';
  reportDateTo = toEl ? toEl.value : '';
  reportStockItemId = itemEl ? itemEl.value : '';
  renderReports(currentReportTab);
}

function resetReportFilters() {
  reportDateFrom = '';
  reportDateTo = '';
  reportStockItemId = '';
  renderReports(currentReportTab);
}

async function renderReports(tab = currentReportTab) {
  currentReportTab = tab;
  const container = document.getElementById('content-container');
  container.innerHTML = '<div style="padding: 20px; color: var(--text-muted)">Loading report data...</div>';

  const tabs = [
    { id: 'profitability', label: 'Profitability' },
    { id: 'gst-summary', label: 'GST Summary' },
    { id: 'sales-register', label: 'Sales Register' },
    { id: 'customer-outstanding', label: 'Customer Outstanding' },
    { id: 'purchase-register', label: 'Purchase Register' },
    { id: 'inventory-valuation', label: 'Inventory Valuation' },
    { id: 'stock-ledger', label: 'Stock Ledger' },
    { id: 'production', label: 'Production Report' }
  ];

  const supportsDateFilter = ['gst-summary', 'sales-register', 'purchase-register', 'stock-ledger', 'production'].includes(tab);
  const dateSuffix = getReportDateSuffix();

  try {
    let bodyHtml = '';

    if (tab === 'profitability') {
      const marginData = await API.get('/api/reports/profitability');
      const overall = marginData.overall || {};
      const products = marginData.products || [];

      lastReportExport = {
        filename: `factoryflow-profitability-${dateSuffix}.csv`,
        headers: ['SKU', 'Product Name', 'Unit Cost (INR)', 'Selling Price (INR)', 'Unit Margin (INR)', 'Margin %', 'Units Sold', 'Total Revenue (INR)', 'Total COGS (INR)', 'Total Gross Profit (INR)'],
        rows: products.map(p => {
          const uc = (p.unit_cost_cp || 0) / 10000;
          const sp = (p.selling_price_paise || 0) / 100;
          const gp = (p.gross_profit_paise || 0) / 100;
          return [p.sku, p.name, uc.toFixed(4), sp.toFixed(2), (sp - uc).toFixed(2), Number(p.margin_pct || 0).toFixed(1), p.units_sold || 0, Number(p.revenue_rupees || 0).toFixed(2), Number(p.cogs_rupees || 0).toFixed(2), gp.toFixed(2)];
        })
      };

      bodyHtml = `
        <div class="kpi-grid">
          <div class="kpi-card" style="border-left: 4px solid var(--primary);">
            <div class="kpi-title">Gross Revenue Realized</div>
            <div class="kpi-value">${formatINR(overall.revenue_rupees)}</div>
            <div class="kpi-subtitle">Eligible invoiced &amp; dispatched orders</div>
          </div>
          <div class="kpi-card" style="border-left: 4px solid var(--danger);">
            <div class="kpi-title">Cost of Goods Sold (COGS)</div>
            <div class="kpi-value">${formatINR(overall.cogs_rupees)}</div>
            <div class="kpi-subtitle">Inventory cost of units sold</div>
          </div>
          <div class="kpi-card" style="border-left: 4px solid var(--success);">
            <div class="kpi-title">Gross Profit Margin</div>
            <div class="kpi-value">${formatINR(overall.gross_profit_rupees)}</div>
            <div class="kpi-subtitle">Average Margin: <strong>${Number(overall.margin_pct || 0).toFixed(1)}%</strong></div>
          </div>
        </div>
        <div class="card">
          <div class="card-header">
            <div class="card-title">Product Profitability Breakdown (Inventory Cost vs Selling Price)</div>
          </div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Finished Product</th>
                  <th>Unit Inventory Cost</th>
                  <th>Selling Price</th>
                  <th>Unit Margin</th>
                  <th>Margin %</th>
                  <th>Units Sold</th>
                  <th>Total Revenue</th>
                  <th>Total Gross Profit</th>
                </tr>
              </thead>
              <tbody>
                ${products.length === 0 ? `
                  <tr><td colspan="8" style="text-align:center; padding:24px; color:var(--text-muted)">No finished products found.</td></tr>
                ` : products.map(p => {
                  const unitCostRupees = (p.unit_cost_cp || 0) / 10000;
                  const sellingRupees = (p.selling_price_paise || 0) / 100;
                  const unitMarginRupees = sellingRupees - unitCostRupees;
                  const grossProfitRupees = (p.gross_profit_paise || 0) / 100;
                  return `
                    <tr>
                      <td><strong>${p.name}</strong> (${p.sku})</td>
                      <td>${formatINR(unitCostRupees, 4)}</td>
                      <td>${formatINR(sellingRupees)}</td>
                      <td><strong style="color: var(--success);">${formatINR(unitMarginRupees)}</strong></td>
                      <td><span class="status-pill status-active">${Number(p.margin_pct || 0).toFixed(1)}%</span></td>
                      <td>${p.units_sold || 0}</td>
                      <td>${formatINR(p.revenue_rupees)}</td>
                      <td><strong style="color: var(--primary);">${formatINR(grossProfitRupees)}</strong></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'gst-summary') {
      const gstData = await API.get('/api/reports/gst-summary');
      const allInvoices = gstData.invoices || [];
      const invoices = allInvoices.filter(inv => matchesDateRange(inv.issue_date, reportDateFrom, reportDateTo));

      let sumTaxable = 0, sumCgst = 0, sumSgst = 0, sumIgst = 0;
      for (const inv of invoices) {
        sumTaxable += inv.subtotal_paise || 0;
        sumCgst += inv.cgst_paise || 0;
        sumSgst += inv.sgst_paise || 0;
        sumIgst += inv.igst_paise || 0;
      }
      const sumTax = sumCgst + sumSgst + sumIgst;

      lastReportExport = {
        filename: `factoryflow-gst-summary-${dateSuffix}.csv`,
        headers: ['Invoice Number', 'Issue Date', 'Customer', 'Buyer GSTIN', 'Place of Supply', 'Tax Type', 'Taxable Value (INR)', 'CGST (INR)', 'SGST (INR)', 'IGST (INR)', 'Total Tax (INR)', 'Grand Total (INR)'],
        rows: invoices.map(inv => [
          inv.invoice_number, inv.issue_date, inv.customer_name, inv.buyer_gstin || '',
          inv.place_of_supply || '', inv.tax_type,
          ((inv.subtotal_paise || 0) / 100).toFixed(2),
          ((inv.cgst_paise || 0) / 100).toFixed(2),
          ((inv.sgst_paise || 0) / 100).toFixed(2),
          ((inv.igst_paise || 0) / 100).toFixed(2),
          ((inv.tax_amount_paise || 0) / 100).toFixed(2),
          ((inv.grand_total_paise || 0) / 100).toFixed(2)
        ])
      };

      bodyHtml = `
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-title">Taxable Value</div><div class="kpi-value">${formatINR(sumTaxable / 100)}</div></div>
          <div class="kpi-card"><div class="kpi-title">CGST + SGST (Intrastate)</div><div class="kpi-value">${formatINR((sumCgst + sumSgst) / 100)}</div><div class="kpi-subtitle">CGST: ${formatINR(sumCgst / 100)} | SGST: ${formatINR(sumSgst / 100)}</div></div>
          <div class="kpi-card"><div class="kpi-title">IGST (Interstate)</div><div class="kpi-value">${formatINR(sumIgst / 100)}</div></div>
          <div class="kpi-card" style="border-left:4px solid var(--primary);"><div class="kpi-title">Total GST Liability</div><div class="kpi-value">${formatINR(sumTax / 100)}</div></div>
        </div>
        <div class="card">
          <div class="card-header"><div class="card-title">Outward Supplies GST Register (GSTR-1 / GSTR-3B)</div></div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Invoice #</th><th>Issue Date</th><th>Customer</th><th>Buyer GSTIN</th>
                  <th>Place of Supply</th><th>Tax Type</th><th>Taxable</th><th>CGST</th><th>SGST</th><th>IGST</th><th>Grand Total</th>
                </tr>
              </thead>
              <tbody>
                ${invoices.length === 0 ? `
                  <tr><td colspan="11" style="text-align:center; padding:24px; color:var(--text-muted)">No GST invoices found for the selected date range.</td></tr>
                ` : invoices.map(inv => `
                  <tr>
                    <td><strong>${inv.invoice_number}</strong></td>
                    <td>${inv.issue_date}</td>
                    <td>${inv.customer_name}</td>
                    <td><code>${inv.buyer_gstin || '—'}</code></td>
                    <td>${inv.place_of_supply || '—'}</td>
                    <td><span class="status-pill status-draft">${inv.tax_type}</span></td>
                    <td>${formatINR((inv.subtotal_paise || 0) / 100)}</td>
                    <td>${formatINR((inv.cgst_paise || 0) / 100)}</td>
                    <td>${formatINR((inv.sgst_paise || 0) / 100)}</td>
                    <td>${formatINR((inv.igst_paise || 0) / 100)}</td>
                    <td><strong>${formatINR((inv.grand_total_paise || 0) / 100)}</strong></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'sales-register') {
      const srData = await API.get('/api/reports/sales-register');
      const orders = (srData.salesOrders || []).filter(o => matchesDateRange(o.order_date, reportDateFrom, reportDateTo));

      lastReportExport = {
        filename: `factoryflow-sales-register-${dateSuffix}.csv`,
        headers: ['SO Number', 'Order Date', 'Customer Code', 'Customer Name', 'State', 'Status', 'Tax Type', 'Subtotal (INR)', 'Tax (INR)', 'Grand Total (INR)', 'Invoice Number', 'Shortage Qty', 'Created By'],
        rows: orders.map(o => [
          o.so_number, o.order_date, o.customer_code, o.customer_name, o.customer_state || '',
          o.status, o.tax_type, Number(o.subtotal_rupees || 0).toFixed(2),
          Number(o.tax_rupees || 0).toFixed(2), Number(o.grand_total_rupees || 0).toFixed(2),
          o.invoice_number || '', o.shortage_qty || 0, o.created_by_name || ''
        ])
      };

      bodyHtml = `
        <div class="card">
          <div class="card-header"><div class="card-title">Sales Order Register (${orders.length} Records)</div></div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>SO Number</th><th>Order Date</th><th>Customer</th><th>Status</th>
                  <th>Tax Type</th><th>Subtotal</th><th>GST (5%)</th><th>Grand Total</th><th>Invoice #</th><th>Shortage</th>
                </tr>
              </thead>
              <tbody>
                ${orders.length === 0 ? `
                  <tr><td colspan="10" style="text-align:center; padding:24px; color:var(--text-muted)">No sales orders found for the selected date range.</td></tr>
                ` : orders.map(o => `
                  <tr>
                    <td><strong>${o.so_number}</strong></td>
                    <td>${o.order_date}</td>
                    <td>${o.customer_name} <small style="color:var(--text-muted)">(${o.customer_code}, State ${o.customer_state || '—'})</small></td>
                    <td><span class="status-pill status-${o.status.toLowerCase()}">${o.status}</span></td>
                    <td>${o.tax_type}</td>
                    <td>${formatINR(o.subtotal_rupees)}</td>
                    <td>${formatINR(o.tax_rupees)}</td>
                    <td><strong>${formatINR(o.grand_total_rupees)}</strong></td>
                    <td>${o.invoice_number || '—'}</td>
                    <td>${o.shortage_flag ? `<span class="status-pill status-danger">${o.shortage_qty} pkts</span>` : '—'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'customer-outstanding') {
      const asOfQuery = reportDateTo ? `?as_of=${encodeURIComponent(reportDateTo)}` : '';
      const coData = await API.get(`/api/reports/customer-outstanding${asOfQuery}`);
      const customers = (coData.customers || []).map(c => {
        const hasBuckets = c.bucket_0_30_paise !== undefined || c.bucket_31_60_paise !== undefined || c.bucket_61_plus_paise !== undefined;
        const outstandingPaise = c.outstanding_paise !== undefined ? Number(c.outstanding_paise) : Math.round(Number(c.outstanding_rupees || 0) * 100);
        const invoicedPaise = c.total_invoiced_paise !== undefined ? Number(c.total_invoiced_paise) : Math.round(Number(c.total_invoiced_rupees || 0) * 100);
        const creditedPaise = c.total_credited_paise !== undefined ? Number(c.total_credited_paise) : Math.round(Number(c.total_credited_rupees || 0) * 100);
        const paidPaise = c.total_paid_paise !== undefined ? Number(c.total_paid_paise) : Math.round(Number(c.total_paid_rupees || 0) * 100);
        const creditPaise = c.customer_credit_paise !== undefined ? Number(c.customer_credit_paise) : Math.round(Number(c.customer_credit_rupees || 0) * 100);
        const b0 = hasBuckets ? Number(c.bucket_0_30_paise || 0) : Math.max(0, outstandingPaise);
        const b31 = hasBuckets ? Number(c.bucket_31_60_paise || 0) : 0;
        const b61 = hasBuckets ? Number(c.bucket_61_plus_paise || 0) : 0;
        return {
          ...c,
          total_invoiced_paise: invoicedPaise,
          total_invoiced_rupees: Number((invoicedPaise / 100).toFixed(2)),
          total_credited_paise: creditedPaise,
          total_credited_rupees: Number((creditedPaise / 100).toFixed(2)),
          total_paid_paise: paidPaise,
          total_paid_rupees: Number((paidPaise / 100).toFixed(2)),
          outstanding_paise: outstandingPaise,
          outstanding_rupees: Number((outstandingPaise / 100).toFixed(2)),
          customer_credit_paise: creditPaise,
          customer_credit_rupees: Number((creditPaise / 100).toFixed(2)),
          bucket_0_30_paise: b0,
          bucket_0_30_rupees: Number((b0 / 100).toFixed(2)),
          bucket_31_60_paise: b31,
          bucket_31_60_rupees: Number((b31 / 100).toFixed(2)),
          bucket_61_plus_paise: b61,
          bucket_61_plus_rupees: Number((b61 / 100).toFixed(2))
        };
      });

      const computedOverall = customers.reduce((acc, c) => {
        acc.total_invoiced_paise += c.total_invoiced_paise;
        acc.total_credited_paise += c.total_credited_paise;
        acc.total_paid_paise += c.total_paid_paise;
        acc.total_outstanding_paise += Math.max(0, c.outstanding_paise);
        acc.total_customer_credit_paise += c.customer_credit_paise;
        acc.bucket_0_30_paise += c.bucket_0_30_paise;
        acc.bucket_31_60_paise += c.bucket_31_60_paise;
        acc.bucket_61_plus_paise += c.bucket_61_plus_paise;
        return acc;
      }, {
        total_invoiced_paise: 0, total_credited_paise: 0, total_paid_paise: 0,
        total_outstanding_paise: 0, total_customer_credit_paise: 0,
        bucket_0_30_paise: 0, bucket_31_60_paise: 0, bucket_61_plus_paise: 0
      });

      const apiOverall = coData.overall && coData.overall.total_outstanding_paise !== undefined ? coData.overall : null;
      const overall = apiOverall || {
        ...computedOverall,
        total_invoiced_rupees: Number((computedOverall.total_invoiced_paise / 100).toFixed(2)),
        total_credited_rupees: Number((computedOverall.total_credited_paise / 100).toFixed(2)),
        total_paid_rupees: Number((computedOverall.total_paid_paise / 100).toFixed(2)),
        total_outstanding_rupees: Number((computedOverall.total_outstanding_paise / 100).toFixed(2)),
        total_customer_credit_rupees: Number((computedOverall.total_customer_credit_paise / 100).toFixed(2)),
        bucket_0_30_rupees: Number((computedOverall.bucket_0_30_paise / 100).toFixed(2)),
        bucket_31_60_rupees: Number((computedOverall.bucket_31_60_paise / 100).toFixed(2)),
        bucket_61_plus_rupees: Number((computedOverall.bucket_61_plus_paise / 100).toFixed(2))
      };

      lastReportExport = {
        filename: `factoryflow-customer-outstanding-${dateSuffix}.csv`,
        headers: [
          'Customer Code', 'Customer Name', 'Payment Terms',
          'Total Invoiced (INR)', 'Credit Notes (INR)', 'Total Paid (INR)',
          '0-30 Days (INR)', '31-60 Days (INR)', '61+ Days (INR)',
          'Outstanding Balance (INR)', 'Customer Credit/Refund (INR)'
        ],
        rows: [
          ...customers.map(c => [
            c.code, c.name, c.payment_terms || '',
            Number(c.total_invoiced_rupees || 0).toFixed(2),
            Number(c.total_credited_rupees || 0).toFixed(2),
            Number(c.total_paid_rupees || 0).toFixed(2),
            Number(c.bucket_0_30_rupees || 0).toFixed(2),
            Number(c.bucket_31_60_rupees || 0).toFixed(2),
            Number(c.bucket_61_plus_rupees || 0).toFixed(2),
            Number(c.outstanding_rupees || 0).toFixed(2),
            Number(c.customer_credit_rupees || 0).toFixed(2)
          ]),
          [
            'TOTAL', 'All Customers', `As of ${coData.as_of_date || ''}`,
            Number(overall.total_invoiced_rupees || 0).toFixed(2),
            Number(overall.total_credited_rupees || 0).toFixed(2),
            Number(overall.total_paid_rupees || 0).toFixed(2),
            Number(overall.bucket_0_30_rupees || 0).toFixed(2),
            Number(overall.bucket_31_60_rupees || 0).toFixed(2),
            Number(overall.bucket_61_plus_rupees || 0).toFixed(2),
            Number(overall.total_outstanding_rupees || 0).toFixed(2),
            Number(overall.total_customer_credit_rupees || 0).toFixed(2)
          ]
        ]
      };

      bodyHtml = `
        <div class="kpi-grid">
          <div class="kpi-card" style="border-left:4px solid var(--danger);">
            <div class="kpi-title">Total Receivables Outstanding</div>
            <div class="kpi-value">${formatINR(overall.total_outstanding_rupees || 0)}</div>
            <div class="kpi-subtitle">As of ${coData.as_of_date || 'Today'}</div>
          </div>
          <div class="kpi-card" style="border-left:4px solid var(--primary);">
            <div class="kpi-title">0–30 Days</div>
            <div class="kpi-value">${formatINR(overall.bucket_0_30_rupees || 0)}</div>
            <div class="kpi-subtitle">Current &amp; recent dues</div>
          </div>
          <div class="kpi-card" style="border-left:4px solid var(--warning);">
            <div class="kpi-title">31–60 Days</div>
            <div class="kpi-value">${formatINR(overall.bucket_31_60_rupees || 0)}</div>
            <div class="kpi-subtitle">Overdue 31–60 days</div>
          </div>
          <div class="kpi-card" style="border-left:4px solid var(--danger);">
            <div class="kpi-title">61+ Days</div>
            <div class="kpi-value">${formatINR(overall.bucket_61_plus_rupees || 0)}</div>
            <div class="kpi-subtitle">Long-overdue receivables</div>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><div class="card-title">Customer Receivables &amp; Ageing (${customers.length})</div></div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Code</th><th>Customer Name</th><th>Terms</th>
                  <th>Invoiced</th><th>Credited</th><th>Collected</th>
                  <th>0–30 Days</th><th>31–60 Days</th><th>61+ Days</th>
                  <th>Outstanding</th><th>Credit / Refund</th>
                </tr>
              </thead>
              <tbody>
                ${customers.length === 0 ? `
                  <tr><td colspan="11" style="text-align:center; padding:24px; color:var(--text-muted)">No customer receivables found.</td></tr>
                ` : customers.map(c => `
                  <tr>
                    <td><strong>${c.code}</strong></td>
                    <td>${c.name}</td>
                    <td>${c.payment_terms || 'Net 30'}</td>
                    <td>${formatINR(c.total_invoiced_rupees)}</td>
                    <td>${formatINR(c.total_credited_rupees || 0)}</td>
                    <td style="color:var(--success);">${formatINR(c.total_paid_rupees)}</td>
                    <td>${formatINR(c.bucket_0_30_rupees || 0)}</td>
                    <td>${formatINR(c.bucket_31_60_rupees || 0)}</td>
                    <td style="color:${(c.bucket_61_plus_paise || 0) > 0 ? 'var(--danger)' : 'inherit'};">${formatINR(c.bucket_61_plus_rupees || 0)}</td>
                    <td><strong style="color:${(c.outstanding_paise || 0) > 0 ? 'var(--danger)' : 'var(--success)'};">${formatINR(c.outstanding_rupees)}</strong></td>
                    <td style="color:${(c.customer_credit_paise || 0) > 0 ? 'var(--info)' : 'var(--text-muted)'};">${formatINR(c.customer_credit_rupees || 0)}</td>
                  </tr>
                `).join('')}
              </tbody>
              ${customers.length > 0 ? `
                <tfoot>
                  <tr style="font-weight:700; background:var(--bg-main);">
                    <td colspan="3">Overall Totals</td>
                    <td>${formatINR(overall.total_invoiced_rupees || 0)}</td>
                    <td>${formatINR(overall.total_credited_rupees || 0)}</td>
                    <td style="color:var(--success);">${formatINR(overall.total_paid_rupees || 0)}</td>
                    <td>${formatINR(overall.bucket_0_30_rupees || 0)}</td>
                    <td>${formatINR(overall.bucket_31_60_rupees || 0)}</td>
                    <td>${formatINR(overall.bucket_61_plus_rupees || 0)}</td>
                    <td style="color:var(--danger);">${formatINR(overall.total_outstanding_rupees || 0)}</td>
                    <td style="color:var(--info);">${formatINR(overall.total_customer_credit_rupees || 0)}</td>
                  </tr>
                </tfoot>
              ` : ''}
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'purchase-register') {
      const prData = await API.get('/api/reports/purchase-register');
      const purchases = (prData.purchases || []).filter(p => matchesDateRange(p.received_date || p.created_at, reportDateFrom, reportDateTo));

      lastReportExport = {
        filename: `factoryflow-purchase-register-${dateSuffix}.csv`,
        headers: ['PO Number', 'Received Date', 'Supplier', 'SKU', 'Item Name', 'Quantity', 'UOM', 'Unit Cost (INR)', 'Total Cost (INR)', 'Status', 'Recorded By'],
        rows: purchases.map(p => [
          p.po_number, p.received_date || p.created_at, p.supplier_name || '',
          p.item_sku, p.item_name, p.display_qty, p.display_uom,
          Number(p.unit_cost_rupees || 0).toFixed(3), Number(p.total_cost_rupees || 0).toFixed(2),
          p.status, p.created_by_name || ''
        ])
      };

      bodyHtml = `
        <div class="card">
          <div class="card-header"><div class="card-title">Purchase Register (${purchases.length} Receipts)</div></div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>PO Number</th><th>Received Date</th><th>Supplier</th><th>Item</th>
                  <th>Quantity</th><th>Unit Cost</th><th>Total Cost</th><th>Status</th><th>Recorded By</th>
                </tr>
              </thead>
              <tbody>
                ${purchases.length === 0 ? `
                  <tr><td colspan="9" style="text-align:center; padding:24px; color:var(--text-muted)">No purchase receipts found for the selected date range.</td></tr>
                ` : purchases.map(p => `
                  <tr>
                    <td><strong>${p.po_number}</strong></td>
                    <td>${p.received_date || p.created_at}</td>
                    <td>${p.supplier_name || 'Direct'}</td>
                    <td><strong>${p.item_sku}</strong> - ${p.item_name}</td>
                    <td>${p.display_qty} ${p.display_uom}</td>
                    <td>${formatINR(p.unit_cost_rupees, 3)} / ${p.display_uom}</td>
                    <td><strong>${formatINR(p.total_cost_rupees)}</strong></td>
                    <td><span class="status-pill status-active">${p.status}</span></td>
                    <td>${p.created_by_name || 'System'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'inventory-valuation') {
      const ivData = await API.get('/api/reports/inventory-valuation');
      const items = ivData.items || [];

      lastReportExport = {
        filename: `factoryflow-inventory-valuation-${dateSuffix}.csv`,
        headers: ['SKU', 'Item Name', 'Category', 'Closing Stock', 'UOM', 'Unit Cost / WAC (INR)', 'Valuation (INR)', 'Lifetime Inward', 'Lifetime Outward', 'Low Stock'],
        rows: items.map(it => {
          const bpd = it.base_per_display || 1;
          return [
            it.sku, it.name, it.category, it.display_stock, it.display_uom,
            Number(it.display_cost_rupees || 0).toFixed(3), Number(it.valuation_rupees || 0).toFixed(2),
            (it.lifetime_inward || 0) / bpd, (it.lifetime_outward || 0) / bpd,
            it.is_low_stock ? 'YES' : 'NO'
          ];
        })
      };

      bodyHtml = `
        <div class="kpi-grid">
          <div class="kpi-card" style="border-left:4px solid var(--primary);">
            <div class="kpi-title">Total Inventory Valuation (WAC)</div>
            <div class="kpi-value">${formatINR(ivData.totalValuation_rupees)}</div>
            <div class="kpi-subtitle">${items.length} SKUs across RAW, PACKAGING &amp; FINISHED</div>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><div class="card-title">Item-by-Item Stock Valuation</div></div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>SKU</th><th>Item Name</th><th>Category</th><th>Closing Stock</th>
                  <th>Unit Cost (WAC)</th><th>Stock Valuation</th><th>Lifetime Inward</th><th>Lifetime Outward</th>
                </tr>
              </thead>
              <tbody>
                ${items.length === 0 ? `
                  <tr><td colspan="8" style="text-align:center; padding:24px; color:var(--text-muted)">No inventory items found.</td></tr>
                ` : items.map(it => {
                  const bpd = it.base_per_display || 1;
                  return `
                    <tr>
                      <td><strong>${it.sku}</strong></td>
                      <td>${it.name}</td>
                      <td><span class="status-pill status-draft">${it.category}</span></td>
                      <td><strong>${it.display_stock} ${it.display_uom}</strong></td>
                      <td>${formatINR(it.display_cost_rupees, 3)} / ${it.display_uom}</td>
                      <td><strong style="color:var(--primary);">${formatINR(it.valuation_rupees)}</strong></td>
                      <td>+${(it.lifetime_inward || 0) / bpd} ${it.display_uom}</td>
                      <td>-${(it.lifetime_outward || 0) / bpd} ${it.display_uom}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'stock-ledger') {
      const itemsRes = await API.get('/api/items');
      const itemList = itemsRes.items || [];
      const q = reportStockItemId ? `?item_id=${encodeURIComponent(reportStockItemId)}` : '';
      const slData = await API.get(`/api/reports/stock-ledger${q}`);
      const ledger = (slData.ledger || []).filter(t => matchesDateRange(t.created_at, reportDateFrom, reportDateTo));

      lastReportExport = {
        filename: `factoryflow-stock-ledger-${dateSuffix}.csv`,
        headers: ['Timestamp', 'SKU', 'Item Name', 'Type', 'Quantity', 'UOM', 'Balance After', 'Unit Cost (INR)', 'Reference Type', 'Notes', 'User'],
        rows: ledger.map(t => {
          const bpd = t.base_per_display || 1;
          return [
            t.created_at, t.sku, t.item_name, t.type,
            t.quantity / bpd, t.display_uom, t.balance_after / bpd,
            ((t.unit_cost_cp || 0) / 10000).toFixed(3),
            t.reference_type || '', t.notes || '', t.user_name || 'System'
          ];
        })
      };

      bodyHtml = `
        <div class="card" style="padding: 12px 16px; margin-bottom: 16px;">
          <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
            <label style="font-size:12.5px; font-weight:600;">Filter by Item:</label>
            <select id="rep-item-filter" class="form-control" style="width:260px;" onchange="applyReportFilters()">
              <option value="">All Items (${itemList.length})</option>
              ${itemList.map(i => `<option value="${i.id}" ${String(reportStockItemId) === String(i.id) ? 'selected' : ''}>${i.sku} - ${i.name}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><div class="card-title">Stock Movement Ledger (${ledger.length} Entries)</div></div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Timestamp</th><th>SKU</th><th>Item</th><th>Type</th>
                  <th>Quantity</th><th>Unit Cost</th><th>Balance After</th><th>Source / Notes</th><th>User</th>
                </tr>
              </thead>
              <tbody>
                ${ledger.length === 0 ? `
                  <tr><td colspan="9" style="text-align:center; padding:24px; color:var(--text-muted)">No stock ledger movements match the selected filters.</td></tr>
                ` : ledger.map(t => {
                  const bpd = t.base_per_display || 1;
                  const qtyDisp = t.quantity / bpd;
                  const balDisp = t.balance_after / bpd;
                  return `
                    <tr>
                      <td>${t.created_at}</td>
                      <td><strong>${t.sku}</strong></td>
                      <td>${t.item_name}</td>
                      <td><span class="status-pill status-draft">${t.type}</span></td>
                      <td><strong style="color:${t.quantity >= 0 ? 'var(--success)' : 'var(--danger)'};">${t.quantity >= 0 ? '+' : ''}${qtyDisp} ${t.display_uom}</strong></td>
                      <td>${formatINR((t.unit_cost_cp || 0) / 10000, 3)}</td>
                      <td><strong>${balDisp} ${t.display_uom}</strong></td>
                      <td><small>${t.reference_type || ''}: ${t.notes || ''}</small></td>
                      <td>${t.user_name || 'System'}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'production') {
      const prodData = await API.get('/api/reports/production');
      const workOrders = (prodData.workOrders || []).filter(wo => matchesDateRange(wo.actual_end || wo.created_at, reportDateFrom, reportDateTo));

      lastReportExport = {
        filename: `factoryflow-production-report-${dateSuffix}.csv`,
        headers: ['WO Number', 'Product SKU', 'Product Name', 'Work Center', 'Target Qty', 'Completed Good Qty', 'Yield %', 'Damaged Pouches', 'Cartons Used', 'Material Cost (INR)', 'Labour (INR)', 'Overhead (INR)', 'Total Batch Cost (INR)', 'Unit Cost / Good Pkt (INR)', 'Status', 'Variance Notes'],
        rows: workOrders.map(wo => {
          const yieldPct = wo.target_qty > 0 && wo.completed_qty > 0 ? ((wo.completed_qty / wo.target_qty) * 100).toFixed(2) : '0.00';
          return [
            wo.wo_number, wo.item_sku, wo.item_name, wo.work_center_name || '',
            wo.target_qty, wo.completed_qty, yieldPct, wo.damaged_pouches || 0, wo.cartons_used || 0,
            Number(wo.material_cost_rupees || 0).toFixed(2), Number(wo.labour_cost_rupees || 0).toFixed(2),
            Number(wo.overhead_cost_rupees || 0).toFixed(2), Number(wo.total_cost_rupees || 0).toFixed(2),
            Number(wo.unit_cost_rupees || 0).toFixed(2), wo.status, wo.variance_notes || ''
          ];
        })
      };

      bodyHtml = `
        <div class="card">
          <div class="card-header">
            <div class="card-title">Production Work Order Yield &amp; Actual Batch Costing (${workOrders.length})</div>
          </div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>WO Number</th><th>Product</th><th>Work Center</th><th>Target / Good Output</th>
                  <th>Production Yield</th><th>Damaged / Cartons</th><th>Materials</th>
                  <th>Labour + Power</th><th>Actual Batch Cost</th><th>Actual Cost / Good Pkt</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${workOrders.length === 0 ? `
                  <tr><td colspan="11" style="text-align:center; padding:24px; color:var(--text-muted)">No production work orders found for the selected date range.</td></tr>
                ` : workOrders.map(wo => {
                  const yieldPct = wo.target_qty > 0 && wo.completed_qty > 0
                    ? ((wo.completed_qty / wo.target_qty) * 100).toFixed(2)
                    : null;
                  const yieldVarPct = yieldPct !== null ? (Number(yieldPct) - 100).toFixed(2) : null;
                  const isYieldAlert = yieldVarPct !== null && Math.abs(Number(yieldVarPct)) > 3;
                  const labourPlusOverhead = (wo.labour_cost_rupees || 0) + (wo.overhead_cost_rupees || 0);
                  return `
                    <tr>
                      <td><strong>${wo.wo_number}</strong></td>
                      <td>${wo.item_name} (${wo.item_sku})</td>
                      <td>${wo.work_center_name || '—'}</td>
                      <td>${wo.target_qty} / <strong>${wo.completed_qty}</strong></td>
                      <td>
                        <span class="status-pill ${wo.completed_qty > 0 ? 'status-active' : 'status-draft'}">${yieldPct !== null ? yieldPct + '%' : '—'}</span>
                        ${isYieldAlert ? `<div><span class="status-pill status-danger" style="margin-top:3px;">Alert: ${yieldVarPct}% (&gt;3%)</span></div>` : ''}
                      </td>
                      <td>${wo.damaged_pouches || 0} pouches / ${wo.cartons_used || 0} cartons</td>
                      <td>${formatINR(wo.material_cost_rupees)}</td>
                      <td>${formatINR(labourPlusOverhead)}</td>
                      <td><strong>${formatINR(wo.total_cost_rupees)}</strong></td>
                      <td><strong style="color: var(--primary);">${wo.completed_qty > 0 ? formatINR(wo.unit_cost_rupees) : '—'}</strong></td>
                      <td><span class="status-pill status-${wo.status.toLowerCase()}">${wo.status}</span></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="card" style="padding: 14px 18px; margin-bottom: 18px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            ${tabs.map(t => `
              <button type="button" class="btn btn-sm ${t.id === tab ? 'btn-primary' : 'btn-secondary'}" onclick="switchReportTab('${t.id}')">
                ${t.label}
              </button>
            `).join('')}
          </div>
          <button type="button" class="btn btn-success btn-sm" onclick="exportCurrentReportCsv()">Export CSV</button>
        </div>
        ${supportsDateFilter ? `
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-top:12px; padding-top:12px; border-top:1px solid var(--border);">
            <span style="font-size:12px; font-weight:600; color:var(--text-muted);">Date Range:</span>
            <input type="date" id="rep-date-from" class="form-control" style="width:150px;" value="${reportDateFrom}">
            <span style="font-size:12px; color:var(--text-muted);">to</span>
            <input type="date" id="rep-date-to" class="form-control" style="width:150px;" value="${reportDateTo}">
            <button type="button" class="btn btn-secondary btn-sm" onclick="applyReportFilters()">Apply</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="resetReportFilters()">Reset</button>
          </div>
        ` : ''}
      </div>
      ${bodyHtml}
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
                  <td><span class="user-role-badge role-${l.user_role || 'factory_admin'}">${(l.user_role || 'SYSTEM').replace(/_/g, ' ')}</span></td>
                  <td><span class="status-pill status-in_progress">${l.action}</span></td>
                  <td>${l.entity_type || 'system'}${l.entity_id ? ' #' + l.entity_id : ''}</td>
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
