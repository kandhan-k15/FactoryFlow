# FactoryFlow — Order-to-Audit ERP for Small Food Manufacturing

**NIT Tiruchirappalli Internship Assignment (Centre for Digital Infrastructure)**

---

## 1. Project Overview & Problem Statement

**FactoryFlow** is a connected Manufacturing & Order-to-Audit ERP prototype built for a hypothetical small-scale South Indian packaged-snacks manufacturer (Murukku, Mixture, Chips, Sweets). It replaces disconnected phone/WhatsApp order taking, paper production sheets, and spreadsheet stock tracking with a single source of truth where every transaction flows automatically from source entry into inventory, production costing, GST billing, receivables, and audit reports.

---

## 2. Key Features & Implemented Workflows

- **Sales Loop (Order-to-Cash):**
  - Field salesman order entry (restricted to assigned customers) $\rightarrow$ Factory Admin ATP verification & approval $\rightarrow$ 5% GST Tax Invoice (`CGST 2.5% + SGST 2.5%` intrastate or `IGST 5%` interstate) $\rightarrow$ Dispatch (deducts finished goods stock) $\rightarrow$ Partial/full payment recording & outstanding balance tracking.
- **Production Loop (Purchase-to-Finished Stock):**
  - Raw/packaging material purchase receipt with **Weighted-Average Cost (WAC)** update $\rightarrow$ Work Order creation & confirmation $\rightarrow$ Atomic material & packaging issuance against BOM (`PROD_ISSUE`) $\rightarrow$ Production completion with good output, damaged pouches scrap log, labour & gas/power overheads, yield/variance calculation, and finished-goods receipt (`PROD_RECEIPT`).
- **Inventory & Audit Ledger:**
  - Strict ledger-backed balances (`Opening + Receipts - Issues/Sales ± Adjustments = Closing`) in integer base units (`g`, `mL`, `pcs`, `pkts`), with automatic reconciliation checks.

---

## 3. Technology Stack

FactoryFlow uses **Node.js (v22+ native `node:sqlite`)**, **Express 5**, **JWT + bcryptjs** authentication, and a **Vanilla JS + CSS** Single-Page Application (`public/`). Native `node:sqlite` (`DatabaseSync`) provides ACID transactions (`BEGIN IMMEDIATE`), WAL concurrency, and foreign-key enforcement without native C++ build toolchains on Windows, while a zero-bundler SPA keeps local setup and verification fast and reliable.

---

## 4. Architecture & Folder Structure

```text
FactoryFlow/
├── public/
│   ├── css/style.css            # Dreams ERP light-theme design system
│   ├── js/api.js                # Fetch client, JWT attachment, toast notifications
│   ├── js/app.js                # SPA navigation, views, and modal workflows
│   └── index.html               # Application shell & 1-click role switcher
├── src/
│   ├── db/
│   │   ├── database.js          # SQLite connection, 16-table schema, runTransaction()
│   │   └── seed.js              # Murukku 200g benchmark seed script
│   ├── middleware/
│   │   └── auth.js              # JWT verify, 5-role requireRole(), logAudit()
│   ├── routes/
│   │   ├── auth.js              # POST /api/auth/login, GET /api/auth/me
│   │   ├── masterData.js        # /api/items, /api/boms, /api/work-centers, /api/customers
│   │   ├── inventory.js         # /api/inventory/summary, /ledger, /purchase, /adjustment
│   │   ├── production.js        # /api/production/work-orders, /confirm, /issue, /complete
│   │   ├── sales.js             # /api/sales/orders, /approve, /invoice, /dispatch, /payment
│   │   └── reports.js           # /api/reports/dashboard, /production, /profitability, /gst-summary, etc.
│   ├── services/
│   │   ├── formatters.js        # Integer paise/cp/display converters & calculateGST()
│   │   └── stockService.js      # move(), calculateWAC(), calcConsumptionPaise(), reconcile()
│   └── server.js                # Express app & static SPA server
├── tests/
│   ├── e2e-benchmark.test.js    # Isolated 8-phase Murukku 200g benchmark suite (64 assertions)
│   └── api-contract.test.js     # Isolated 9-area API contract & regression suite (90 assertions)
├── .env.example                 # Environment variable template
├── package.json                 # Dependencies & npm scripts
└── README.md                    # Project documentation
```

