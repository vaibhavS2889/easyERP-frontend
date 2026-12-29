/**
 * Plants and units for the in-browser demo, in the backend's conventions. Every company has at least
 * one unit (a default one is made for it) and every warehouse belongs to a unit. While the company's
 * "multiple units" setting is off, nothing else changes; once on:
 *
 *   GET /inventory/units                       → { enabled, items }
 *   PATCH /inventory/units/settings { enabled } (admin)
 *   POST /inventory/units, PATCH /inventory/units/:id (admin)
 *   GET /inventory/stock/by-unit               → per product: total, in transit, and each unit's share by warehouse
 *   GET/POST /inventory/unit-transfers, GET /inventory/unit-transfers/:id
 *   POST /inventory/unit-transfers/:id/{receive|cancel}
 *
 * A unit transfer is a challan: stock leaves the sending warehouse at once (Goods out) and is "in
 * transit" until the receiving unit confirms what arrived (Goods in). A shortfall is recorded, not
 * put back. A plain transfer movement between warehouses of different units is refused while the
 * setting is on, so stock can't skip the challan.
 */
import type { Request, Response } from './client';
import type { Role, Unit, UnitStockRow, UnitTransfer, UnitTransferStatus } from './types';
import { HttpError, V, badRequest, conflict, contains, forbidden, fromMilli, move, notFound, nowIso, paginate, toMilli, uuid, type Db } from './mock';

interface DbUnit extends Omit<Unit, 'warehouseCount'> { companyId: string }
interface DbTransfer {
  id: string; companyId: string; number: string; status: UnitTransferStatus;
  fromWarehouseId: string; toWarehouseId: string;
  lines: { productId: string; quantity: number; received: number }[];
  vehicle: string | null; note: string | null;
  createdById: string; createdAt: string;
  decidedById: string | null; decidedAt: string | null; decisionNote: string | null;
}
export interface UnitsDb {
  list: DbUnit[];
  enabled: Record<string, boolean>;
  transfers: DbTransfer[];
  seq: Record<string, number>;
  seeded: string[];
}
type WithUnits = Db & { units?: UnitsDb };
type Me = { id: string; role: Role; companyId: string | null };

const M = (s: string) => toMilli(s);
const F = (m: number) => fromMilli(m);

function units(db: WithUnits): UnitsDb {
  db.units ??= { list: [], enabled: {}, transfers: [], seq: {}, seeded: [] };
  return db.units;
}
const nextNumber = (u: UnitsDb, cid: string, prefix: string) => {
  const k = `${cid}:${prefix}`;
  u.seq[k] = (u.seq[k] ?? 0) + 1;
  return `${prefix}-${String(u.seq[k]).padStart(4, '0')}`;
};
const defaultUnit = (u: UnitsDb, cid: string) => u.list.find((x) => x.companyId === cid && x.isDefault)!;
export const unitOf = (db: Db, warehouseId: string) => {
  const w = db.warehouses.find((x) => x.id === warehouseId);
  return w?.unitId ? units(db as WithUnits).list.find((x) => x.id === w.unitId) : undefined;
};
export const unitsEnabled = (db: Db, cid: string) => !!units(db as WithUnits).enabled[cid];

// ─── Every company gets a default unit; the Demo Company gets three, like the steel client ───

