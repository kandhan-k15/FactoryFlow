# FactoryFlow — Manufacturing ERP Application
**NIT Tiruchirappalli Internship Submission**

---

## 📌 Executive Summary
**FactoryFlow** is a reliable, local manufacturing Enterprise Resource Planning (ERP) application developed for the **NIT Tiruchirappalli Internship Assignment**.

It covers the complete precision manufacturing lifecycle:
1. **Master Data & Multi-Level Bills of Materials (BOM)**: Automated material cost roll-up calculations.
2. **Shop-Floor Production Execution**: Work Order creation, BOM component explosion, atomic material issuance from inventory, and yield/labor costing upon completion.
3. **Inventory Management & Audit Ledger**: Real-time stock valuation, category distribution (Raw, Sub-Assembly, Finished), reorder threshold warnings, and tamper-evident transaction logs.
4. **Order-to-Cash (Sales-to-Invoice)**: Customer management, Available-to-Promise (ATP) stock validation, shipment dispatch, statutory 18% GST calculation, formal tax invoice generation, and receivables payment tracking.
5. **Executive Reports & Analytics**: Production yield %, scrap rates, work center utilization, inventory valuation, and product-by-product gross profit margins.

---

## 🏗️ Architecture & Technology Stack
To ensure 100% local reliability within the 3-day deadline without native compiler snags:

| Tier | Technology | Purpose & Architectural Justification |
| :--- | :--- | :--- |
| **Runtime** | **Node.js (v22+)** | Built-in native SQLite engine, non-blocking I/O, fast startup. |
| **Database** | **`node:sqlite` (`DatabaseSync`)** | Built-in zero-dependency relational database engine. ACID-compliant, supports foreign keys, Write-Ahead Logging (WAL), zero compilation errors on Windows. |
| **Backend** | **Express.js** | RESTful routing, role-based authorization middleware, atomic transactional mutations. |
| **Security** | **JWT + bcryptjs** | Stateless JSON Web Tokens with 24h expiration and salted password hashing. |
| **Frontend** | **Modern Vanilla JS + Enterprise CSS** | High-performance Single-Page Application (SPA). Zero bundling overhead (no Webpack/Vite build steps to fail), responsive data tables, KPI dashboard, and interactive modal dialogs. |

---

## 📊 NIT Tiruchirappalli Benchmark Manufacturing Scenario

The seeded benchmark scenario models precision manufacturing of electro-mechanical assemblies:

### 1. Master Items Catalog
- **Raw Materials (RAW)**:
  - `RAW-001`: Precision Aluminum Enclosure (AL-6061) — ₹150.00
  - `RAW-002`: Embedded Industrial MCU Controller Board — ₹420.00
  - `RAW-003`: Brushless DC Drive Motor 24V 250W — ₹380.00
  - `RAW-004`: Lithium-Ion Power Pack 24V 5Ah — ₹550.00
  - `RAW-005`: Stainless Steel Hex Fastener Kit (M4/M5) — ₹25.00
  - `RAW-006`: High-Accuracy Hall Sensor Module — ₹95.00
- **Sub-Assembly (SUB_ASSEMBLY)**:
  - `SUB-201`: High-Torque Planetary Gearbox Sub-Assembly — ₹310.00
- **Finished Products (FINISHED)**:
  - `FG-3001`: Industrial Smart Actuator Pro — Standard Cost: ₹1,700.00 | Catalog Price: ₹2,800.00
  - `FG-3002`: Wireless IoT Vibration Sensor Unit — Standard Cost: ₹715.00 | Catalog Price: ₹1,350.00

### 2. Standard BOM Recipe (`BOM-ACT-001`) for `FG-3001`
- `1x RAW-001` @ ₹150 = ₹150
- `1x RAW-002` @ ₹420 = ₹420
- `1x RAW-003` @ ₹380 = ₹380
- `1x RAW-004` @ ₹550 = ₹550
- `2x RAW-005` @ ₹25 = ₹50
- **Total Raw Material Cost**: **₹1,550.00**
- **Labor on Work Center `WC-ASM01` (0.5 hr @ ₹300/hr)**: **₹150.00**
- **Total Production Cost**: **₹1,700.00**
- **Catalog Selling Price**: **₹2,800.00**
- **Gross Profit Margin per Unit**: **₹1,100.00 (39.3%)**

---

## 🚀 Quick Start Guide

### Prerequisites
- Node.js (v22.0.0 or higher)
- npm (v10.0.0 or higher)

### 1. Install Dependencies
```bash
npm install
```

### 2. Seed Baseline Benchmark Data
```bash
npm run seed
```
*This initializes `factoryflow.db`, creates all foreign key relational tables, and populates the master catalog, active BOMs, work centers, customers, and benchmark transactions.*

### 3. Run Automated End-to-End Benchmark Suite
```bash
npm test
```
*Executes all 6 validation phases (Auth -> Master Data -> Production WO -> Material Stock Deduction -> Sales Dispatch -> 18% GST Invoice -> Executive Reports) and asserts 100% calculation accuracy.*

### 4. Start the Application
```bash
npm start
```
Open your browser and navigate to: **`http://localhost:3000`**

---

## 🔑 Demo User Accounts (Pre-configured)