---

## 5. Database Overview (16 SQLite Tables)

Defined in `src/db/database.js` with `PRAGMA foreign_keys = ON` and `PRAGMA journal_mode = WAL`:
- **Master & Auth:** `users`, `items`, `boms`, `bom_items`, `work_centers`, `customers`
- **Inventory & Procurement:** `inventory_transactions`, `purchases`
- **Production:** `work_orders`, `work_order_materials`
- **Sales & Finance:** `sales_orders`, `sales_order_items`, `invoices`, `invoice_items`, `payments`
- **Compliance:** `audit_logs`

---

## 6. Five Roles & Access Responsibilities

Enforced on the backend via `requireRole()` in `src/middleware/auth.js`:
1. **`owner`**: Full visibility and permissions across executive KPIs, margins, stock, production, sales, and audit logs.
2. **`factory_admin`**: Manages masters, purchase receipts, stock adjustments, order approval, GST invoice generation, dispatch, and payment collection.
3. **`production_supervisor`**: Views BOMs and work centers; creates, confirms, issues materials to, and completes production work orders.
4. **`salesman`**: Views only assigned customers; creates sales orders for assigned customers and tracks order status.
5. **`accountant`**: Strictly **read-only** (`403 Forbidden` on all mutations); accesses sales, GST, purchase, stock, profitability, and audit trail endpoints.

---

## 7. Installation & Setup

### Prerequisites
- **Node.js v22+** (required for built-in `node:sqlite`)
- **npm**

### Setup Steps
```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env

# 3. Seed the benchmark database (creates/resets factoryflow.db)
npm run seed
```
> **Caution:** Running `npm run seed` drops and recreates all tables in the target `DB_PATH`. Do not run `npm run seed` if you want to preserve existing operational data in `factoryflow.db`.

---

## 8. Environment Configuration (`.env.example`)

```ini
PORT=3000
JWT_SECRET=factoryflow-secret-key-nit-2026-production
DB_PATH=factoryflow.db
NODE_ENV=development
```

---

## 9. Running the Application & Tests

```bash
# Start the application server (http://localhost:3000)
npm start

# Run the isolated End-to-End Benchmark Test Suite (64 assertions)
npm test

# Run the isolated API Contract & Regression Test Suite (90 assertions)
node tests/api-contract.test.js
```
Both test suites set `process.env.DB_PATH` to a temporary SQLite file on a dedicated port (`3199` / `3201`), verify `factoryflow.db` is untouched, and clean up temporary files after execution.

---

## 10. Murukku 200g Benchmark Scenario & Expected Results

- **Product:** `FG-MUR200` (Murukku 200g), Selling Price: **₹50.00/packet** before GST, Exercise GST: **5%**, Factory State: **Tamil Nadu (`33`)**.
- **Opening Stock:** Flour `100 kg @ ₹42/kg`, Cooking Oil `30 L @ ₹140/L`, Spice Mix `5 kg @ ₹200/kg`, 200g Pouches `500 pcs @ ₹2.50/pc`, Cartons `30 pcs @ ₹15/pc`, Finished Murukku `50 pkts` (fictional ₹30/pkt opening baseline).
- **BOM (`BOM-MUR-001`, expected output 200 packets):** `40 kg` Flour, `10 L` Oil, `1.2 kg` Spice Mix, `200` Pouches, `10` Cartons.
  - Opening-rate standard BOM material cost: **₹3,970.00 / batch** (**₹19.85 / packet**).
  - Post-purchase (`60 kg` flour @ `₹45/kg`, Flour WAC = **₹43.125/kg**) standard BOM material cost: **₹4,015.00 / batch** (**₹20.075 / packet**).
- **Production Run:** Issued `40 kg` flour, `10.5 L` oil (**+5% variance**), `1.2 kg` spice, `194` pouches, `9` cartons. Recorded `188` good packets (**94% yield**, **-6% variance**), `6` damaged pouches, `9` cartons used, `₹1,200` labour, `₹600` gas/power.
  - Actual Batch Cost: **₹5,855.00** (`₹4,055` materials + `₹1,200` labour + `₹600` gas/power).
  - Actual Cost per Good Packet: **~₹31.14** (`311,436 cp/pkt`).
