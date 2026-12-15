/**
 * API contract tests. They run against the built-in demo server, and also against a
 * real easyERP-backend when API_URL is set (seeded with SEED_DEMO=true), so the demo
 * stays faithful to the backend:
 *
 *   API_URL=http://localhost:4000 npm test
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiClient, ApiError, httpTransport, type Transport } from '../client';
import { endpoints, type Api } from '../endpoints';
import { DemoServer } from '../mock';
import type { Warehouse } from '../types';

declare const process: { env: Record<string, string | undefined> };

// ApiClient keeps its session in localStorage; give Node an in-memory one.
const mem = new Map<string, string>();
globalThis.localStorage ??= {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
} as Storage;

const ADMIN = { email: 'admin@easyerp.local', password: 'ChangeMe123!' };
const EMPLOYEE = { email: 'employee@easyerp.local', password: 'Demo1234!' };
const MANAGER = { email: 'manager@easyerp.local', password: 'Demo1234!' };
const uniq = () => Math.random().toString(36).slice(2, 8).toUpperCase();

const targets: [string, () => Transport][] = [['demo server', () => new DemoServer('test', false).transport]];
if (process.env.API_URL) targets.push([`live API ${process.env.API_URL}`, () => httpTransport(process.env.API_URL!)]);

/** Resolves with the ApiError a call fails with. */
async function failure(p: Promise<unknown>): Promise<ApiError> {
  try { await p; } catch (e) { if (e instanceof ApiError) return e; throw e; }
  throw new Error('expected the call to fail');
}

