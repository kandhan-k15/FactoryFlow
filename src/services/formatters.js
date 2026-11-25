/**
 * Display Formatting Utilities (src/services/formatters.js)
 * ---------------------------------------------------------
 * Converts internal integer values to human-readable display formats.
 *
 * Internal storage:
 *   Money      →  centi-paise  (1 ₹ = 10,000 cp)   or   paise  (1 ₹ = 100 p)
 *   Quantities →  base units   (g, mL, pcs, pkts)
 */

const fmt = {
  /** centi-paise → rupees number:  431250 → 43.125 */
  cpToRupees(cp) { return cp / 10000; },

  /** paise → rupees number:  787500 → 7875 */
  paiseToRupees(paise) { return Number((paise / 100).toFixed(2)); },

  /** base → display:  40000 g (bpd=1000) → 40 kg */
  toDisplay(baseQty, basePerDisplay) { return baseQty / basePerDisplay; },

  /** display → base:  40 kg (bpd=1000) → 40000 g */
  toBase(displayQty, basePerDisplay) { return Math.round(displayQty * basePerDisplay); },

  /** basis-points → percentage string:  500 → "5.00%" */
  bpToPercent(bp) { return (bp / 100).toFixed(2) + '%'; },

  /** Generate a document number:  ('SO', 'sales_orders') → 'SO-2026-001' */
  generateDocNumber(prefix, table, db) {
    const year = new Date().getFullYear();
    const count = db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get().c;
    return `${prefix}-${year}-${String(count + 1).padStart(3, '0')}`;
  },

  /** GST calculation for a subtotal in paise */
  calculateGST(subtotalPaise, sellerState, buyerState, gstRateBp) {
    if (sellerState === buyerState) {
      const halfBp = gstRateBp / 2;
      const cgst = Math.round(subtotalPaise * halfBp / 10000);
      const sgst = cgst;
      return { taxType: 'CGST_SGST', cgst, sgst, igst: 0, totalTax: cgst + sgst };
    }
    const igst = Math.round(subtotalPaise * gstRateBp / 10000);
    return { taxType: 'IGST', cgst: 0, sgst: 0, igst, totalTax: igst };
  }
};

module.exports = fmt;
