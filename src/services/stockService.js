/**
 * Stock Movement Service (src/services/stockService.js)
 * -----------------------------------------------------
 * Central service for ALL inventory stock changes.
 *
 * RULE: No other code should directly UPDATE items.current_stock.
 * Every change goes through stockService.move() so that:
 *   1. The stock balance is updated
 *   2. A matching ledger entry is created
 *   3. Both happen in the same transaction
 *   4. Negative stock is prevented
 *
 * This guarantees:  items.current_stock === SUM(inventory_transactions.quantity)
 */

const db = require('../db/database');

const stockService = {
  /**
   * Record a stock movement.
   * MUST be called inside db.runTransaction().
   *
   * @param {Object}  p
   * @param {number}  p.itemId      Item being moved
   * @param {string}  p.type        OPENING_BALANCE | PURCHASE_RECEIPT | PROD_ISSUE | ...
   * @param {number}  p.qty         Base-unit quantity (+in, −out)
   * @param {number}  p.unitCostCp  Centi-paise per display-unit at time of movement
   * @param {string}  [p.refType]   Source document type
   * @param {number}  [p.refId]     Source document ID
   * @param {string}  [p.notes]     Description
   * @param {number}  [p.userId]    Who did it
   * @returns {{ newBalance: number, txnId: number }}
   */
  move({ itemId, type, qty, unitCostCp, refType, refId, notes, userId }) {
    const item = db.prepare('SELECT current_stock, sku, name FROM items WHERE id = ?').get(itemId);
    if (!item) throw new Error(`Item ${itemId} not found`);

    const newBalance = item.current_stock + qty;
    if (newBalance < 0) {
      throw new Error(
        `Insufficient stock for ${item.sku} (${item.name}): ` +
        `have ${item.current_stock}, need ${Math.abs(qty)}`
      );
    }

    db.prepare('UPDATE items SET current_stock = ? WHERE id = ?').run(newBalance, itemId);

    const result = db.prepare(`
      INSERT INTO inventory_transactions
        (item_id, type, quantity, unit_cost_cp, balance_after,
         reference_type, reference_id, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      itemId, type, qty, unitCostCp || 0, newBalance,
      refType || null, refId || null, notes || '', userId || null
    );

    return { newBalance, txnId: Number(result.lastInsertRowid) };
  },

  /**
   * Verify that items.current_stock matches the ledger sum.
   */
  reconcile(itemId) {
    const item = db.prepare('SELECT current_stock FROM items WHERE id = ?').get(itemId);
    if (!item) throw new Error(`Item ${itemId} not found`);

    const ledger = db.prepare(
      'SELECT COALESCE(SUM(quantity), 0) as total FROM inventory_transactions WHERE item_id = ?'
    ).get(itemId);

    return {
      currentStock: item.current_stock,
      ledgerTotal: ledger.total,
      matches: item.current_stock === ledger.total
    };
  },

  /**
   * Recalculate Weighted-Average Cost after a purchase receipt.
   * Call inside a transaction, AFTER move() has updated stock.
   *
   * WAC = (old_display_qty × old_WAC + new_display_qty × purchase_price)
   *       / total_display_qty
   *
   * @param {number} itemId
   * @param {number} oldStockBase      Stock BEFORE the purchase (base units)
   * @param {number} oldUnitCostCp     Previous WAC (cp / display-unit)
   * @param {number} receivedBase      How much was received (base units)
   * @param {number} purchaseCostCp    Purchase price (cp / display-unit)
   * @returns {number}  New WAC in centi-paise per display-unit
   */
  calculateWAC(itemId, oldStockBase, oldUnitCostCp, receivedBase, purchaseCostCp) {
    const item = db.prepare('SELECT base_per_display FROM items WHERE id = ?').get(itemId);
    const bpd = item.base_per_display;

    const oldQtyD   = oldStockBase / bpd;
    const newQtyD   = receivedBase / bpd;
    const totalQtyD = oldQtyD + newQtyD;

    if (totalQtyD <= 0) return purchaseCostCp;

    const wac = Math.round((oldQtyD * oldUnitCostCp + newQtyD * purchaseCostCp) / totalQtyD);
    db.prepare('UPDATE items SET unit_cost_cp = ? WHERE id = ?').run(wac, itemId);
    return wac;
  },

  /**
   * Calculate material consumption cost in paise.
   * Uses pure integer arithmetic to avoid floating-point errors.
   *
   *   cost_paise = (qty_base × unit_cost_cp) / (base_per_display × 100)
   *
   * Example: Flour 40,000 g × 431,250 cp/kg ÷ (1,000 × 100) = 172,500 paise = ₹1,725.00
   */
  calcConsumptionPaise(qtyBase, unitCostCp, basePerDisplay) {
    return Math.round((qtyBase * unitCostCp) / (basePerDisplay * 100));
  }
};

module.exports = stockService;
