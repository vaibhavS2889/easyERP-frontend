/** Data import from the client's own sheet: column guessing, cleaning, and import-again-to-update, on the demo server. */
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiClient } from '../client';
import { all, endpoints, type Api } from '../endpoints';
import { DemoServer } from '../mock';
import {
  buildPlan, cleanNumber, cleanState, cleanUnit, counts, dataRows, errorsCsv, findHeaderRow, guessMapping, mappingToRemember, parseCsv, pickSheet,
  type Existing, type Grid, type PlanRow,
} from '../../lib/importer';

const mem = new Map<string, string>();
globalThis.localStorage ??= {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: () => null, length: 0,
} as Storage;

// An item master as a client might keep it: a title row, their own headers, Indian number formats, odd units.
const ITEMS: Grid = [
  ['Shree Steel Works — Item Master 2026-27'],
  [],
  ['Sr', 'Part No', 'Item Description', 'UOM', 'Stock Group', 'Purchase Rate', 'Selling Price', 'Min Stock'],
  [1, 'IMP-BRK 01', 'Bracket 40x40', 'Nos', 'Brackets', '₹ 1,250.50', 1500, 25],
  [2, 'imp-rod-12', 'Rod 12mm', 'KGS', 'Raw', 80, '95', ''],
  [3, 'IMP-PLT-3', 'Plate 3mm', 'Mtrs', 'Raw', 'abc', 200, 5],
  [4, '', 'No code here', 'Nos', '', 10, 12, 1],
  [5, 'IMP-ROD-12', 'Rod 12mm again', 'Kg', 'Raw', 80, 95, 0],
  [],
];

async function apply(api: Api, plan: PlanRow[], target: 'products' | 'customers' | 'stock') {
  for (const r of plan.filter((x) => x.action === 'create' || x.action === 'update')) {
    const d = r.data;
    const body = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined));
    if (target === 'products') {
      if (r.action === 'update') { delete body.sku; await api.updateProduct(r.id!, body); } else await api.createProduct(body as never);
    } else if (target === 'customers') {
      if (r.action === 'update') await api.updateParty('SALE', r.id!, body); else await api.createParty('SALE', body as never);
    } else await api.createMovement({ type: 'ADJUSTMENT', productId: d.productId!, warehouseId: d.warehouseId!, countedQuantity: d.quantity!, note: 'Opening stock' });
  }
}

