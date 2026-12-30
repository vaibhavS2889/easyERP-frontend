/** Multi-level BOMs: tree, totals, loop check, in-house parts for a work order and revisions, on the demo data. */
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiClient } from '../client';
import { all, endpoints, type Api } from '../endpoints';
import { DemoServer } from '../mock';
import type { Bom } from '../types';
import { buildBomPlan, cellText, counts, dataRows, findHeaderRow, guessMapping, type Grid } from '../../lib/importer';
import { depth, explode, findLoop, forNote, indexBoms, isFor, planSubParts, revisions, totals } from '../../lib/bom';

const mem = new Map<string, string>();
globalThis.localStorage ??= {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: () => null, length: 0,
} as Storage;

describe('Multi-level bills of materials', () => {
  const server = new DemoServer('bom-test', false);
  let admin: Api;
  let boms: Bom[];
  const assy = () => boms.find((b) => b.product.sku === 'BRKT-ASSY' && b.isActive)!;
  beforeAll(async () => {
    const c = new ApiClient(server.transport, 'b:admin');
    await c.login('admin@easyerp.local', 'ChangeMe123!');
    admin = endpoints(c);
    boms = await all((q) => admin.boms(q));
  });

  it('builds the tree and the total raw material over every level', () => {
    const tree = explode(indexBoms(boms), assy(), 10);
    expect(depth(tree)).toBe(2);
    expect(tree.children.map((c) => [c.product.sku, c.quantity, !!c.bom])).toEqual([['GUSSET-IN-R', 20, true], ['STAY-MTG', 10, true], ['BOLT-M8', 40, false]]);
    expect(tree.children[0].children.map((c) => [c.product.sku, c.quantity])).toEqual([['CRCA-1.6', 3.6]]);
    const t = totals(tree);
    expect(t.raw.map((r) => [r.product.sku, r.quantity])).toEqual([['BOLT-M8', 40], ['CRCA-1.6', 3.6], ['HR-3.0', 4.2]]);
    expect(t.made.map((r) => [r.product.sku, r.quantity])).toEqual([['GUSSET-IN-R', 20], ['STAY-MTG', 10]]);
  });

  it('refuses a part that would contain itself', () => {
    const sku = (id: string) => boms.flatMap((b) => [b.product, ...b.materials.map((m) => m.product)]).find((p) => p.id === id)!.sku;
    const gusset = boms.find((b) => b.product.sku === 'GUSSET-IN-R')!;
    // The gusset made from the assembly, which is made from gussets.
    expect(findLoop(boms, gusset.product.id, [assy().product.id], sku, gusset.id)).toEqual(['GUSSET-IN-R', 'BRKT-ASSY', 'GUSSET-IN-R']);
    expect(findLoop(boms, gusset.product.id, [gusset.materials[0].product.id], sku, gusset.id)).toBeNull();
    // Editing the assembly itself is fine.
    expect(findLoop(boms, assy().product.id, assy().materials.map((m) => m.product.id), sku, assy().id)).toBeNull();
  });

  it('works out the in-house parts to make, net of stock and open work orders', () => {
    const stock: Record<string, number> = { 'GUSSET-IN-R': 30 };
    const open: Record<string, number> = { 'STAY-MTG': 25 };
    const sku = (id: string) => boms.flatMap((b) => [b.product, ...b.materials.map((m) => m.product)]).find((p) => p.id === id)!.sku;
    const plan = planSubParts(indexBoms(boms), assy(), 100, (pid) => stock[sku(pid)] ?? 0, (pid) => open[sku(pid)] ?? 0);
    expect(plan.map((p) => [p.product.sku, p.need, p.inStock, p.inProduction, p.toMake, p.into])).toEqual([
      ['GUSSET-IN-R', 200, 30, 0, 170, 'BRKT-ASSY'],
      ['STAY-MTG', 100, 0, 25, 75, 'BRKT-ASSY'],
    ]);
    expect(forNote('WO-0009', 'BRKT-ASSY')).toBe('For WO-0009 (BRKT-ASSY)');
    expect([isFor('For WO-0009 (BRKT-ASSY) rush', 'WO-0009'), isFor('For WO-00091 (X)', 'WO-0009'), isFor(null, 'WO-0009')]).toEqual([true, false, false]);
  });

  it('revises a BOM: the new one becomes active, the old one stays for the record', async () => {
    const old = boms.find((b) => b.product.sku === 'STAY-MTG')!;
    const copy = {
      productId: old.product.id, materials: [{ productId: old.materials[0].product.id, quantity: '0.40' }],
      scrapProductId: old.scrap?.product.id ?? null, scrapQuantity: '0.03', netWeight: old.netWeight ?? null, tolerance: null,
      operations: old.operations.map((o) => ({ name: o.name, workstation: o.workstation, minutes: o.minutes, outside: o.outside, jobWorker: o.jobWorker })),
      rmWarehouseId: old.rmWarehouse.id, fgWarehouseId: old.fgWarehouse.id, rejectWarehouseId: old.rejectWarehouse.id,
      notes: `Revised from ${old.code}: thinner blank`, isActive: false,
    };
    const next = await admin.createBom(copy);
    await admin.updateBom(old.id, { isActive: false });
    await admin.updateBom(next.id, { isActive: true });
    const after = await all((q) => admin.boms(q));
    const rev = revisions(after);
    expect([rev.get(old.id), rev.get(next.id)]).toEqual([{ letter: 'A', of: 2 }, { letter: 'B', of: 2 }]);
    expect(indexBoms(after).get(old.product.id)!.id).toBe(next.id);
    // A new work order uses the new revision.
    const wo = await admin.createWorkOrder({ productId: old.product.id, quantity: '10' });
    expect(wo.bom.code).toBe(next.code);
    expect(wo.materials[0]).toMatchObject({ perPiece: '0.4' });
  });

  it('imports BOMs from rows of part, material and quantity, and finds what changed or loops', async () => {
    const products = await all((q) => admin.products(q));
    const grid: Grid = [
      ['BOM Master'],
      ['Parent Code', 'Child Code', 'Qty Per'],
      ['BRKT-ASSY', 'GUSSET-IN-R', 2], ['BRKT-ASSY', 'STAY-MTG', 1], ['BRKT-ASSY', 'BOLT-M8', 4],
      ['PIPE-L', 'MS-PIPE-19', '0.70'],
      ['STAY-MTG', 'BRKT-ASSY', 1],
      ['NEW-PART', 'BOLT-M8', 2],
      ['GUSSET-IN-R', 'CRCA-1.6', 'abc'],
    ];
    const h = findHeaderRow(grid, 'boms');
    expect(h).toBe(1);
    const m = guessMapping(grid[h].map(cellText), 'boms');
    expect(m).toEqual({ parent: 0, component: 1, quantity: 2 });
    const plan = buildBomPlan(dataRows(grid, h), m, { products, boms: await all((q) => admin.boms(q)) });
    const by = (label: string) => plan.find((r) => r.label.startsWith(label))!;
    // Both parts of a loop are flagged: either row could be the wrong one.
    expect(by('BRKT-ASSY').errors).toEqual(['BRKT-ASSY → STAY-MTG → BRKT-ASSY: a part can\'t contain itself']);
    expect(by('PIPE-L')).toMatchObject({ action: 'update', changes: [{ field: 'MS-PIPE-19', from: '0.65', to: '0.7' }] });
    expect(by('STAY-MTG').errors).toEqual(['STAY-MTG → BRKT-ASSY → STAY-MTG: a part can\'t contain itself']);
    expect(by('NEW-PART').errors).toEqual(['No item with code NEW-PART: import the items first']);
    expect(by('GUSSET-IN-R').errors).toEqual(['Row 9: quantity "abc" isn\'t a number above 0']);
    expect(counts(plan)).toEqual({ create: 0, update: 1, same: 0, error: 4 });
    // Without the loop, the assembly as it is in easyERP changes nothing.
    const again = buildBomPlan(dataRows(grid.filter((r) => r[0] !== 'STAY-MTG'), h), m, { products, boms: await all((q) => admin.boms(q)) });
    expect(again.find((r) => r.label.startsWith('BRKT-ASSY'))).toMatchObject({ action: 'same', notes: ['Assembly: GUSSET-IN-R, STAY-MTG are made in-house'] });
  });

  it('the server refuses a loop too, and links work orders made for an assembly', async () => {
    const now = await all((q) => admin.boms(q));
    const gusset = now.find((b) => b.product.sku === 'GUSSET-IN-R' && b.isActive)!;
    const a = now.find((b) => b.product.sku === 'BRKT-ASSY' && b.isActive)!;
    const loop = await admin.updateBom(gusset.id, { materials: [{ productId: a.product.id, quantity: '1' }] }).catch((e) => e);
    expect(loop.status).toBe(400);
    expect(loop.fieldErrors['materials.0.productId'][0]).toBe('A part can’t contain itself: GUSSET-IN-R → BRKT-ASSY → GUSSET-IN-R');
    // An inactive copy is allowed (a draft revision), but activating it is checked.
    const draft = await admin.createBom({
      productId: gusset.product.id, materials: [{ productId: a.product.id, quantity: '1' }], operations: [],
      rmWarehouseId: gusset.rmWarehouse.id, fgWarehouseId: gusset.fgWarehouse.id, rejectWarehouseId: gusset.rejectWarehouse.id, isActive: false,
    });
    await admin.updateBom(gusset.id, { isActive: false });
    expect((await admin.updateBom(draft.id, { isActive: true }).catch((e) => e)).status).toBe(400);
    await admin.updateBom(gusset.id, { isActive: true });

    const parent = await admin.createWorkOrder({ productId: a.product.id, quantity: '5' });
    expect(parent).toMatchObject({ parentWorkOrder: null, children: [] });
    const child = await admin.createWorkOrder({ productId: gusset.product.id, quantity: '10', parentWorkOrderId: parent.id, notes: forNote(parent.number, 'BRKT-ASSY') });
    expect(child.parentWorkOrder).toEqual({ id: parent.id, number: parent.number, product: { sku: 'BRKT-ASSY' } });
    expect((await admin.workOrder(parent.id)).children).toEqual([{ id: child.id, number: child.number, status: 'DRAFT', product: { sku: 'GUSSET-IN-R' }, quantity: '10' }]);
    expect((await admin.workOrders({ parentWorkOrderId: parent.id })).items.map((w) => w.number)).toEqual([child.number]);
    const missing = await admin.createWorkOrder({ productId: gusset.product.id, quantity: '1', parentWorkOrderId: '00000000-0000-4000-8000-000000000000' }).catch((e) => e);
    expect(missing.fieldErrors.parentWorkOrderId).toEqual(['Work order not found']);
    await admin.workOrderAction(parent.id, 'cancel', { note: 'Test' });
    expect((await admin.createWorkOrder({ productId: gusset.product.id, quantity: '1', parentWorkOrderId: parent.id }).catch((e) => e)).message).toBe(`${parent.number} is cancelled`);
  });
});
