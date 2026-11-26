# FactoryFlow — Technical Design Note

**Project:** Order-to-Audit ERP for Small Food Manufacturing (NIT Tiruchirappalli Internship Assignment)  
**Benchmark Product:** Murukku 200g (`FG-MUR200`) | **Stack:** Node.js (v22+ `node:sqlite`), Express 5, JWT, Vanilla JS SPA

---

## 1. System Architecture & Data Flow

FactoryFlow is a monolithic REST + SPA web application designed for local reliability without native compilation dependencies. All business rules, tax calculations, Weighted-Average Costing (WAC), and stock mutations execute on the Express backend inside explicit SQLite write-locked transactions (`BEGIN IMMEDIATE`), while the frontend (`public/js/app.js`) acts strictly as a presentation client.

- **Sales Loop:** Salesman (`DRAFT` order) $\rightarrow$ Factory Admin ATP check & approval (`APPROVED`) $\rightarrow$ 5% GST Tax Invoice (`INVOICED`) $\rightarrow$ Dispatch (`DISPATCHED`, deducts `FINISHED` stock) $\rightarrow$ Partial/full payment (`PARTIAL` / `PAID`).
- **Production Loop:** Purchase receipt (`PURCHASE_RECEIPT`, updates WAC) $\rightarrow$ Work Order (`DRAFT` $\rightarrow$ `CONFIRMED`) $\rightarrow$ Material & packaging issue (`PROD_ISSUE` against BOM, updates `IN_PROGRESS`) $\rightarrow$ Completion (`PROD_RECEIPT` adds good packets, updates FG WAC, logs yield & variance).

---

## 2. Core Database Entities & Relationships

The SQLite schema (`src/db/database.js`) comprises 16 tables with `PRAGMA foreign_keys = ON` and `PRAGMA journal_mode = WAL`:

```mermaid
erDiagram
    users ||--o{ customers : manages
    users ||--o{ audit_logs : records
    items ||--o{ boms : produces
    boms ||--|{ bom_items : contains
    items ||--o{ bom_items : component
    items ||--o{ inventory_transactions : tracks
    items ||--o{ purchases : supplies
    boms ||--o{ work_orders : schedules
    work_centers ||--o{ work_orders : executes
    work_orders ||--|{ work_order_materials : consumes
    customers ||--o{ sales_orders : places
    sales_orders ||--|{ sales_order_items : lists
    sales_orders ||--o| invoices : generates
    invoices ||--|{ invoice_items : freezes
    invoices ||--o{ payments : settles
```

---

## 3. BOM & Ledger-Backed Inventory Model

- **Integer Base Units:** All stock and BOM quantities are stored as integers in smallest base units (`g`, `mL`, `pcs`, `pkts`) alongside `base_per_display` (`1000` for kg/L, `1` for pcs/pkts) and `display_uom` for UI presentation.
- **Single Mutation Gateway (`stockService.move`):** No route updates `items.current_stock` directly. Every stock change writes a signed `inventory_transactions` row inside the same `db.runTransaction()` block and blocks negative balances, guaranteeing `items.current_stock === SUM(inventory_transactions.quantity)`.
- **Single Packaging Deduction Rule:** Packaging materials (`194` pouches, `9` cartons) are deducted once during `POST /api/production/work-orders/:id/issue`. Completion (`POST .../complete`) records `damaged_pouches` (`6`) and `cartons_used` (`9`) for yield and audit reporting without double-deducting stock.

---

## 4. Integer Money, WAC & Costing Methodology

- **Money Representation:** Unit costs are stored in integer **centi-paise** (`unit_cost_cp`, `1 ₹ = 10,000 cp`) and transactional totals in integer **paise** (`1 ₹ = 100 p`) to eliminate floating-point drift.
- **Weighted-Average Costing (`stockService.calculateWAC`):**
  $$\text{WAC}_{\text{cp}} = \text{round}\left(\frac{Q_{\text{old}} \cdot \text{WAC}_{\text{old}} + Q_{\text{new}} \cdot C_{\text{purchase}}}{Q_{\text{old}} + Q_{\text{new}}}\right)$$
  After purchasing `60 kg` flour at `₹45/kg` onto `100 kg` at `₹42/kg`, Flour WAC resolves to exact `431,250 cp/kg` (`₹43.125/kg`).
- **Three Distinct Costing Figures:**
  1. **Opening Standard BOM Cost:** `₹3,970.00 / 200 pkts` = **`₹19.85 / pkt`**.
  2. **Post-Purchase Standard BOM Cost (Current WAC):** `₹4,015.00 / 200 pkts` = **`₹20.075 / pkt`**.
  3. **Actual Batch Production Cost:** Actual materials (`₹4,055`, including `10.5 L` oil at `+5%` variance) + Labour (`₹1,200`) + Gas/Power (`₹600`) = **`₹5,855.00`** across `188` good packets (`94%` yield, `-6%` variance) = **`~₹31.14 / good packet`** (`311,436 cp/pkt`).
- **GST Engine (`fmt.calculateGST`):** Authoritative 5% exercise GST (`gst_rate_bp = 500`): intrastate Tamil Nadu (`state_code = 33`) splits into `2.5% CGST + 2.5% SGST`; interstate (`state_code = 29`) applies `5% IGST`.

---

## 5. Security, Auditability & Transaction Integrity

- **5-Role RBAC (`src/middleware/auth.js`):** JWT middleware enforces role boundaries for `owner`, `factory_admin`, `production_supervisor`, `salesman` (customer-scoped), and `accountant` (strictly read-only, `403` on all mutations).
- **Transaction & Duplicate Guards:** `db.runTransaction()` uses SQLite `BEGIN IMMEDIATE` to serialize writes and prevent double-dispatch or double-invoicing. Every state transition writes a timestamped `audit_logs` record with `entity_type`, `entity_id`, user ID, and JSON details.

---

## 6. Key Design Decisions & Current Limitations

- **Preserved Packaging Discrepancy:** The benchmark specifies `9` cartons used (`9 × 20 = 180` packet capacity) for `188` good packets produced. FactoryFlow preserves both exact values (`completed_qty = 188`, `cartons_used = 9`) and documents the discrepancy in `variance_notes` rather than altering benchmark data.
- **Work Center Scope:** `work_centers` models `code`, `name`, `status`, and `created_at` without fabricated hourly rates, since labour and gas/power are captured as actuals per batch.
- **Current Limitations:** Specialized backend report endpoints (`/api/reports/gst-summary`, `/sales-register`, `/purchase-register`, `/customer-outstanding`) are not yet wired to dedicated UI tabs; CSV/Excel exports, offline salesman sync, and server-side PDF generation are not implemented; live Chrome visual testing remains pending.