describe.each(targets)('%s', (_name, makeTransport) => {
  let transport: Transport;
  let n = 0;
  const signIn = async (who: { email: string; password: string }): Promise<Api> => {
    const c = new ApiClient(transport, `t${n++}`);
    await c.login(who.email, who.password);
    return endpoints(c);
  };
  let admin: Api;
  let main: Warehouse;
  let east: Warehouse;

  beforeAll(async () => {
    transport = makeTransport();
    admin = await signIn(ADMIN);
    const ws = (await admin.warehouses({ pageSize: 100 })).items;
    main = ws.find((w) => w.code === 'MAIN')!;
    east = ws.find((w) => w.code === 'EAST')!;
  });

  it('refuses wrong passwords and deactivated users with the same message', async () => {
    const c = new ApiClient(transport, `t${n++}`);
    for (const pw of [['admin@easyerp.local', 'nope'], ['inactive@easyerp.local', 'Demo1234!']]) {
      const e = await failure(c.login(pw[0], pw[1]));
      expect([e.status, e.code, e.message]).toEqual([401, 'UNAUTHORIZED', 'Invalid email or password']);
    }
  });

  it('returns the signed-in user without secrets', async () => {
    const me = await admin.me();
    expect(me).toMatchObject({ email: ADMIN.email, role: 'ADMIN', isActive: true });
    expect(me).not.toHaveProperty('passwordHash');
    expect(me).not.toHaveProperty('password');
  });

  it('serves the seed catalogue with decimals as strings', async () => {
    const p = (await admin.products({ search: 'CABLE-2.5' })).items[0];
    expect(p).toMatchObject({ sku: 'CABLE-2.5', unit: 'm', costPrice: '0.8', salePrice: '1.4', reorderLevel: '200' });
    const low = (await admin.lowStock()).items.map((l) => l.sku);
    expect(low).toEqual(expect.arrayContaining(['HELMET-Y', 'SW-1G', 'WASH-M8']));
  });

  it('applies role permissions', async () => {
    const emp = await signIn(EMPLOYEE);
    expect((await failure(emp.users())).status).toBe(403);
    expect((await failure(emp.createProduct({ sku: `X-${uniq()}`, name: 'x', unit: 'pcs', reorderLevel: '0' }))).status).toBe(403);
    const bolt = (await emp.products({ search: 'BOLT-M8' })).items[0];
    const adj = await failure(emp.createMovement({ type: 'ADJUSTMENT', productId: bolt.id, warehouseId: main.id, countedQuantity: '1', note: 'x' }));
    expect([adj.status, adj.message]).toEqual([403, 'Only admins and managers can adjust stock']);
    const mgr = await signIn(MANAGER);
    expect((await mgr.users()).total).toBeGreaterThanOrEqual(4);
    expect((await failure(mgr.createUser({ email: `u${uniq()}@x.io`, password: 'Abcdefg1', firstName: 'a', lastName: 'b', role: 'EMPLOYEE' }))).status).toBe(403);
  });

  it('validates products and keeps SKUs unique', async () => {
    const bad = await failure(admin.createProduct({ sku: 'has space', name: 'x', unit: 'pcs', reorderLevel: '1.2345' }));
    expect(bad.code).toBe('BAD_REQUEST');
    expect(Object.keys(bad.fieldErrors).sort()).toEqual(['reorderLevel', 'sku']);
    const sku = `t-${uniq()}`;
    const p = await admin.createProduct({ sku, name: 'Test', unit: 'pcs', reorderLevel: '5', costPrice: '2.50' });
    expect(p).toMatchObject({ sku: sku.toUpperCase(), costPrice: '2.5', isActive: true });
    const dup = await failure(admin.createProduct({ sku, name: 'Again', unit: 'pcs', reorderLevel: '0' }));
    expect([dup.status, dup.code]).toEqual([409, 'CONFLICT']);
  });

  it('moves stock through receipts, issues, transfers and adjustments', async () => {
    const p = await admin.createProduct({ sku: `MV-${uniq()}`, name: 'Movement test', unit: 'kg', reorderLevel: '20' });
    const r = await admin.createMovement({ type: 'RECEIPT', productId: p.id, warehouseId: main.id, quantity: '10.5', reference: 'PO-1' });
    expect(r).toMatchObject({ type: 'RECEIPT', quantity: '10.5', fromWarehouse: null, toWarehouse: { code: 'MAIN' }, createdBy: { firstName: 'System' } });

    const short = await failure(admin.createMovement({ type: 'ISSUE', productId: p.id, warehouseId: main.id, quantity: '20' }));
    expect([short.status, short.code, short.details]).toEqual([409, 'INSUFFICIENT_STOCK', { available: '10.5', requested: '20' }]);

    await admin.createMovement({ type: 'TRANSFER', productId: p.id, fromWarehouseId: main.id, toWarehouseId: east.id, quantity: '4' });
    const same = await failure(admin.createMovement({ type: 'TRANSFER', productId: p.id, fromWarehouseId: main.id, toWarehouseId: main.id, quantity: '1' }));
    expect(same.fieldErrors.toWarehouseId).toEqual(['Source and destination warehouses must differ']);

    const noop = await failure(admin.createMovement({ type: 'ADJUSTMENT', productId: p.id, warehouseId: main.id, countedQuantity: '6.5', note: 'count' }));
    expect(noop.message).toBe('Counted quantity matches stock on hand; nothing to adjust');
    const adj = await admin.createMovement({ type: 'ADJUSTMENT', productId: p.id, warehouseId: main.id, countedQuantity: '5', note: 'count' });
    expect(adj).toMatchObject({ quantity: '1.5', fromWarehouse: { code: 'MAIN' }, toWarehouse: null });

    const detail = await admin.product(p.id);
    expect(detail.totalQuantity).toBe('9');
    expect(detail.stock.map((s) => [s.warehouse.code, s.quantity])).toEqual([['EAST', '4'], ['MAIN', '5']]);
    expect((await admin.lowStock()).items.some((l) => l.id === p.id && l.totalQuantity === '9')).toBe(true);

    const ledger = await admin.movements({ productId: p.id });
    expect(ledger.items.map((m) => m.type)).toEqual(['ADJUSTMENT', 'TRANSFER', 'RECEIPT']);
    expect((await admin.movements({ productId: p.id, warehouseId: east.id })).total).toBe(1);

    await admin.deactivateProduct(p.id);
    const inactive = await failure(admin.createMovement({ type: 'RECEIPT', productId: p.id, warehouseId: main.id, quantity: '1' }));
    expect([inactive.status, inactive.message]).toEqual([400, 'Product is inactive']);
  });

  it('refuses to close a warehouse that still holds stock', async () => {
    const e = await failure(admin.deactivateWarehouse(main.id));
    expect([e.status, e.message]).toEqual([400, 'Move or adjust out all stock before deactivating this warehouse']);
    const w = await admin.createWarehouse({ code: `w${uniq()}`, name: 'Empty' });
    expect((await admin.deactivateWarehouse(w.id)).isActive).toBe(false);
  });

  it('protects admins from locking themselves out', async () => {
    const me = await admin.me();
    expect((await failure(admin.updateUser(me.id, { role: 'MANAGER' }))).message).toBe('You cannot remove your own admin role');
    expect((await failure(admin.deactivateUser(me.id))).message).toBe('You cannot deactivate your own account');
  });

  it('rotates refresh tokens and treats reuse as theft', async () => {
    const login = (await transport({ method: 'POST', path: '/auth/login', body: ADMIN })).body as { refreshToken: string };
    const first = await transport({ method: 'POST', path: '/auth/refresh', body: { refreshToken: login.refreshToken } });
    expect(first.status).toBe(200);
    const next = (first.body as { refreshToken: string }).refreshToken;
    expect((await transport({ method: 'POST', path: '/auth/refresh', body: { refreshToken: login.refreshToken } })).status).toBe(401);
    // Reusing the spent token revoked every session, including the one it was rotated into.
    expect((await transport({ method: 'POST', path: '/auth/refresh', body: { refreshToken: next } })).status).toBe(401);
  });

  it('caps page size at 100', async () => {
    expect((await failure(admin.products({ pageSize: 101 }))).fieldErrors.pageSize).toBeDefined();
  });
});