describe('Import data', () => {
  const server = new DemoServer('import-test', false);
  let admin: Api;
  beforeAll(async () => {
    const c = new ApiClient(server.transport, 'i:admin');
    await c.login('admin@easyerp.local', 'ChangeMe123!');
    admin = endpoints(c);
  });

  it('cleans the values people usually type', () => {
    expect(['Nos', 'PCS', 'Kgs', 'Mtr', 'ltrs', 'Set', 'Bundle'].map(cleanUnit)).toEqual(['pcs', 'pcs', 'kg', 'm', 'l', 'set', 'bundle']);
    expect(['MH', 'maharashtra', '27-Maharashtra', 'Tamilnadu', 'Tamil Nadu', 'Orissa', 'Narnia'].map(cleanState))
      .toEqual(['Maharashtra', 'Maharashtra', 'Maharashtra', null, 'Tamil Nadu', 'Odisha', null]);
    expect([cleanNumber('₹ 1,23,456.50', 2), cleanNumber('Rs. 99', 2), cleanNumber(12.3456789, 3), cleanNumber('12 kg', 3), cleanNumber('', 2)])
      .toEqual(['123456.5', '99', '12.346', null, null]);
  });

  it('finds the header row and the columns from the client’s own names', () => {
    const h = findHeaderRow(ITEMS, 'products');
    expect(h).toBe(2);
    const m = guessMapping(ITEMS[h].map(String), 'products');
    expect(m).toMatchObject({ sku: 1, name: 2, unit: 3, category: 4, costPrice: 5, salePrice: 6, reorderLevel: 7, description: -1 });
    // A choice the user made is remembered by the header text, ahead of the usual names.
    const remembered = mappingToRemember(['Code', 'Old code', 'Name'], { sku: 1, name: 2 });
    expect(guessMapping(['Code', 'Old code', 'Name'], 'products', remembered)).toMatchObject({ sku: 1, name: 2 });
    expect(guessMapping(['Code', 'Old code', 'Name'], 'products')).toMatchObject({ sku: 0, name: 2 });
    // In a workbook, the sheet named like what is imported wins; otherwise the one whose headers fit best.
    const sheets = [{ sheet: 'Summary', data: [['Total', 5]] }, { sheet: 'Sundry Debtors', data: [['Party Name', 'GSTIN']] }];
    expect(pickSheet(sheets, 'customers')).toBe(1);
    expect(pickSheet([{ sheet: 'A', data: [['x']] }, { sheet: 'B', data: [['Party', 'GST No', 'Mobile']] }], 'vendors')).toBe(1);
  });

  it('imports items, then the same file again changes only what changed', async () => {
    const h = findHeaderRow(ITEMS, 'products');
    const m = guessMapping(ITEMS[h].map(String), 'products');
    const existing = async (): Promise<Existing> => ({ products: await all((q) => admin.products(q), 1000) });
    const plan = buildPlan('products', dataRows(ITEMS, h), m, await existing());
    expect(counts(plan)).toEqual({ create: 2, update: 0, same: 0, error: 3 });
    const byLine = (n: number) => plan.find((r) => r.line === n)!;
    expect(byLine(4)).toMatchObject({ action: 'create', data: { sku: 'IMP-BRK-01', unit: 'pcs', costPrice: '1250.5', salePrice: '1500', reorderLevel: '25' } });
    expect(byLine(4).notes).toContain('Item code (SKU) "IMP-BRK 01" becomes IMP-BRK-01');
    expect(byLine(5).data).toMatchObject({ sku: 'IMP-ROD-12', unit: 'kg', reorderLevel: '0' });
    expect(byLine(6).errors).toEqual(['Purchase Rate "abc" isn\'t a number'.replace('Purchase Rate', 'Cost price')]);
    expect(byLine(7).errors).toEqual(['Item code (SKU) is empty']);
    expect(byLine(8).errors).toEqual(['Same item code as row 5']);
    await apply(admin, plan, 'products');

    // The client fixes row 6, changes a rate, and uploads the same sheet again.
    const next = ITEMS.map((r) => [...r]);
    next[5][5] = 210; // plate cost
    next[4][6] = 99; // rod sale price
    next.splice(6, 2); // the two bad rows gone
    const again = buildPlan('products', dataRows(next, h), m, await existing());
    expect(counts(again)).toEqual({ create: 1, update: 1, same: 1, error: 0 });
    expect(again.find((r) => r.action === 'update')).toMatchObject({ label: 'IMP-ROD-12 · Rod 12mm', changes: [{ field: 'Sale price', from: '95', to: '99' }] });
    expect(buildPlan('products', dataRows(next, h), m, await existing(), { createOnly: true }).filter((r) => r.action === 'update')).toEqual([]);
    await apply(admin, again, 'products');
    expect((await admin.products({ search: 'IMP-' })).items.map((p) => p.sku).sort()).toEqual(['IMP-BRK-01', 'IMP-PLT-3', 'IMP-ROD-12']);
    expect(counts(buildPlan('products', dataRows(next, h), m, await existing()))).toEqual({ create: 0, update: 0, same: 3, error: 0 });
  });

  it('imports customers from a Tally-style CSV, with the state taken from the GSTIN', async () => {
    const csv = '\ufeffParticulars;GSTIN/UIN;State Name;Contact No\r\n'
      + 'Patil Engineering;27AAACP1234A1Z5;;98200 12345\r\n'
      + '"Rao & Sons, Pune";;MH;+91 9822012345\r\n'
      + 'No Phone Traders;29AAACN1234B1Z1;Karnataka;\r\n'
      + 'Bad GST Co;27ABC;MH;9822000000\r\n';
    const grid = parseCsv(csv);
    expect(grid[2][0]).toBe('Rao & Sons, Pune');
    const m = guessMapping(grid[0].map(String), 'customers');
    expect(m).toMatchObject({ name: 0, gstin: 1, state: 2, phone: 3, email: -1 });
    const existing = async (): Promise<Existing> => ({ parties: await all((q) => admin.parties('SALE', q), 1000) });
    const plan = buildPlan('customers', dataRows(grid, 0), m, await existing());
    expect(plan.map((r) => r.action)).toEqual(['create', 'create', 'error', 'error']);
    expect(plan[0].data).toMatchObject({ state: 'Maharashtra', phone: '+91 98200 12345' });
    expect(plan[0].notes).toContain('State taken from the GSTIN: Maharashtra');
    expect(plan[2].errors).toEqual(['Mobile is empty']);
    expect(plan[3].errors[0]).toMatch(/^GSTIN "27ABC" isn't 15 characters/);
    await apply(admin, plan, 'customers');
    // Again, with a new mobile for Rao & Sons: matched by name (no GSTIN), only the mobile changes.
    const again = buildPlan('customers', dataRows(parseCsv(csv.replace('+91 9822012345', '9822099999')), 0), m, await existing());
    expect(again.slice(0, 2).map((r) => r.action)).toEqual(['same', 'update']);
    expect(again[1].changes).toEqual([{ field: 'Mobile', from: '+91 98220 12345', to: '+91 98220 99999' }]);
  });

  it('sets opening stock to the counted quantity, so importing twice changes nothing', async () => {
    const whs = await all((q) => admin.warehouses(q), 100);
    const main = whs[0];
    const grid: Grid = [['Item Code', 'Godown', 'Closing Stock'], ['IMP-BRK-01', main.code, '1,200'], ['IMP-ROD-12', '', 35.5], ['IMP-NOPE', main.code, 3], ['IMP-PLT-3', 'Mars', 4]];
    const m = guessMapping(grid[0].map(String), 'stock');
    expect(m).toEqual({ sku: 0, warehouse: 1, quantity: 2 });
    const existing = async (): Promise<Existing> => ({
      products: await all((q) => admin.products(q), 1000), warehouses: whs, stock: await all((q) => admin.stock(q), 1000),
    });
    const plan = buildPlan('stock', dataRows(grid, 0), m, await existing(), { defaultWarehouseId: main.id });
    expect(plan.map((r) => r.action)).toEqual(['create', 'create', 'error', 'error']);
    expect(plan[2].errors).toEqual(['No item with code IMP-NOPE: import the items first']);
    expect(plan[3].errors).toEqual(['No warehouse called "Mars"']);
    await apply(admin, plan, 'stock');
    const s = await admin.stock({ search: 'IMP-' });
    expect(Object.fromEntries(s.items.map((r) => [r.product.sku, Number(r.quantity)]))).toEqual({ 'IMP-BRK-01': 1200, 'IMP-ROD-12': 35.5 });
    expect(counts(buildPlan('stock', dataRows(grid.slice(0, 3), 0), m, await existing(), { defaultWarehouseId: main.id }))).toEqual({ create: 0, update: 0, same: 2, error: 0 });
    const less = buildPlan('stock', dataRows([grid[0], ['IMP-BRK-01', main.code, 1100]], 0), m, await existing());
    expect(less[0]).toMatchObject({ action: 'update', changes: [{ field: 'On hand', from: '1200', to: '1100' }] });
  });

  it('writes the rows that could not go in, to fix and upload again', () => {
    expect(errorsCsv(['Name', 'GSTIN'], [{ line: 4, cells: ['Rao, Sons', '27ABC'], reason: 'GSTIN "27ABC" is wrong' }]))
      .toBe('Row,Name,GSTIN,Problem\r\n4,"Rao, Sons",27ABC,"GSTIN ""27ABC"" is wrong"\r\n');
  });
});
