/** Tally export: vouchers built from a real purchase and sale on the demo server. */
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiClient } from '../client';
import { all, endpoints, type Api } from '../endpoints';
import { DemoServer } from '../mock';
import type { Order } from '../types';
import { DEFAULT_LEDGERS, balanced, buildVouchers, nameClashes, toDayBookCsv, toTallyXml, type TallyLedgers } from '../../lib/tally';

const mem = new Map<string, string>();
globalThis.localStorage ??= {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: () => null, length: 0,
} as Storage;

const L: TallyLedgers = { company: 'Demo Company', ...DEFAULT_LEDGERS };

describe('Tally export', () => {
  const server = new DemoServer('tally-test', false);
  let admin: Api;
  let orders: Order[];
  beforeAll(async () => {
    const c = new ApiClient(server.transport, 't:admin');
    await c.login('admin@easyerp.local', 'ChangeMe123!');
    admin = endpoints(c);
    // Volt (Gujarat, IGST): receive everything, record the bill, pay part of it.
    const po = (await admin.orders('PURCHASE', { status: 'APPROVED' })).items.find((o) => o.party.name === 'Volt Electricals')!;
    await admin.orderAction('PURCHASE', po.id, 'receive', { lines: po.lines.map((l) => ({ lineId: l.id, quantity: l.quantity })) });
    await admin.orderAction('PURCHASE', po.id, 'bill', { number: 'VE/2026/77', date: '2026-12-20' });
    await admin.orderAction('PURCHASE', po.id, 'payments', { amount: '500', date: '2026-12-21', reference: 'NEFT 991' });
    // Kumar Builders (Maharashtra, CGST + SGST): deliver, invoice, receive in full.
    const so = (await admin.orders('SALE', { status: 'CONFIRMED' })).items.find((o) => o.party.name === 'Kumar Builders')!;
    await admin.orderAction('SALE', so.id, 'deliver', { lines: so.lines.map((l) => ({ lineId: l.id, quantity: l.quantity })) });
    await admin.orderAction('SALE', so.id, 'invoice', { date: '2026-12-23' });
    await admin.orderAction('SALE', so.id, 'payments', { amount: '342.20', date: '2026-12-24' });
    orders = [...await all((p) => admin.orders('SALE', p)), ...await all((p) => admin.orders('PURCHASE', p))];
  });

  it('makes a balanced voucher for each invoice, bill and payment in the period', () => {
    const v = buildVouchers(orders, L, '2026-12-01', '2026-12-31');
    expect(v.map((x) => [x.date, x.type, x.party.name])).toEqual([
      ['2026-12-20', 'Purchase', 'Volt Electricals'],
      ['2026-12-21', 'Payment', 'Volt Electricals'],
      ['2026-12-23', 'Sales', 'Kumar Builders'],
      ['2026-12-24', 'Receipt', 'Kumar Builders'],
    ]);
    expect(v.every(balanced)).toBe(true);
    const [bill, paid, inv, got] = v;
    // 200 × 1.10 + 500 × 0.80 = 620 + 18% IGST 111.60.
    expect(bill).toMatchObject({ number: expect.stringMatching(/^PO-/), reference: 'VE/2026/77', taxable: 62000, igst: 11160, cgst: 0, total: 73160 });
    expect(bill.entries).toEqual([
      { ledger: 'Volt Electricals', paise: -73160, bill: { name: 'VE/2026/77', type: 'New Ref' } },
      { ledger: 'Purchase', paise: 62000 },
      { ledger: 'Input IGST', paise: 11160 },
    ]);
    expect(paid.entries).toEqual([
      { ledger: 'Volt Electricals', paise: 50000, bill: { name: 'VE/2026/77', type: 'Agst Ref' } },
      { ledger: 'Bank', paise: -50000 },
    ]);
    // 400 × 0.25 + 400 × 0.10 + 10 × 15 = 290 + 18%: CGST 26.10 + SGST 26.10.
    expect(inv).toMatchObject({ number: 'INV-0001', taxable: 29000, cgst: 2610, sgst: 2610, igst: 0, total: 34220 });
    expect(inv.entries.map((e) => [e.ledger, e.paise])).toEqual([['Kumar Builders', 34220], ['Sales', -29000], ['Output CGST', -2610], ['Output SGST', -2610]]);
    expect(got.entries.map((e) => [e.ledger, e.paise])).toEqual([['Bank', 34220], ['Kumar Builders', -34220]]);
    expect(nameClashes(v)).toEqual([]);
  });

  it('keeps the Tally ledger names for the whole company', async () => {
    const fresh = await admin.tallyLedgers();
    expect(fresh).toMatchObject({ company: 'Demo Company', sales: 'Sales', outCgst: 'Output CGST', bank: 'Bank', updatedAt: null, updatedBy: null });
    const ec = new ApiClient(server.transport, 't:employee');
    await ec.login('employee@easyerp.local', 'Demo1234!');
    const emp = endpoints(ec);
    expect((await emp.tallyLedgers()).sales).toBe('Sales');
    await expect(emp.updateTallyLedgers({ sales: 'Local Sales' })).rejects.toMatchObject({ status: 403 });
    await expect(admin.updateTallyLedgers({ sales: '  ' })).rejects.toMatchObject({ status: 400 });
    const saved = await admin.updateTallyLedgers({ sales: ' Sales GST 18% ', bank: 'HDFC Bank', company: 'Demo Co (2026-27)' });
    expect(saved).toMatchObject({ sales: 'Sales GST 18%', bank: 'HDFC Bank', company: 'Demo Co (2026-27)', purchase: 'Purchase', updatedBy: 'System Admin' });
    expect(saved.updatedAt).toBeTruthy();
    expect(await emp.tallyLedgers()).toEqual(saved);
    await admin.updateTallyLedgers({ ...DEFAULT_LEDGERS, company: 'Demo Company' });
  });

  it('keeps to the period and the voucher types asked for', () => {
    expect(buildVouchers(orders, L, '2026-12-22', '2026-12-31').map((x) => x.type)).toEqual(['Sales', 'Receipt']);
    expect(buildVouchers(orders, L, '2026-12-01', '2026-12-31', ['Purchase']).map((x) => x.type)).toEqual(['Purchase']);
    expect(buildVouchers(orders, L, '2027-01-01', '2027-01-31')).toEqual([]);
  });

  it('writes a Tally import file and a day book', async () => {
    const v = buildVouchers(orders, { ...L, sales: 'Sales @ 18% & Co' }, '2026-12-01', '2026-12-31');
    const parties = [...(await admin.parties('SALE')).items, ...(await admin.parties('PURCHASE')).items];
    const xml = toTallyXml(v, { ...L, sales: 'Sales @ 18% & Co' }, { partyLedgers: true, accountLedgers: true }, parties);
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data<\/TALLYREQUEST>/);
    expect(xml).toContain('<SVCURRENTCOMPANY>Demo Company</SVCURRENTCOMPANY>');
    expect(xml.match(/<VOUCHER /g)).toHaveLength(4);
    expect(xml).toContain('<LEDGER NAME="Kumar Builders" ACTION="Create"><NAME.LIST><NAME>Kumar Builders</NAME></NAME.LIST><PARENT>Sundry Debtors</PARENT>');
    expect(xml).toContain('<PARTYGSTIN>27AAKCK9012L1Z8</PARTYGSTIN>');
    expect(xml).toContain('<PARENT>Sundry Creditors</PARENT>');
    expect(xml).toContain('<GSTDUTYHEAD>Integrated Tax</GSTDUTYHEAD>');
    expect(xml).toContain('Sales @ 18% &amp; Co');
    // Tally signs: the customer is debited (negative, deemed positive), sales credited (positive).
    expect(xml).toContain('<LEDGERNAME>Kumar Builders</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>-342.20</AMOUNT><BILLALLOCATIONS.LIST><NAME>INV-0001</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>-342.20</AMOUNT>');
    expect(xml).toContain('<LEDGERNAME>Sales @ 18% &amp; Co</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><ISPARTYLEDGER>No</ISPARTYLEDGER><AMOUNT>290.00</AMOUNT>');
    expect(xml).toContain('<DATE>20261223</DATE>');
    const noMasters = toTallyXml(v, L, { partyLedgers: false, accountLedgers: false });
    expect(noMasters).not.toContain('<LEDGER ');

    const csv = toDayBookCsv(v).split('\r\n');
    expect(csv[0]).toBe('Date,Voucher type,Number,Reference,Party,GSTIN,State,Taxable,CGST,SGST,IGST,Total,Narration');
    expect(csv[3]).toMatch(/^2026-12-23,Sales,INV-0001,SO-\d+,Kumar Builders,27AAKCK9012L1Z8,Maharashtra,290.00,26.10,26.10,0.00,342.20,/);
  });
});

