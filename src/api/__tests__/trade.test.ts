/** Purchase and sales on the in-browser demo server (the backend doesn't serve these yet). */
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiClient, ApiError } from '../client';
import { endpoints, type Api } from '../endpoints';
import { DemoServer } from '../mock';

const mem = new Map<string, string>();
globalThis.localStorage ??= {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: () => null, length: 0,
} as Storage;

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try { await p; } catch (e) { if (e instanceof ApiError) return e; throw e; }
  throw new Error('expected the call to fail');
}

describe('purchase and sales (demo)', () => {
  const server = new DemoServer('trade-test', false);
  const signIn = async (email: string, password: string) => {
    const c = new ApiClient(server.transport, `t:${email}`);
    await c.login(email, password);
    return endpoints(c);
  };
  let admin: Api;
  let emp: Api;
  beforeAll(async () => {
    admin = await signIn('admin@easyerp.local', 'ChangeMe123!');
    emp = await signIn('employee@easyerp.local', 'Demo1234!');
  });
  const onHand = async (api: Api, sku: string, wh = 'MAIN') => {
    const p = (await api.products({ search: sku })).items[0];
    return (await api.product(p.id)).stock.find((s) => s.warehouse.code === wh)?.quantity ?? '0';
  };

  it('seeds vendors, customers and orders for the demo company', async () => {
    expect((await admin.parties('PURCHASE')).items.map((p) => p.name)).toContain('Volt Electricals');
    expect((await admin.parties('SALE')).items.map((p) => p.name)).toContain('Kumar Builders');
    const pos = (await admin.orders('PURCHASE')).items;
    expect(pos.map((o) => o.status).sort()).toEqual(['APPROVED', 'DRAFT', 'PENDING_APPROVAL']);
    expect(await admin.tradeSettings()).toEqual({ approvalLimit: '5000', gstState: 'Maharashtra' });
    expect((await admin.me()).company?.enabledModules).toEqual(['inventory', 'purchase', 'sales', 'production']);
  });

  it('checks mobile numbers: required for customers, valid when given', async () => {
    const base = { state: 'Maharashtra' as const };
    const none = await failure(admin.createParty('SALE', { ...base, name: 'No phone' }));
    expect(none.fieldErrors.phone).toEqual(['A mobile number is required for customers']);
    const empty = await failure(admin.createParty('SALE', { ...base, name: 'Empty phone', phone: '' }));
    expect(empty.fieldErrors.phone).toEqual(['A mobile number is required for customers']);
    const MSG = ['Enter a valid mobile number for the chosen country, e.g. +91 98765 43210'];
    // Too short, an Indian landline, a non-mobile start, a UK number without its mobile prefix, junk.
    for (const bad of ['12345', '+91 22 2345 6789', '5876543210', '+44 20 7946 0958', 'call me']) {
      expect((await failure(admin.createParty('SALE', { ...base, name: `Bad ${bad}`, phone: bad }))).fieldErrors.phone).toEqual(MSG);
    }
    const ok: [string, string][] = [
      ['9876543210', '+91 98765 43210'], ['+91-98765-43210', '+91 98765 43210'], ['09876543210', '+91 98765 43210'],
      ['+44 7911 123456', '+44 7911 123456'], ['+1 (415) 555-2671', '+1 415 555 2671'], ['+971 50 123 4567', '+971 50 123 4567'],
    ];
    for (const [i, [raw, stored]] of ok.entries()) {
      expect((await admin.createParty('SALE', { ...base, name: `Good ${i}`, phone: raw })).phone).toBe(stored);
    }
    expect((await admin.createParty('PURCHASE', { ...base, name: 'Vendor without phone' })).phone).toBeNull();
    expect((await failure(admin.createParty('PURCHASE', { ...base, name: 'Vendor bad phone', phone: '12' }))).status).toBe(400);
  });

  it('lets the platform owner switch purchase and sales on per company, only with inventory', async () => {
    const owner = await signIn('owner@easyerp.local', 'Owner1234!');
    const admin = { email: `a${Date.now()}@x.io`, password: 'Abcdefg1', firstName: 'A', lastName: 'B' };
    const bad = await failure(owner.createCompany({ code: 'NOINV', name: 'No inventory', enabledModules: ['sales'], admin }));
    expect(bad.fieldErrors.enabledModules).toEqual(['Purchase, Sales and Production need the Inventory module']);
    const c = await owner.createCompany({ code: 'SELLS', name: 'Sells only', enabledModules: ['inventory', 'sales'], admin });
    const them = await signIn(admin.email, admin.password);
    expect((await them.parties('SALE')).total).toBe(0);
    expect((await failure(them.orders('PURCHASE'))).message).toBe('The purchase module is not enabled for your company');
    await owner.updateCompany(c.id, { enabledModules: ['inventory', 'sales', 'purchase'] });
    expect((await them.orders('PURCHASE')).total).toBe(0);
  });

  it('runs a purchase order from approval to payment, adding stock on receipt', async () => {
    const pending = (await emp.orders('PURCHASE', { status: 'PENDING_APPROVAL' })).items[0];
    expect(pending.needsApproval).toBe(true);
    expect((await failure(emp.orderAction('PURCHASE', pending.id, 'approve'))).status).toBe(403);
    expect((await failure(emp.orderAction('PURCHASE', pending.id, 'receive', { lines: [{ lineId: pending.lines[0].id, quantity: '1' }] }))).status).toBe(409);
    const approved = await admin.orderAction('PURCHASE', pending.id, 'approve', { note: 'ok' });
    expect(approved.status).toBe('APPROVED');

    const before = Number(await onHand(admin, 'WASH-M8'));
    const [washers, bolts] = approved.lines;
    const over = await failure(emp.orderAction('PURCHASE', approved.id, 'receive', { lines: [{ lineId: washers.id, quantity: '50001' }] }));
    expect(over.message).toMatch(/only 50000 pcs left/);
    const part = await emp.orderAction('PURCHASE', approved.id, 'receive', { lines: [{ lineId: washers.id, quantity: '30000' }] });
    expect(part.status).toBe('PARTIALLY_RECEIVED');
    expect(Number(await onHand(admin, 'WASH-M8'))).toBe(before + 30000);
    const mv = (await admin.movements({ type: 'RECEIPT' })).items[0];
    expect(mv).toMatchObject({ reference: approved.number, quantity: '30000' });

    expect((await failure(emp.orderAction('PURCHASE', approved.id, 'bill', { number: 'B-1', date: '2026-12-20' }))).status).toBe(403);
    const billed = await admin.orderAction('PURCHASE', approved.id, 'bill', { number: 'SF/2026/118', date: '2026-12-20' });
    // 30,000 × ₹0.02 = ₹600 + 18% GST; the bolts weren't received, so they aren't billed.
    expect(billed).toMatchObject({ status: 'CLOSED', paymentStatus: 'UNPAID', document: { number: 'SF/2026/118', subtotal: '600.00', tax: '108.00', total: '708.00' } });
    expect(bolts.done).toBe('0');
    expect((await failure(admin.orderAction('PURCHASE', approved.id, 'payments', { amount: '709', date: '2026-12-21' }))).message).toMatch(/Only ₹708.00 is due/);
    const half = await admin.orderAction('PURCHASE', approved.id, 'payments', { amount: '400', date: '2026-12-21', reference: 'UPI 123' });
    expect(half.paymentStatus).toBe('PARTLY_PAID');
    expect((await admin.orderAction('PURCHASE', approved.id, 'payments', { amount: '308', date: '2026-12-22' })).paymentStatus).toBe('PAID');
  });

  it('auto-approves small orders and validates lines', async () => {
    const vendor = (await admin.parties('PURCHASE', { search: 'Volt' })).items[0];
    const wh = (await admin.warehouses({ search: 'MAIN' })).items[0];
    const sw = (await admin.products({ search: 'SW-1G' })).items[0];
    const bad = await failure(emp.createOrder('PURCHASE', { partyId: vendor.id, warehouseId: wh.id, orderDate: '2026-12-23', lines: [{ productId: sw.id, quantity: '0', unitPrice: '1', taxRate: '7' }] }));
    expect(Object.keys(bad.fieldErrors).sort()).toEqual(['lines.0.quantity', 'lines.0.taxRate']);
    const o = await emp.createOrder('PURCHASE', { partyId: vendor.id, warehouseId: wh.id, orderDate: '2026-12-23', lines: [{ productId: sw.id, quantity: '10', unitPrice: '1.10', taxRate: '18' }] });
    expect(o).toMatchObject({ status: 'DRAFT', taxSplit: 'INTER', needsApproval: false, total: '12.98' });
    expect((await emp.orderAction('PURCHASE', o.id, 'submit')).status).toBe('APPROVED');
  });

  it('runs a sale from quote to invoice, refusing to deliver more than is in stock', async () => {
    const quote = (await emp.orders('SALE', { status: 'QUOTE' })).items[0];
    expect(quote.taxSplit).toBe('INTER');
    const confirmed = await emp.orderAction('SALE', quote.id, 'confirm');
    const helmets = confirmed.lines.find((l) => l.product.sku === 'HELMET-Y')!;
    const gloves = confirmed.lines.find((l) => l.product.sku === 'GLOVE-L')!;
    const short = await failure(emp.orderAction('SALE', quote.id, 'deliver', { lines: [{ lineId: gloves.id, quantity: '50' }, { lineId: helmets.id, quantity: '20' }] }));
    expect([short.status, short.message]).toEqual([409, 'Not enough HELMET-Y in Main Warehouse: 0 pcs available, 20 requested.']);
    expect(await onHand(admin, 'GLOVE-L')).toBe('78'); // the failed request changed nothing
    const part = await emp.orderAction('SALE', quote.id, 'deliver', { lines: [{ lineId: gloves.id, quantity: '50' }] });
    expect(part.status).toBe('PARTIALLY_DELIVERED');
    expect(await onHand(admin, 'GLOVE-L')).toBe('28');
    expect((await failure(admin.orderAction('SALE', quote.id, 'cancel'))).status).toBe(409);
    const inv = await admin.orderAction('SALE', quote.id, 'invoice', { date: '2026-12-23' });
    // 50 × ₹3.00 = ₹150 + 12% GST.
    expect(inv.document).toMatchObject({ number: 'INV-0001', subtotal: '150.00', tax: '18.00', total: '168.00' });
  });

  it('says where a short item is, and can deliver from another warehouse', async () => {
    const east = (await admin.warehouses({ search: 'EAST' })).items[0];
    const main = (await admin.warehouses({ search: 'MAIN' })).items[0];
    const helmet = (await admin.products({ search: 'HELMET-Y' })).items[0];
    await admin.createMovement({ type: 'RECEIPT', productId: helmet.id, warehouseId: east.id, quantity: '100', reference: 'Stock Movement Request', note: 'Stock Movement Request' });
    const customer = (await admin.parties('SALE')).items.find((p) => p.name === 'Kumar Builders')!;
    const so = await emp.createOrder('SALE', { partyId: customer.id, warehouseId: main.id, orderDate: '2026-12-24', lines: [{ productId: helmet.id, quantity: '20', unitPrice: '7.50', taxRate: '18' }] });
    await emp.orderAction('SALE', so.id, 'confirm');
    const line = so.lines[0];
    const short = await failure(emp.orderAction('SALE', so.id, 'deliver', { lines: [{ lineId: line.id, quantity: '20' }] }));
    expect(short.message).toBe('Not enough HELMET-Y in Main Warehouse: 0 pcs available, 20 requested. There is 100 pcs in East Depot: deliver from there, or transfer it first.');
    expect(short.friendly).toBe(short.message);
    const done = await emp.orderAction('SALE', so.id, 'deliver', { warehouseId: east.id, lines: [{ lineId: line.id, quantity: '20' }] });
    expect(done.status).toBe('DELIVERED');
    expect(done.history.map((h) => h.action)).toContain('Goods delivered: HELMET-Y 20 pcs from East Depot');
    expect(await onHand(admin, 'HELMET-Y', 'EAST')).toBe('80');
    expect(done.lines[0].sources).toEqual([{ warehouse: { id: east.id, code: 'EAST', name: 'East Depot' }, quantity: '20' }]);
  });

  it('changes a confirmed sale: more items, never below what has left, logged with the reason', async () => {
    const main = (await admin.warehouses({ search: 'MAIN' })).items[0];
    const [bolt, nut] = await Promise.all(['BOLT-M8', 'NUT-M8'].map(async (k) => (await admin.products({ search: k })).items[0]));
    const customer = (await admin.parties('SALE')).items.find((p) => p.name === 'Kumar Builders')!;
    const so = await emp.createOrder('SALE', { partyId: customer.id, warehouseId: main.id, orderDate: '2026-12-24', lines: [{ productId: bolt.id, quantity: '200', unitPrice: '0.25', taxRate: '18' }] });
    // A quote is edited, not changed.
    expect((await failure(emp.orderAction('SALE', so.id, 'change', { reason: 'x', lines: [] }))).status).toBe(409);
    await emp.orderAction('SALE', so.id, 'confirm');
    const line = so.lines[0];
    expect((await failure(emp.orderAction('SALE', so.id, 'change', { lines: [{ id: line.id, productId: bolt.id, quantity: '300', unitPrice: '0.25', taxRate: '18' }] }))).fieldErrors.reason).toBeTruthy();
    await emp.orderAction('SALE', so.id, 'deliver', { lines: [{ lineId: line.id, quantity: '150' }] });
    const tooLow = await failure(emp.orderAction('SALE', so.id, 'change', { reason: 'fewer', lines: [{ id: line.id, productId: bolt.id, quantity: '100', unitPrice: '0.25', taxRate: '18' }] }));
    expect(tooLow.fieldErrors['lines.0.quantity']).toEqual(['At least 150: that many are already delivered']);
    const removed = await failure(emp.orderAction('SALE', so.id, 'change', { reason: 'swap', lines: [{ productId: nut.id, quantity: '10', unitPrice: '0.10', taxRate: '18' }] }));
    expect(removed.fieldErrors.lines).toEqual(['BOLT-M8 can\'t be removed: 150 pcs already delivered']);
    const changed = await emp.orderAction('SALE', so.id, 'change', { reason: 'Customer called for more', lines: [
      { id: line.id, productId: bolt.id, quantity: '300', unitPrice: '0.25', taxRate: '18' },
      { productId: nut.id, quantity: '100', unitPrice: '0.10', taxRate: '18' },
    ] });
    expect(changed).toMatchObject({ status: 'PARTIALLY_DELIVERED', total: '100.30' });
    expect(changed.lines.map((l) => [l.product.sku, l.quantity, l.done])).toEqual([['BOLT-M8', '300', '150'], ['NUT-M8', '100', '0']]);
    expect(changed.history.at(-1)).toMatchObject({ action: 'Order changed: BOLT-M8 200 → 300 pcs, added NUT-M8 100 pcs; total ₹59.00 → ₹100.30', note: 'Customer called for more' });
    await admin.orderAction('SALE', so.id, 'invoice', { date: '2026-12-24' });
    expect((await failure(emp.orderAction('SALE', so.id, 'change', { reason: 'late', lines: [] }))).message).toMatch(/invoice is raised/);
  });

  it('sends a purchase change over the limit back for approval, and a rejection puts it back', async () => {
    const po = (await admin.orders('PURCHASE', { status: 'APPROVED' })).items.find((o) => o.number === 'PO-0001')!; // ₹731.60
    const lines = po.lines.map((l) => ({ id: l.id, productId: l.product.id, quantity: l.quantity, unitPrice: l.unitPrice, taxRate: l.taxRate }));
    const big = await emp.orderAction('PURCHASE', po.id, 'change', { reason: 'Bigger job', lines: [{ ...lines[0], quantity: '6000' }, lines[1]] });
    expect([big.status, big.changePending]).toEqual(['PENDING_APPROVAL', true]);
    expect((await failure(emp.orderAction('PURCHASE', po.id, 'receive', { lines: [{ lineId: lines[0].id, quantity: '1' }] }))).status).toBe(409);
    const back = await admin.orderAction('PURCHASE', po.id, 'reject', { note: 'Too many' });
    expect([back.status, back.changePending, back.total, back.lines[0].quantity]).toEqual(['APPROVED', false, '731.60', '200']);
    // Again, approved this time.
    await emp.orderAction('PURCHASE', po.id, 'change', { reason: 'Bigger job', lines: [{ ...lines[0], quantity: '6000' }, lines[1]] });
    const ok = await admin.orderAction('PURCHASE', po.id, 'approve');
    expect([ok.status, ok.changePending, ok.lines[0].quantity]).toEqual(['APPROVED', false, '6000']);
    // A manager's own change doesn't need a second approval.
    const mine = await admin.orderAction('PURCHASE', po.id, 'change', { reason: 'Even more', lines: [{ ...lines[0], quantity: '7000' }, lines[1]] });
    expect(mine.status).toBe('APPROVED');
  });
});
