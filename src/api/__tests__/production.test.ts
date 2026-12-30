/** Production on the in-browser demo server (the backend doesn't serve it yet). */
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

describe('production (demo)', () => {
  const server = new DemoServer('production-test', false);
  const signIn = async (email: string, password: string) => {
    const c = new ApiClient(server.transport, `p:${email}`);
    await c.login(email, password);
    return endpoints(c);
  };
  let admin: Api;
  let emp: Api;
  beforeAll(async () => {
    admin = await signIn('admin@easyerp.local', 'ChangeMe123!');
    emp = await signIn('employee@easyerp.local', 'Demo1234!');
  });
  const onHand = async (sku: string, wh = 'MAIN') => {
    const p = (await admin.products({ search: sku })).items.find((x) => x.sku === sku)!;
    return (await admin.product(p.id)).stock.find((s) => s.warehouse.code === wh)?.quantity ?? '0';
  };

  it('seeds bills of materials and work orders in every stage', async () => {
    const boms = (await admin.boms()).items;
    // The in-browser demo also has a sample assembly (BRKT-ASSY); the real server's seed doesn't.
    expect(boms.map((b) => b.product.sku).filter((s) => s !== 'BRKT-ASSY')).toEqual(['GUSSET-IN-R', 'PIPE-L', 'STAY-MTG']);
    const g = boms.find((b) => b.product.sku === 'GUSSET-IN-R')!;
    expect(g.operations.map((o) => o.code)).toEqual(['OP10', 'OP20', 'OP30', 'OP40', 'OP50', 'OP60']);
    expect(g.operations[4]).toMatchObject({ outside: true, jobWorker: 'Sai Plating Works' });
    const wos = (await admin.workOrders()).items;
    expect(wos.map((w) => w.status).sort()).toEqual(['CLOSED', 'COMPLETED', 'COMPLETED', 'DRAFT', 'IN_PROGRESS', 'RELEASED']);
    const running = wos.find((w) => w.status === 'IN_PROGRESS')!;
    expect(running.operations.map((o) => o.status)).toEqual(['DONE', 'DONE', 'READY', 'READY', 'AT_VENDOR', 'BLOCKED']);
    expect(running.materials[0]).toMatchObject({ issued: '36', perPiece: '0.18' });
    expect(await onHand('PIPE-L')).toBe('98');
    expect(await onHand('PIPE-L', 'REJ')).toBe('2');
  });

  it('runs a work order end to end: issue, steps, job work, output with approval', async () => {
    const stay = (await admin.boms({ search: 'STAY' })).items[0];
    let wo = await admin.createWorkOrder({ productId: stay.product.id, quantity: '10' });
    expect(wo.status).toBe('DRAFT');
    expect((await failure(emp.workOrderAction(wo.id, 'issue', { pieces: '10' }))).message).toMatch(/Release/);
    wo = await admin.workOrderAction(wo.id, 'release');
    const hrBefore = Number(await onHand('HR-3.0'));
    const stayBefore = Number(await onHand('STAY-MTG'));
    const stayRejBefore = Number(await onHand('STAY-MTG', 'REJ'));
    wo = await emp.workOrderAction(wo.id, 'issue', { pieces: '10' });
    expect(Number(await onHand('HR-3.0'))).toBeCloseTo(hrBefore - 4.2, 3);
    const [op10, op20] = wo.operations;
    // OP20 can't run ahead of OP10.
    expect((await failure(emp.workOrderAction(wo.id, 'log', { stepId: op20.id, good: '1' }))).fieldErrors.good[0]).toMatch(/Nothing has reached OP20/);
    wo = await emp.workOrderAction(wo.id, 'log', { stepId: op10.id, good: '10' });
    expect((await failure(emp.workOrderAction(wo.id, 'log', { stepId: op20.id, good: '11' }))).fieldErrors.good[0]).toMatch(/at most 10 pcs/);
    for (const [i, o] of wo.operations.entries()) {
      if (i === 0) continue;
      wo = await emp.workOrderAction(wo.id, 'log', { stepId: o.id, good: i === 1 ? '9' : '9', rejected: i === 1 ? '1' : '0' });
    }
    expect(wo.operations.every((o) => o.status === 'DONE')).toBe(true);
    expect(wo).toMatchObject({ outputLeft: '9', rejectsLeft: '1' });
    // The employee's entry waits for approval (the demo company has it switched on).
    wo = await emp.workOrderAction(wo.id, 'output', { good: '9', rejected: '1', scrap: '0.5' });
    expect(wo.outputs[0].status).toBe('PENDING');
    expect(Number(await onHand('STAY-MTG'))).toBe(stayBefore);
    expect((await failure(emp.decideOutput(wo.id, wo.outputs[0].id, 'approve'))).status).toBe(403);
    wo = await admin.decideOutput(wo.id, wo.outputs[0].id, 'approve');
    expect(wo.status).toBe('COMPLETED');
    expect(Number(await onHand('STAY-MTG'))).toBe(stayBefore + 9);
    expect(Number(await onHand('STAY-MTG', 'REJ'))).toBe(stayRejBefore + 1);
    // 10 × 0.37 kg of parts + 0.5 kg scrap = the 4.2 kg issued.
    expect(wo.balance).toMatchObject({ state: 'OK', used: '4.2', parts: '3.7', scrap: '0.5', unaccounted: '0' });
    wo = await admin.workOrderAction(wo.id, 'close');
    expect(wo.status).toBe('CLOSED');
  });

  it('sends outside steps to the job worker and only logs what came back', async () => {
    let wo = (await admin.workOrders({ status: 'IN_PROGRESS' })).items[0];
    const plating = wo.operations[4];
    expect(plating).toMatchObject({ sent: '100', canLog: '100', canSend: '20' });
    expect((await failure(emp.workOrderAction(wo.id, 'log', { stepId: plating.id, good: '101' }))).fieldErrors.good[0]).toMatch(/Only 100 pcs are with Sai Plating Works/);
    wo = await emp.workOrderAction(wo.id, 'send', { stepId: plating.id, quantity: '20', challan: 'JW/113' });
    wo = await emp.workOrderAction(wo.id, 'log', { stepId: plating.id, good: '120' });
    expect(wo.operations[4].status).toBe('BLOCKED'); // waits for OP40 to pass on more
    expect(wo.operations[5]).toMatchObject({ status: 'READY', canLog: '120' });
  });

  it('says how many pieces the store can cover when material is short', async () => {
    const g = (await admin.boms({ search: 'GUSSET' })).items[0];
    let wo = await admin.createWorkOrder({ productId: g.product.id, quantity: '100000' });
    wo = await admin.workOrderAction(wo.id, 'release');
    expect(Number(wo.materials[0].short)).toBeGreaterThan(0);
    const e = await failure(emp.workOrderAction(wo.id, 'issue', { pieces: '100000' }));
    expect(e.status).toBe(409);
    expect(e.message).toMatch(/Not enough CRCA-1.6 in Main Warehouse: .* That covers \d+ pcs/);
    wo = await emp.workOrderAction(wo.id, 'issue', { pieces: '50' });
    wo = await emp.workOrderAction(wo.id, 'return', { pieces: '20' });
    expect(wo).toMatchObject({ issued: '30', returnable: '30' });
    expect((await failure(admin.workOrderAction(wo.id, 'cancel'))).message).toMatch(/return it first/);
  });

  it('makes work orders for what a sales order still needs', async () => {
    const so = (await admin.orders('SALE', { search: 'Indo Auto' })).items[0];
    const r = await admin.workOrdersFromSales(so.id);
    expect(r.created.map((w) => [w.product.sku, w.quantity])).toEqual([['GUSSET-IN-R', '300']]);
    expect(r.skipped).toEqual([{ sku: 'STAY-MTG', reason: 'work orders already cover 300 pcs' }]);
    const again = await admin.workOrdersFromSales(so.id);
    expect(again.created).toEqual([]);
    expect((await admin.workOrders({ salesOrderId: so.id })).items).toHaveLength(3);
  });

  it('checks the material balance: parts and scrap against the material used', async () => {
    const all = (await admin.workOrders({ search: 'STAY' })).items;
    const light = all.find((w) => w.notes?.includes('scrap weighed light'))!;
    // 40 pcs × 0.42 kg = 16.8 kg; 40 × 0.37 = 14.8 kg of parts; 1 kg scrap: 1 kg (5.9%) unaccounted.
    expect(light.balance).toMatchObject({ state: 'OVER_TOLERANCE', used: '16.8', parts: '14.8', scrap: '1', unaccounted: '1', unaccountedPct: '6', tolerance: '5' });
    const e = await failure(admin.workOrderAction(light.id, 'close'));
    expect(e.fieldErrors.note[0]).toMatch(/6% of the material \(1 kg\) isn’t accounted for/);
    const closed = await admin.workOrderAction(light.id, 'close', { note: 'Offcuts sold before weighing' });
    expect(closed.status).toBe('CLOSED');
    expect(closed.history.at(-1)!.action).toMatch(/1 kg \(6%\) of material unaccounted for/);

    // An entry whose parts and scrap weigh more than the material issued is refused.
    const stay = (await admin.boms({ search: 'STAY' })).items[0];
    let wo = await admin.createWorkOrder({ productId: stay.product.id, quantity: '10' });
    wo = await admin.workOrderAction(wo.id, 'release');
    wo = await admin.workOrderAction(wo.id, 'issue', { pieces: '10' });
    for (const o of wo.operations) wo = await admin.workOrderAction(wo.id, 'log', { stepId: o.id, good: '10' });
    const over = await failure(admin.workOrderAction(wo.id, 'output', { good: '10', scrap: '0.6' }));
    expect(over.fieldErrors.scrap[0]).toMatch(/Parts and scrap come to 4.3 kg, but only 4.2 kg of material was issued/);

    // Pipe is counted in metres and scrap in kg: not compared.
    const pipe = all.length && (await admin.workOrders({ search: 'PIPE-L' })).items[0];
    expect(pipe && pipe.balance).toMatchObject({ state: 'NOT_CHECKED', reason: expect.stringMatching(/MS-PIPE-19 is counted in m/) });

    const report = await admin.scrapReport(new Date().toISOString().slice(0, 7));
    const light2 = report.rows.find((r) => r.workOrder.id === light.id)!;
    expect(light2).toMatchObject({ pieces: '40', expected: '2', actual: '1', difference: '-1' });
    expect(report.rows.length).toBeGreaterThanOrEqual(3);
  });

  it('keeps one active bill of materials per part and checks its lines', async () => {
    const g = (await admin.boms({ search: 'GUSSET' })).items[0];
    const base = { productId: g.product.id, materials: [{ productId: g.materials[0].product.id, quantity: '0.2' }], operations: [], rmWarehouseId: g.rmWarehouse.id, fgWarehouseId: g.fgWarehouse.id, rejectWarehouseId: g.rejectWarehouse.id };
    expect((await failure(admin.createBom(base))).message).toMatch(/already has an active bill of materials/);
    const self = await failure(admin.createBom({ ...base, isActive: false, materials: [{ productId: g.product.id, quantity: '1' }] }));
    expect(self.fieldErrors['materials.0.productId'][0]).toMatch(/made from itself/);
    const outside = await failure(admin.createBom({ ...base, isActive: false, operations: [{ name: 'Plating', outside: true }] }));
    expect(outside.fieldErrors['operations.0.jobWorker'][0]).toMatch(/job worker/);
    expect((await failure(emp.createBom({ ...base, isActive: false }))).status).toBe(403);
  });
});
