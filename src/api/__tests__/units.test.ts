/** Plants and units on the in-browser demo server (the backend doesn't serve them yet). */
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

describe('plants and units (demo)', () => {
  const server = new DemoServer('units-test', false);
  const signIn = async (email: string, password: string) => {
    const c = new ApiClient(server.transport, `u:${email}`);
    await c.login(email, password);
    return endpoints(c);
  };
  let admin: Api;
  let emp: Api;
  beforeAll(async () => {
    admin = await signIn('admin@easyerp.local', 'ChangeMe123!');
    emp = await signIn('employee@easyerp.local', 'Demo1234!');
  });
  const wh = async (code: string) => (await admin.warehouses({ pageSize: 100 })).items.find((w) => w.code === code)!;
  const item = async (sku: string) => (await admin.products({ search: sku })).items.find((p) => p.sku === sku)!;
  const onHand = async (sku: string, code: string) => (await admin.product((await item(sku)).id)).stock.find((s) => s.warehouse.code === code)?.quantity ?? '0';

  it('gives the demo company three units, with every warehouse in one', async () => {
    const u = await admin.units();
    expect(u.enabled).toBe(true);
    expect(u.items.map((x) => [x.code, x.isDefault, x.warehouseCount])).toEqual([['U1', true, 4], ['U2', false, 1], ['U3', false, 0]]);
    const ws = (await admin.warehouses({ pageSize: 100 })).items;
    expect(ws.every((w) => w.unitId)).toBe(true);
    expect(ws.find((w) => w.code === 'U2-STORE')!.unitId).toBe(u.items[1].id);
  });

  it('shows total stock with a unit-wise breakup and what is in transit', async () => {
    const rows = (await admin.stockByUnit({ search: 'MS-PIPE-19' })).items;
    expect(rows[0]).toMatchObject({ total: '185', inTransit: '50' });
    expect(rows[0].units.map((x) => [x.unit.code, x.quantity])).toEqual([['U1', '185'], ['U2', '0'], ['U3', '0']]);
    const crca = (await admin.stockByUnit({ search: 'CRCA' })).items[0];
    expect(crca.units.find((x) => x.unit.code === 'U2')).toMatchObject({ quantity: '100', warehouses: [{ warehouse: { code: 'U2-STORE' }, quantity: '100' }] });
  });

  it('sends stock to another unit by challan, received there with any shortfall noted', async () => {
    const [main, store, bolt] = await Promise.all([wh('MAIN'), wh('U2-STORE'), item('BOLT-M8')]);
    const before = Number(await onHand('BOLT-M8', 'MAIN'));
    // A plain transfer would skip the challan.
    const plain = await failure(admin.createMovement({ type: 'TRANSFER', productId: bolt.id, fromWarehouseId: main.id, toWarehouseId: store.id, quantity: '1' }));
    expect(plain.fieldErrors.toWarehouseId[0]).toMatch(/send it with a unit transfer challan/);
    const same = await failure(emp.createUnitTransfer({ fromWarehouseId: main.id, toWarehouseId: (await wh('EAST')).id, lines: [{ productId: bolt.id, quantity: '1' }] }));
    expect(same.fieldErrors.toWarehouseId[0]).toMatch(/same unit/);
    const tooMuch = await failure(emp.createUnitTransfer({ fromWarehouseId: main.id, toWarehouseId: store.id, lines: [{ productId: bolt.id, quantity: '999999' }] }));
    expect([tooMuch.status, tooMuch.message]).toEqual([409, expect.stringMatching(/Not enough in Main Warehouse: BOLT-M8 has/)]);

    let t = await emp.createUnitTransfer({ fromWarehouseId: main.id, toWarehouseId: store.id, lines: [{ productId: bolt.id, quantity: '100' }], vehicle: 'MH12 XY 1' });
    expect(t).toMatchObject({ status: 'IN_TRANSIT', fromUnit: { code: 'U1' }, toUnit: { code: 'U2' } });
    expect(Number(await onHand('BOLT-M8', 'MAIN'))).toBe(before - 100);
    expect(await onHand('BOLT-M8', 'U2-STORE')).toBe('0');
    expect((await admin.stockByUnit({ search: 'BOLT-M8' })).items[0].inTransit).toBe('100');

    const noReason = await failure(emp.receiveUnitTransfer(t.id, { lines: [{ productId: bolt.id, received: '98' }] }));
    expect(noReason.fieldErrors.note[0]).toMatch(/Less arrived/);
    const over = await failure(emp.receiveUnitTransfer(t.id, { lines: [{ productId: bolt.id, received: '101' }] }));
    expect(over.fieldErrors['lines.0.received'][0]).toMatch(/Only 100 pcs were sent/);
    t = await emp.receiveUnitTransfer(t.id, { lines: [{ productId: bolt.id, received: '98' }], note: '2 fell off the truck' });
    expect(t).toMatchObject({ status: 'RECEIVED_SHORT', lines: [{ quantity: '100', received: '98' }], decisionNote: '2 fell off the truck' });
    expect(await onHand('BOLT-M8', 'U2-STORE')).toBe('98');
    expect((await failure(emp.receiveUnitTransfer(t.id, { lines: [] }))).status).toBe(409);
  });

  it('cancels a challan in transit and puts the stock back', async () => {
    const pending = (await admin.unitTransfers({ status: 'IN_TRANSIT' })).items[0];
    const before = Number(await onHand('MS-PIPE-19', 'MAIN'));
    expect((await failure(emp.cancelUnitTransfer(pending.id, 'wrong'))).status).toBe(403);
    const t = await admin.cancelUnitTransfer(pending.id, 'Truck not available');
    expect(t.status).toBe('CANCELLED');
    expect(Number(await onHand('MS-PIPE-19', 'MAIN'))).toBe(before + 50);
  });

  it('lets admins add units, move warehouses and switch the setting', async () => {
    expect((await failure(emp.createUnit({ code: 'U4', name: 'Nope' }))).status).toBe(403);
    const bad = await failure(admin.createUnit({ code: 'U4', name: 'Unit 4', gstin: '12345' }));
    expect(bad.fieldErrors.gstin[0]).toMatch(/15 characters/);
    const u4 = await admin.createUnit({ code: 'u4', name: 'Unit 4', gstin: '27aabcd1234e4z2' });
    expect(u4).toMatchObject({ code: 'U4', gstin: '27AABCD1234E4Z2', warehouseCount: 0 });
    const w = await admin.createWarehouse({ code: 'U4-FG', name: 'Unit 4 FG', unitId: u4.id });
    expect(w.unitId).toBe(u4.id);
    const plain = await admin.createWarehouse({ code: 'SPARE', name: 'Spare' });
    expect(plain.unitId).toBe((await admin.units()).items.find((x) => x.isDefault)!.id);
    expect((await failure(admin.updateUnit(u4.id, { isActive: false }))).message).toMatch(/Move its warehouses/);
    const def = (await admin.units()).items.find((x) => x.isDefault)!;
    expect((await failure(admin.updateUnit(def.id, { isActive: false }))).message).toMatch(/default unit/);

    expect((await admin.setUnitsEnabled(false)).enabled).toBe(false);
    // Off: plain transfers anywhere again, no challans.
    const [main, store, bolt] = await Promise.all([wh('MAIN'), wh('U2-STORE'), item('BOLT-M8')]);
    await admin.createMovement({ type: 'TRANSFER', productId: bolt.id, fromWarehouseId: main.id, toWarehouseId: store.id, quantity: '1' });
    expect((await failure(admin.createUnitTransfer({ fromWarehouseId: main.id, toWarehouseId: store.id, lines: [{ productId: bolt.id, quantity: '1' }] }))).status).toBe(409);
    await admin.setUnitsEnabled(true);
  });
});