- **Sales & Payments:**
  - **Retailer A (TN, `33AABCR5678B1Z3`):** `150` pkts = `₹7,500.00` taxable + `₹187.50` CGST (2.5%) + `₹187.50` SGST (2.5%) = **₹7,875.00**; paid **₹4,000.00**; outstanding **₹3,875.00**.
  - **Distributor B (KA, `29AABCD1234E1Z6`):** `120` pkts ordered when `88` pkts available $\rightarrow$ **32-packet shortage flagged**, dispatch blocked (`400`); 5% IGST (`₹300`) applies (`₹6,300` total).
- **Closing Balances:** Flour `120 kg`, Oil `19.5 L`, Spice `3.8 kg`, Pouches `306 pcs`, Cartons `21 pcs`, Finished Murukku `88 pkts`.
- **Documented Packaging Discrepancy:** The benchmark specifies `9` cartons used (each holding 20 packets = `180` packet capacity) for `188` good packets produced. FactoryFlow preserves the exact benchmark values (`completed_qty = 188`, `cartons_used = 9`) and records this discrepancy in work-order variance notes without altering quantities.

---

## 11. Demo Login Accounts (Verified in `src/db/seed.js`)

Password for all seeded accounts: **`password123`**

| Role | Name | Email | Access Scope |
| :--- | :--- | :--- | :--- |
| `owner` | Kandhan (Owner) | `owner@factoryflow.local` | Full access & executive overview |
| `factory_admin` | Ravi Kumar | `admin@factoryflow.local` | Admin, purchasing, billing, dispatch, payments |
| `production_supervisor` | Ramesh Sharma | `production@factoryflow.local` | BOMs, work orders, material issue & completion |
| `salesman` | Salesman A | `salesmana@factoryflow.local` | Assigned customer: Retailer A (TN) |
| `salesman` | Salesman B | `salesmanb@factoryflow.local` | Assigned customer: Distributor B (KA) |
| `accountant` | Meena Rajan | `accountant@factoryflow.local` | Read-only access to reports & audit trail |

---

## 12. Implementation Status & Known Limitations

- **Implemented & Verified (API + Isolated Tests + Node DOM Harness):** 5-role auth/RBAC, Murukku 200g masters, WAC purchase receipts, BOM standard costing, work-order execution with single-deduction packaging & yield/variance tracking, 5% GST invoicing (CGST/SGST & IGST), ATP shortage blocking, partial payments, profitability reporting, and audit trail.
- **Partially Implemented:**
  - Backend report endpoints `/api/reports/gst-summary`, `/api/reports/sales-register`, `/api/reports/purchase-register`, `/api/reports/customer-outstanding`, and `/api/reports/inventory-valuation` exist, but `renderReports()` in the UI currently displays Profitability and Production Work Order tables only.
  - Invoice PDF uses browser `window.print()` rather than a server-side PDF generator.
- **Not Implemented / Unverified:**
  - CSV/Excel report export buttons, offline salesman order capture/sync, WhatsApp invoice share links, and order-line editing (`PUT /api/sales/orders/:id`).
  - Live interactive Google Chrome visual verification (Chrome DevTools remote debugging was unavailable in this environment; UI views were verified via Node `vm` DOM execution against live isolated HTTP APIs).

---

## 13. Screenshots

*Screenshots are not yet included; placeholders reserved pending live browser walkthrough:*
- `[Placeholder: Login & 1-Click Role Switcher]`
- `[Placeholder: Executive Dashboard & Inventory Valuation]`
- `[Placeholder: Production Work Order Yield & Costing]`
- `[Placeholder: 5% GST Tax Invoice & Sales Shortage Alert]`

---

## 14. Security & Test-Data Precautions

- Sample GSTINs (`33AABCR5678B1Z3`, `29AABCD1234E1Z6`, `33AAACF1000P1Z1`) and HSN codes in `src/db/seed.js` are fictional exercise placeholders.
- Replace `JWT_SECRET` in `.env` before any non-local deployment.
- Never run `tests/e2e-benchmark.test.js` or `tests/api-contract.test.js` without their built-in `DB_PATH` isolation; both suites verify `factoryflow.db` remains untouched.