export function prepareUnits(db: WithUnits): boolean {
  const u = units(db);
  let changed = false;
  for (const c of db.companies) {
    if (u.seeded.includes(c.id)) continue;
    u.seeded.push(c.id);
    changed = true;
    const at = nowIso();
    const unit = (code: string, name: string, address: string | null, gstin: string | null, isDefault = false): DbUnit => {
      const x: DbUnit = { id: uuid(), companyId: c.id, code, name, address, gstin, isActive: true, isDefault, createdAt: at, updatedAt: at };
      u.list.push(x);
      return x;
    };
    if (c.code !== 'DEMO') { unit('U1', 'Main unit', null, null, true); continue; }
    const u1 = unit('U1', 'Unit 1 · Billing', '12 Industrial Estate, Pune', '27AABCD1234E1Z5', true);
    const u2 = unit('U2', 'Unit 2 · Production', 'Plot 7, Industrial Estate, Pune (500 m from Unit 1)', '27AABCD1234E2Z4');
    unit('U3', 'Unit 3 · New plant', 'Chakan MIDC, Pune (being built)', null);
    u.enabled[c.id] = true;
    for (const w of db.warehouses.filter((x) => x.companyId === c.id)) w.unitId = u1.id;
    const store = { id: uuid(), companyId: c.id, code: 'U2-STORE', name: 'Unit 2 store', address: 'Plot 7, Industrial Estate, Pune', isActive: true, unitId: u2.id, createdAt: at, updatedAt: at };
    db.warehouses.push(store);
    // Sample challans: one received, one on the road.
    const admin = db.users.find((x) => x.companyId === c.id && x.role === 'ADMIN')!;
    const manager = db.users.find((x) => x.companyId === c.id && x.role === 'MANAGER') ?? admin;
    const main = db.warehouses.find((x) => x.companyId === c.id && x.code === 'MAIN')!;
    const sku = (s: string) => db.products.find((x) => x.companyId === c.id && x.sku === s);
    const crca = sku('CRCA-1.6');
    const pipe = sku('MS-PIPE-19');
    if (crca) {
      const t = send(db, u, c.id, admin.id, main.id, store.id, [{ productId: crca.id, quantity: M('100') }], 'MH12 AB 4521', 'For press shop');
      receive(db, t, manager.id, [M('100')], null);
    }
    if (pipe) send(db, u, c.id, admin.id, main.id, store.id, [{ productId: pipe.id, quantity: M('50') }], 'MH12 AB 4521', null);
  }
  // Warehouses made before units existed, or by a server that didn't know about them.
  for (const w of db.warehouses) {
    if (w.unitId) continue;
    const d = u.list.find((x) => x.companyId === w.companyId && x.isDefault);
    if (d) { w.unitId = d.id; changed = true; }
  }
  return changed;
}

// ─── Actions ───

const productRef = (db: Db, id: string) => { const x = db.products.find((p) => p.id === id)!; return { id: x.id, sku: x.sku, name: x.name, unit: x.unit }; };
const whRef = (db: Db, id: string) => { const x = db.warehouses.find((w) => w.id === id)!; return { id: x.id, code: x.code, name: x.name }; };
const unitRef = (x: DbUnit) => ({ id: x.id, code: x.code, name: x.name });

function send(db: Db, u: UnitsDb, cid: string, byId: string, fromId: string, toId: string, lines: { productId: string; quantity: number }[], vehicle: string | null, note: string | null) {
  const number = nextNumber(u, cid, 'UT');
  const to = unitOf(db, toId)!;
  for (const l of lines) {
    move(db, cid, byId, { type: 'ISSUE', productId: l.productId, warehouseId: fromId, quantity: F(l.quantity), reference: number, note: `Sent to ${to.name} (${whRef(db, toId).code})` });
  }
  const t: DbTransfer = {
    id: uuid(), companyId: cid, number, status: 'IN_TRANSIT', fromWarehouseId: fromId, toWarehouseId: toId,
    lines: lines.map((l) => ({ ...l, received: 0 })), vehicle, note, createdById: byId, createdAt: nowIso(),
    decidedById: null, decidedAt: null, decisionNote: null,
  };
  u.transfers.push(t);
  return t;
}

function receive(db: Db, t: DbTransfer, byId: string, received: number[], note: string | null) {
  const from = unitOf(db, t.fromWarehouseId)!;
  t.lines.forEach((l, i) => {
    l.received = received[i];
    if (l.received > 0) move(db, t.companyId, byId, { type: 'RECEIPT', productId: l.productId, warehouseId: t.toWarehouseId, quantity: F(l.received), reference: t.number, note: `Received from ${from.name} (${whRef(db, t.fromWarehouseId).code})` });
  });
  const short = t.lines.some((l) => l.received < l.quantity);
  t.status = short ? 'RECEIVED_SHORT' : 'RECEIVED';
  t.decidedById = byId; t.decidedAt = nowIso(); t.decisionNote = note;
}

// ─── Routes ───

