import { describe, expect, it } from 'vitest';
import {
  ACCOUNTS, balances, billPurchaseOrder, createPurchaseOrder, createSalesOrder, deliverSalesOrder, ErpError,
  invoiceSalesOrder, onHand, recordReceipt, receivePurchaseOrder, setLockDate, taxTotals, validateGstin,
} from '../engine';
import { amountInWords, round2 } from '../format';
import { buildTenant, TENANT_SEEDS } from '../seed';

describe('GST', () => {
  it('splits intra-state tax into CGST and SGST', () => {
    const t = taxTotals([{ itemId: 'x', qty: 10, rate: 100, gstRate: 18 }], true);
    expect(t).toEqual({ taxable: 1000, cgst: 90, sgst: 90, igst: 0, total: 1180 });
  });
  it('charges IGST inter-state', () => {
    const t = taxTotals([{ itemId: 'x', qty: 3, rate: 33.33, gstRate: 12 }], false);
    expect(t.igst).toBe(12);
    expect(t.total).toBe(111.99);
  });
  it('validates GSTIN format and state code', () => {
    expect(validateGstin('27AABCS1234F1Z5', 'Maharashtra')).toBeNull();
    expect(validateGstin('27AABCS1234F1Z5', 'Gujarat')).toMatch(/does not match/);
    expect(validateGstin('BAD')).toMatch(/15 characters/);
  });
  it('writes amounts in Indian words', () => {
    expect(amountInWords(1234567.5)).toBe('Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven Rupees and Fifty Paise Only');
  });
});

describe.each(TENANT_SEEDS.map((t) => t.tenantId))('seeded tenant %s', (id) => {
  const s = buildTenant(id);
  it('has balanced books', () => {
    const b = balances(s);
    expect(round2(Object.values(b).reduce((a, x) => a + x, 0)) + 0).toBe(0);
    for (const j of s.journals) expect(round2(j.lines.reduce((a, l) => a + l.dr - l.cr, 0)) + 0).toBe(0);
  });
  it('never holds negative stock', () => {
    for (const it of s.items) for (const w of s.warehouses) expect(onHand(s, it.id, w.id)).toBeGreaterThanOrEqual(0);
  });
  it('ties receivables to open invoices', () => {
    const open = round2(s.invoices.reduce((a, i) => a + i.total - i.paid, 0));
    expect(balances(s)['Accounts Receivable']).toBeCloseTo(open, 2);
  });
  it('uses only known accounts', () => {
    const names = new Set(ACCOUNTS.map((a) => a.name));
    for (const j of s.journals) for (const l of j.lines) expect(names.has(l.account)).toBe(true);
  });
});

describe('order to cash and procure to pay', () => {
  it('runs end to end and respects the period lock', () => {
    const s = buildTenant('shree-metal');
    s.approvalRules = [];
    const date = '2099-01-10';
    const po = createPurchaseOrder(s, { date, vendorId: 'v1', warehouseId: 'wh2', lines: [{ itemId: 'it1', qty: 100, rate: 60, gstRate: 18 }], notes: '', custom: {} }, false);
    expect(po.status).toBe('Approved');
    receivePurchaseOrder(s, po.id, date, 'B1');
    expect(onHand(s, 'it1', 'wh2')).toBe(100);
    const bill = billPurchaseOrder(s, po.id, 'VB1', 6000, date);
    expect(bill.matched).toBe(true);
    const so = createSalesOrder(s, { date, customerId: 'c3', warehouseId: 'wh2', lines: [{ itemId: 'it1', qty: 40, rate: 80, gstRate: 18 }], notes: '', custom: {} }, false);
    deliverSalesOrder(s, so.id, date);
    const inv = invoiceSalesOrder(s, so.id, date);
    expect(inv.igst).toBe(576); // Gujarat customer, Maharashtra seller
    recordReceipt(s, inv.id, inv.total, 'Bank', date);
    expect(s.invoices[0].paid).toBe(inv.total);
    setLockDate(s, '2099-01-31');
    expect(() => createSalesOrder(s, { date, customerId: 'c1', warehouseId: 'wh2', lines: [{ itemId: 'it1', qty: 999, rate: 1, gstRate: 18 }], notes: '', custom: {} }, false))
      .not.toThrow();
    const so2 = s.salesOrders[0];
    expect(() => deliverSalesOrder(s, so2.id, '2099-01-20')).toThrow(ErpError);
  });
  it('blocks actions outside the role', () => {
    const s = buildTenant('shree-metal');
    s.currentUserId = 'u4'; // Store
    expect(() => createSalesOrder(s, { date: '2099-01-01', customerId: 'c1', warehouseId: 'wh1', lines: [{ itemId: 'it1', qty: 1, rate: 1, gstRate: 18 }], notes: '', custom: {} }, false)).toThrow(/not allowed/);
  });
});