You can click any of the **1-Click Role Switcher** buttons on the login page or log in with:

| Role | Email | Password | Permissions |
| :--- | :--- | :--- | :--- |
| **System Administrator** | `admin@factoryflow.local` | `password123` | Full access across all ERP modules |
| **Production Head** | `production@factoryflow.local` | `password123` | Work Centers, BOMs, Work Orders & Yield |
| **Warehouse & Stores Lead** | `inventory@factoryflow.local` | `password123` | Items Master, Stock Adjustments, Inward Receipts |
| **Commercial Sales Lead** | `sales@factoryflow.local` | `password123` | Customers, Sales Orders, Dispatch & Invoices |

---

## 📂 File-by-File Purpose Guide (Beginner Friendly)

```
FactoryFlow/
├── src/
│   ├── db/
│   │   ├── database.js          // Establishes SQLite connection via node:sqlite; builds 13 relational tables & PRAGMAs
│   │   └── seed.js              // Seeds users with bcrypt passwords, items, BOMs, work centers, opening inventory & benchmark orders
│   ├── middleware/
│   │   └── auth.js              // JWT verification, Role-Based Access Control (RBAC), and audit logging helper
│   ├── routes/
│   │   ├── auth.js              // Login (/api/auth/login), session retrieval, user administration
│   │   ├── masterData.js        // Items catalog, BOMs with dynamic cost roll-ups, Work Centers, Customers
│   │   ├── inventory.js         // Inventory ledger audit trail, valuation summary, PO inward receipts, cycle count adjustments
│   │   ├── production.js        // Work Order lifecycle (DRAFT -> CONFIRMED -> IN_PROGRESS -> COMPLETED), material issue, yield & labor costing
│   │   ├── sales.js             // Sales orders, stock verification (ATP), goods dispatch, 18% GST invoicing & payment tracking
│   │   └── reports.js           // Executive dashboard KPIs, work center utilization, yield %, product gross margins, system audit trail
│   └── server.js                // Express application entry point, static asset serving, global error handling
├── public/                      // Modern Single-Page Application (SPA) frontend
│   ├── index.html               // Application shell, navigation sidebar, responsive views, modal dialogs
│   ├── css/
│   │   └── style.css            // Enterprise design system: slate & indigo palette, KPI cards, tables, badges, modals
│   └── js/
│       ├── api.js               // Centralized HTTP client handling JWT tokens, error toasts & session state
│       └── app.js               // View controllers, interactive forms, real-time GST calculators, modal managers
├── tests/
│   └── e2e-benchmark.test.js    // Automated HTTP test suite verifying 100% of the manufacturing and financial flow
├── .env.example                 // Sample environment configuration
├── package.json                 // Project metadata, dependencies and lifecycle scripts
└── README.md                    // Project documentation
```

---

## 🧪 Verified Verification Results
```
=======================================================
 Starting FactoryFlow End-to-End Automated Benchmark Test
=======================================================
[Phase 1]: System Health & API Availability
  ✓ Health check returns 200 OK
  ✓ Server status is online

[Phase 2]: Authentication & RBAC Login
  ✓ Admin login succeeded with status 200
  ✓ Valid JWT Bearer token received

[Phase 3]: Master Data & BOM Roll-Up Costing
  ✓ Items catalog fetched successfully
  ✓ Catalog contains all master items
  ✓ Found finished good FG-3001 (Smart Actuator Pro)
  ✓ Calculated BOM raw material cost is exact (₹1,550 expected, got ₹1550)

[Phase 4]: Production Order Execution (Create -> Confirm -> Issue -> Complete)
  ✓ Work centers fetched successfully
  ✓ Work Order created in DRAFT status
  ✓ Work Order confirmed successfully
  ✓ Materials issued atomically; order status transitioned to IN_PROGRESS
  ✓ RAW-001 deducted by 5 units (250 -> 245)
  ✓ Work Order completed successfully
  ✓ Production cost calculated accurately (₹8,500 expected, got ₹8500)
  ✓ Finished good inventory incremented by +5 (35 -> 40)

[Phase 5]: Sales-to-Invoice Workflow (Order -> Confirm -> Dispatch -> Invoice -> Pay)
  ✓ Customers fetched successfully
  ✓ Sales Order created in DRAFT status
  ✓ SO Subtotal is exact (₹14,000)
  ✓ SO Grand Total with 18% GST is exact (₹16,520)
  ✓ Sales Order confirmed
  ✓ Sales Order goods dispatched successfully
  ✓ Finished stock correctly reduced by 5 upon dispatch (Stock: 35)
  ✓ Official Invoice generated in UNPAID status
  ✓ Invoice successfully marked as PAID
  ✓ Invoice status updated to PAID

[Phase 6]: Reports, Executive KPI & Margin Analysis
  ✓ Executive Dashboard stats fetched successfully
  ✓ Total Revenue recorded: ₹49,560
  ✓ Total Inventory Valuation: ₹3,57,100
  ✓ Profitability report fetched successfully
  ✓ Total Gross Profit verified: ₹16,500

=======================================================
 ALL BENCHMARK & WORKFLOW CHECKS PASSED SUCCESSFULLY! (100%)
=======================================================
```