export function unitRoutes(db: WithUnits, me: Me, req: Request, seg: string[]): Response | null {
  const isUnits = seg[1] === 'units';
  const isTransfers = seg[1] === 'unit-transfers';
  const isByUnit = seg[1] === 'stock' && seg[2] === 'by-unit';
  if (!isUnits && !isTransfers && !isByUnit) return null;
  const cid = me.companyId!;
  const u = units(db);
  const q = (req.query ?? {}) as Record<string, unknown>;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ok = (b: unknown, status = 200): Response => ({ status, body: b });
  const { method } = req;
  const mine = u.list.filter((x) => x.companyId === cid);
  const admin = () => { if (me.role !== 'ADMIN') throw forbidden('Only admins can change units'); };
  const expandUnit = (x: DbUnit): Unit => {
    const { companyId: _c, ...rest } = x;
    return { ...rest, warehouseCount: db.warehouses.filter((w) => w.unitId === x.id).length };
  };
  const needOn = () => { if (!u.enabled[cid]) throw conflict('Switch on multiple units in Company settings first'); };

  if (isUnits) {
    if (method === 'GET' && seg.length === 2) {
      return ok({ enabled: !!u.enabled[cid], items: mine.sort((a, b) => a.code.localeCompare(b.code)).map(expandUnit) });
    }
    if (method === 'PATCH' && seg[2] === 'settings' && seg.length === 3) {
      admin();
      const v = new V(body);
      const enabled = v.bool('enabled');
      v.done();
      if (enabled === false && u.transfers.some((t) => t.companyId === cid && t.status === 'IN_TRANSIT')) {
        throw conflict('Some unit transfers are still in transit: receive or cancel them first');
      }
      if (enabled !== undefined) u.enabled[cid] = enabled;
      return ok({ enabled: !!u.enabled[cid], items: mine.map(expandUnit) });
    }
    const fields = (v: V, create: boolean) => {
      const code = v.str('code', { min: 1, max: 16, optional: !create, re: [/^[A-Za-z0-9_-]+$/, 'Code may only contain letters, digits, "_" and "-"'], upper: true });
      const name = v.str('name', { min: 1, max: 200, optional: !create });
      const address = v.str('address', { max: 500, optional: true, nullable: true });
      const gstin = v.str('gstin', { max: 15, optional: true, nullable: true, upper: true, re: [/^$|^[0-9]{2}[A-Za-z0-9]{13}$/, 'A GSTIN has 15 characters, starting with the 2-digit state code'] });
      const isActive = create ? undefined : v.bool('isActive');
      return { code, name, address, gstin, isActive };
    };
    const codeFree = (code: string, except?: string) => {
      if (mine.some((x) => x.code === code && x.id !== except)) throw conflict(`A unit with code ${code} already exists`);
    };
    if (method === 'POST' && seg.length === 2) {
      admin();
      const v = new V(body);
      const f = fields(v, true);
      v.done();
      codeFree(f.code!);
      const at = nowIso();
      const x: DbUnit = { id: uuid(), companyId: cid, code: f.code!, name: f.name!, address: f.address || null, gstin: f.gstin || null, isActive: true, isDefault: false, createdAt: at, updatedAt: at };
      u.list.push(x);
      return ok(expandUnit(x), 201);
    }
    if (method === 'PATCH' && seg.length === 3) {
      admin();
      const x = mine.find((y) => y.id === seg[2]);
      if (!x) throw notFound('Unit not found');
      const v = new V(body);
      const f = fields(v, false);
      v.done();
      if (f.code) codeFree(f.code, x.id);
      if (f.isActive === false) {
        if (x.isDefault) throw badRequest('The default unit can’t be closed');
        if (db.warehouses.some((w) => w.unitId === x.id && w.isActive)) throw badRequest('Move its warehouses to another unit, or close them, first');
      }
      if (f.code) x.code = f.code;
      if (f.name) x.name = f.name;
      if (f.address !== undefined) x.address = f.address || null;
      if (f.gstin !== undefined) x.gstin = f.gstin || null;
      if (f.isActive !== undefined) x.isActive = f.isActive;
      x.updatedAt = nowIso();
      return ok(expandUnit(x));
    }
    return null;
  }

  const inTransit = (productId: string) => u.transfers
    .filter((t) => t.companyId === cid && t.status === 'IN_TRANSIT')
    .reduce((a, t) => a + t.lines.filter((l) => l.productId === productId).reduce((b, l) => b + l.quantity, 0), 0);

  if (isByUnit && method === 'GET' && seg.length === 3) {
    const v = new V(q);
    const search = v.str('search', { min: 1, max: 200, optional: true });
    const pg = v.paging();
    v.done();
    const rows: UnitStockRow[] = db.products
      .filter((p) => p.companyId === cid && (!search || contains(p.sku, search) || contains(p.name, search)))
      .map((p) => {
        const byWh = db.warehouses.filter((w) => w.companyId === cid)
          .map((w) => ({ w, q: db.stock[`${p.id}:${w.id}`]?.q ?? 0 }))
          .filter((x) => x.q !== 0);
        const unitsOut = mine.filter((x) => x.isActive || byWh.some((b) => b.w.unitId === x.id))
          .sort((a, b) => a.code.localeCompare(b.code))
          .map((x) => {
            const ws = byWh.filter((b) => b.w.unitId === x.id).sort((a, b) => a.w.code.localeCompare(b.w.code));
            return { unit: unitRef(x), quantity: F(ws.reduce((a, b) => a + b.q, 0)), warehouses: ws.map((b) => ({ warehouse: whRef(db, b.w.id), quantity: F(b.q) })) };
          });
        const transit = inTransit(p.id);
        return { product: productRef(db, p.id), total: F(byWh.reduce((a, b) => a + b.q, 0)), inTransit: F(transit), units: unitsOut };
      })
      .filter((r) => Number(r.total) !== 0 || Number(r.inTransit) !== 0)
      .sort((a, b) => a.product.sku.localeCompare(b.product.sku));
    return ok(paginate(rows, pg));
  }

  // ── Unit transfers ──
  const all = u.transfers.filter((t) => t.companyId === cid);
  const expand = (t: DbTransfer): UnitTransfer => {
    const name = (id: string | null) => { const x = id ? db.users.find((y) => y.id === id) : undefined; return x ? `${x.firstName} ${x.lastName}` : null; };
    return {
      id: t.id, number: t.number, status: t.status,
      fromUnit: unitRef(unitOf(db, t.fromWarehouseId)!), toUnit: unitRef(unitOf(db, t.toWarehouseId)!),
      fromWarehouse: whRef(db, t.fromWarehouseId), toWarehouse: whRef(db, t.toWarehouseId),
      lines: t.lines.map((l) => ({ product: productRef(db, l.productId), quantity: F(l.quantity), received: F(l.received) })),
      vehicle: t.vehicle, note: t.note, createdBy: name(t.createdById) ?? '', createdAt: t.createdAt,
      decidedBy: name(t.decidedById), decidedAt: t.decidedAt, decisionNote: t.decisionNote,
    };
  };
  if (method === 'GET' && seg.length === 2) {
    const v = new V(q);
    const status = v.oneOf<UnitTransferStatus>('status', ['IN_TRANSIT', 'RECEIVED', 'RECEIVED_SHORT', 'CANCELLED']);
    const unitId = v.uuid('unitId', true);
    const pg = v.paging();
    v.done();
    const items = all
      .filter((t) => (!status || t.status === status) && (!unitId || unitOf(db, t.fromWarehouseId)?.id === unitId || unitOf(db, t.toWarehouseId)?.id === unitId))
      .sort((a, b) => b.number.localeCompare(a.number))
      .map(expand);
    return ok(paginate(items, pg));
  }
  if (method === 'POST' && seg.length === 2) {
    needOn();
    const v = new V(body);
    const fromWarehouseId = v.uuid('fromWarehouseId');
    const toWarehouseId = v.uuid('toWarehouseId');
    const vehicle = v.str('vehicle', { max: 50, optional: true, nullable: true });
    const note = v.str('note', { max: 1000, optional: true, nullable: true });
    const raw = body.lines;
    if (!Array.isArray(raw) || !raw.length) v.errors.lines = ['Add at least one item'];
    const lines = (Array.isArray(raw) ? raw : []).map((r, i) => {
      const lv = new V((r ?? {}) as Record<string, unknown>);
      const l = { productId: lv.uuid('productId')!, quantity: lv.decimal('quantity', 3, { positive: true })! };
      for (const [k, e] of Object.entries(lv.errors)) (v.errors[`lines.${i}.${k}`] ??= []).push(...e);
      return l;
    });
    const wh = (id: string | undefined, field: string) => {
      const w = id ? db.warehouses.find((x) => x.id === id && x.companyId === cid) : undefined;
      if (id && !w) (v.errors[field] ??= []).push('Warehouse not found');
      else if (w && !w.isActive) (v.errors[field] ??= []).push(`${w.name} is deactivated`);
      return w;
    };
    const from = wh(fromWarehouseId, 'fromWarehouseId');
    const to = wh(toWarehouseId, 'toWarehouseId');
    if (from && to && from.unitId === to.unitId) (v.errors.toWarehouseId ??= []).push('Both warehouses are in the same unit: use a plain transfer in Movements');
    if (new Set(lines.map((l) => l.productId)).size < lines.length) (v.errors.lines ??= []).push('Each item once, please');
    v.done();
    // Check all lines first so the message names every short item.
    const short = lines.map((l) => ({ l, have: db.stock[`${l.productId}:${from!.id}`]?.q ?? 0 })).filter((x) => x.have < M(x.l.quantity));
    if (short.length) {
      throw new HttpError(409, 'INSUFFICIENT_STOCK', `Not enough in ${from!.name}: ${short.map((x) => `${productRef(db, x.l.productId).sku} has ${F(x.have)}, ${x.l.quantity} asked`).join('; ')}`);
    }
    const t = send(db, u, cid, me.id, from!.id, to!.id, lines.map((l) => ({ productId: l.productId, quantity: M(l.quantity) })), vehicle || null, note || null);
    return ok(expand(t), 201);
  }
  const t = all.find((x) => x.id === seg[2]);
  if (!t) throw notFound('Unit transfer not found');
  if (method === 'GET' && seg.length === 3) return ok(expand(t));
  if (method !== 'POST' || seg.length !== 4) return null;
  if (t.status !== 'IN_TRANSIT') throw conflict(`${t.number} has been ${t.status === 'CANCELLED' ? 'cancelled' : 'received'} already`);
  if (seg[3] === 'receive') {
    const v = new V(body);
    const note = v.str('note', { max: 1000, optional: true, nullable: true });
    const raw = Array.isArray(body.lines) ? body.lines : null;
    const received = t.lines.map((l, i) => {
      const r = raw?.find((x) => (x as Record<string, unknown>)?.productId === l.productId) as Record<string, unknown> | undefined;
      if (!r) return l.quantity;
      const lv = new V(r);
      lv.uuid('productId');
      const got = lv.decimal('received', 3);
      for (const [k, e] of Object.entries(lv.errors)) (v.errors[`lines.${i}.${k}`] ??= []).push(...e);
      const m = got ? M(got) : 0;
      if (m > l.quantity) (v.errors[`lines.${i}.received`] ??= []).push(`Only ${F(l.quantity)} ${productRef(db, l.productId).unit} were sent`);
      return m;
    });
    const short = received.some((r, i) => r < t.lines[i].quantity);
    if (short && !note) (v.errors.note ??= []).push('Less arrived than was sent: say what happened');
    v.done();
    receive(db, t, me.id, received, note || null);
    return ok(expand(t));
  }
  if (seg[3] === 'cancel') {
    if (me.role !== 'ADMIN' && me.role !== 'MANAGER') throw forbidden('Only admins and managers can cancel a unit transfer');
    const v = new V(body);
    const note = v.str('note', { min: 1, max: 1000 });
    v.done();
    for (const l of t.lines) {
      move(db, cid, me.id, { type: 'RECEIPT', productId: l.productId, warehouseId: t.fromWarehouseId, quantity: F(l.quantity), reference: t.number, note: 'Unit transfer cancelled: back in stock' });
    }
    t.status = 'CANCELLED'; t.decidedById = me.id; t.decidedAt = nowIso(); t.decisionNote = note!;
    return ok(expand(t));
  }
  return null;
}

/** A plain transfer between units would skip the challan. */
export function checkPlainTransfer(db: Db, cid: string, fromId: string, toId: string) {
  if (!unitsEnabled(db, cid)) return;
  const a = unitOf(db, fromId);
  const b = unitOf(db, toId);
  if (a && b && a.id !== b.id) {
    throw badRequest('Validation failed', { toWarehouseId: [`${whRef(db, toId).code} is in ${b.name}: send it with a unit transfer challan instead`] });
  }
}

/** For warehouse create and edit: the unit it belongs to. */
export function unitForWarehouse(db: Db, cid: string, unitId: string | undefined | null, errors: Record<string, string[]>): string | undefined {
  const u = units(db as WithUnits);
  if (unitId === undefined || unitId === null || unitId === '') return undefined;
  const x = u.list.find((y) => y.id === unitId && y.companyId === cid);
  if (!x) { (errors.unitId ??= []).push('Unit not found'); return undefined; }
  if (!x.isActive) { (errors.unitId ??= []).push(`${x.name} is closed`); return undefined; }
  return x.id;
}
export const defaultUnitId = (db: Db, cid: string) => defaultUnit(units(db as WithUnits), cid)?.id;