/** Hand-made orders for the cases the demo seed doesn't reach. */
function order(o: Partial<Order> & Pick<Order, 'kind' | 'number'>): Order {
  return {
    id: o.number, status: 'CLOSED', party: { id: 'p', name: 'Party', state: 'Maharashtra', gstin: null }, warehouse: { id: 'w', code: 'MAIN', name: 'Main' },
    orderDate: '2026-12-01', notes: null, lines: [], subtotal: '0', tax: '0', total: '0', taxSplit: 'INTRA', needsApproval: false, changePending: false,
    document: null, payments: [], paid: '0', paymentStatus: null, history: [], createdBy: { id: 'u', firstName: 'A', lastName: 'B' }, createdAt: '', updatedAt: '',
    ...o,
  } as Order;
}

describe('Tally export edge cases', () => {
  const doc = (number: string, subtotal: string, tax: string, total: string, date = '2026-12-10') => ({ number, date, subtotal, tax, total });
  const pay = (amount: string, date: string, reference: string | null = null) => ({ id: amount + date, amount, date, reference, createdAt: '' });

  it('splits odd paise of GST, adds a round-off line, and every voucher still balances', () => {
    const v = buildVouchers([
      order({ kind: 'SALE', number: 'SO-1', document: doc('INV-1', '100.00', '0.01', '100.01') }),
      order({ kind: 'SALE', number: 'SO-2', document: doc('INV-2', '99.50', '17.91', '117.00') }),
      order({ kind: 'PURCHASE', number: 'PO-1', taxSplit: 'INTER', document: doc('B-1', '10.10', '1.82', '12.00') }),
    ], L, '2026-12-01', '2026-12-31');
    expect(v.every(balanced)).toBe(true);
    expect(v.find((x) => x.number === 'INV-1')).toMatchObject({ cgst: 1, sgst: 0 });
    expect(v.find((x) => x.number === 'INV-2')!.entries.at(-1)).toEqual({ ledger: 'Round Off', paise: 41 }); // 117.00 − 99.50 − 17.91 = −0.41: the shortfall is debited
    expect(v.find((x) => x.number === 'PO-1')!.entries.at(-1)).toEqual({ ledger: 'Round Off', paise: 8 });
  });

  it('skips cancelled orders, keeps part payments apart, and puts a payment with no bill on account', () => {
    const v = buildVouchers([
      order({ kind: 'SALE', number: 'SO-X', status: 'CANCELLED', document: doc('INV-X', '1', '0', '1') }),
      order({ kind: 'SALE', number: 'SO-3', document: doc('INV-3', '1000.00', '180.00', '1180.00'), payments: [pay('500', '2026-12-11', 'UPI 1'), pay('680', '2027-01-02')] }),
      order({ kind: 'PURCHASE', number: 'PO-2', status: 'APPROVED', payments: [pay('250', '2026-12-12T10:00:00.000Z')] }),
    ], L, '2026-12-01', '2026-12-31');
    expect(v.map((x) => [x.type, x.number, x.total])).toEqual([['Sales', 'INV-3', 118000], ['Receipt', 'SO-3/1', 50000], ['Payment', 'PO-2/1', 25000]]);
    expect(v[1].entries[1].bill).toEqual({ name: 'INV-3', type: 'Agst Ref' });
    expect(v[2].entries[0].bill).toEqual({ name: 'PO-2', type: 'On Account' });
    expect(v[2].date).toBe('2026-12-12');
  });

  it('writes well-formed XML whatever the names hold, and flags a party that is both customer and vendor', () => {
    const odd = { id: 'p', name: 'R&D "Steel" <Works> \u2019s', state: 'Gujarat', gstin: null };
    const v = buildVouchers([
      order({ kind: 'SALE', number: 'SO-4', party: odd, taxSplit: 'INTER', document: doc('INV/4&5', '10.00', '1.80', '11.80') }),
      order({ kind: 'PURCHASE', number: 'PO-3', party: odd, document: doc('B<1>', '5.00', '0.90', '5.90') }),
    ], { ...L, company: 'A & B "Co"' }, '2026-12-01', '2026-12-31');
    expect(nameClashes(v)).toEqual([odd.name]);
    const xml = toTallyXml(v, { ...L, company: 'A & B "Co"' }, { partyLedgers: true, accountLedgers: true });
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
    expect(xml).toContain('<GSTREGISTRATIONTYPE>Unregistered</GSTREGISTRATIONTYPE>');
    expect(xml).not.toContain('<PARTYGSTIN>');
    expect(xml).toContain('R&amp;D &quot;Steel&quot; &lt;Works&gt; \u2019s');
    expect(toDayBookCsv(v)).toContain('"R&D ""Steel"" <Works> \u2019s"');
  });
});
