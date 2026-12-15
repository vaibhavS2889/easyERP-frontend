/**
 * In-browser stand-in for easyERP-backend, used when no API URL is configured.
 * It implements the same routes, validation rules, role checks, error shapes and
 * sample data (prisma/seed.ts) so the app behaves the same against either.
 * Data persists in localStorage. Passwords are kept in plain text: demo only.
 */
import type { Request, Response, Transport } from './client';
import type { Movement, MovementType, Product, Role, User, Warehouse } from './types';

// ─── Decimals as integers (thousandths), so stock maths has no float error ───

const SCALE = 1000;
const toMilli = (s: string) => {
  const [i, f = ''] = s.split('.');
  return Number(i) * SCALE + Number((f + '000').slice(0, 3));
};
const fromMilli = (m: number) => {
  const sign = m < 0 ? '-' : '';
  const a = Math.abs(m);
  const f = String(a % SCALE).padStart(3, '0').replace(/0+$/, '');
  return sign + Math.floor(a / SCALE) + (f ? '.' + f : '');
};
/** Normalise like Prisma's Decimal#toString: "0.80" → "0.8", "200.000" → "200". */
const norm = (s: string) => fromMilli(toMilli(s));

// ─── Stored data ───

interface DbUser extends User { password: string }
interface DbToken { token: string; userId: string; expiresAt: number; revokedAt: number | null }
interface DbMovement {
  id: string; type: MovementType; productId: string; fromWarehouseId: string | null; toWarehouseId: string | null;
  quantity: string; reference: string | null; note: string | null; createdById: string; createdAt: string;
}
interface Db {
  version: number;
  users: DbUser[];
  tokens: DbToken[];
  products: Product[];
  warehouses: Warehouse[];
  /** key `${productId}:${warehouseId}` → { milli, updatedAt } */
  stock: Record<string, { q: number; updatedAt: string }>;
  movements: DbMovement[];
}

const DB_KEY = 'easyerp:demo-api:v1';
const ACCESS_TTL = 15 * 60 * 1000;
const REFRESH_TTL = 7 * 24 * 60 * 60 * 1000;

const uuid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

// ─── Errors, matching src/lib/errors.ts and the validate middleware ───

class HttpError extends Error {
  /** Keep the request's changes even though it fails (refresh-token reuse revokes every session). */
  commit = false;
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
const badRequest = (m: string, d?: unknown) => new HttpError(400, 'BAD_REQUEST', m, d);
const unauthorized = (m = 'Authentication required') => new HttpError(401, 'UNAUTHORIZED', m);
const forbidden = (m = 'You do not have permission to perform this action') => new HttpError(403, 'FORBIDDEN', m);
const notFound = (m = 'Resource not found') => new HttpError(404, 'NOT_FOUND', m);
const conflict = (m: string) => new HttpError(409, 'CONFLICT', m);

/** Collects field errors like zod's flattenError(...).fieldErrors. */
class V {
  errors: Record<string, string[]> = {};
  constructor(private src: Record<string, unknown>) {}
  private add(k: string, m: string) { (this.errors[k] ??= []).push(m); }
  has(k: string) { return this.src[k] !== undefined; }

  str(k: string, o: { min?: number; max: number; optional?: boolean; nullable?: boolean; re?: [RegExp, string]; upper?: boolean; lower?: boolean }) {
    const v = this.src[k];
    if (v === undefined) { if (!o.optional) this.add(k, 'Invalid input: expected string, received undefined'); return undefined; }
    if (v === null) { if (!o.nullable) this.add(k, 'Invalid input: expected string, received null'); return null; }
    if (typeof v !== 'string') { this.add(k, 'Invalid input: expected string'); return undefined; }
    let s = v.trim();
    if (o.min !== undefined && s.length < o.min) this.add(k, `Too small: expected string to have >=${o.min} characters`);
    if (s.length > o.max) this.add(k, `Too big: expected string to have <=${o.max} characters`);
    if (o.re && s && !o.re[0].test(s)) this.add(k, o.re[1]);
    if (o.upper) s = s.toUpperCase();
    if (o.lower) s = s.toLowerCase();
    return s;
  }
  email(k: string, optional = false) {
    const v = this.src[k];
    if (v === undefined && optional) return undefined;
    if (typeof v !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { this.add(k, 'Invalid email address'); return undefined; }
    return v.toLowerCase();
  }
  password(k: string) {
    const v = this.src[k];
    if (typeof v !== 'string') { this.add(k, 'Invalid input: expected string'); return undefined; }
    if (v.length < 8) this.add(k, 'Password must be at least 8 characters');
    if (v.length > 72) this.add(k, 'Password must be at most 72 characters');
    if (!/[A-Za-z]/.test(v)) this.add(k, 'Password must contain a letter');
    if (!/[0-9]/.test(v)) this.add(k, 'Password must contain a digit');
    return v;
  }
  decimal(k: string, scale: number, o: { optional?: boolean; nullable?: boolean; positive?: boolean } = {}) {
    const v = this.src[k];
    if (v === undefined) { if (!o.optional) this.add(k, 'Invalid input'); return undefined; }
    if (v === null) { if (!o.nullable) this.add(k, 'Invalid input'); return null; }
    if (typeof v !== 'number' && typeof v !== 'string') { this.add(k, 'Invalid input'); return undefined; }
    const s = String(v).trim();
    if (!new RegExp(`^\\d{1,12}(\\.\\d{1,${scale}})?$`).test(s)) { this.add(k, `Must be a non-negative number with at most ${scale} decimals`); return undefined; }
    if (o.positive && toMilli(s) <= 0) { this.add(k, 'Must be greater than 0'); return undefined; }
    return norm(s);
  }
  bool(k: string) {
    const v = this.src[k];
    if (v === undefined) return undefined;
    if (typeof v !== 'boolean') { this.add(k, 'Invalid input: expected boolean'); return undefined; }
    return v;
  }
  oneOf<T extends string>(k: string, values: readonly T[], optional = true): T | undefined {
    const v = this.src[k];
    if (v === undefined && optional) return undefined;
    if (!values.includes(v as T)) { this.add(k, `Invalid option: expected one of ${values.map((x) => `"${x}"`).join('|')}`); return undefined; }
    return v as T;
  }
  uuid(k: string, optional = false) {
    const v = this.src[k];
    if (v === undefined && optional) return undefined;
    if (typeof v !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) { this.add(k, 'Invalid UUID'); return undefined; }
    return v;
  }
  /** Query-string flag "true"/"false". */
  flag(k: string) {
    const v = this.src[k];
    if (v === undefined) return undefined;
    if (v !== 'true' && v !== 'false') { this.add(k, 'Invalid option: expected one of "true"|"false"'); return undefined; }
    return v === 'true';
  }
  date(k: string) {
    const v = this.src[k];
    if (v === undefined) return undefined;
    const t = Date.parse(String(v));
    if (Number.isNaN(t)) { this.add(k, 'Invalid input: expected date, received Date'); return undefined; }
    return t;
  }
  paging() {
    const num = (k: string, def: number, max?: number) => {
      const v = this.src[k];
      if (v === undefined || v === '') return def;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) { this.add(k, 'Too small: expected number to be >=1'); return def; }
      if (max && n > max) { this.add(k, `Too big: expected number to be <=${max}`); return def; }
      return n;
    };
    return { page: num('page', 1), pageSize: num('pageSize', 20, 100) };
  }
  done() {
    if (Object.keys(this.errors).length) throw badRequest('Validation failed', this.errors);
  }
}

const paginate = <T>(items: T[], q: { page: number; pageSize: number }) => ({
  items: items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
  page: q.page,
  pageSize: q.pageSize,
  total: items.length,
  totalPages: Math.ceil(items.length / q.pageSize),
});
const contains = (hay: string | null | undefined, needle: string) => (hay ?? '').toLowerCase().includes(needle.toLowerCase());
const publicUser = ({ password: _p, ...u }: DbUser): User => u;

// ─── Sample data, as in easyERP-backend prisma/seed.ts ───

function seed(): Db {
  const db: Db = { version: 1, users: [], tokens: [], products: [], warehouses: [], stock: {}, movements: [] };
  const base = Date.now() - 14 * 86400000;
  const at = (dayOffset: number, minutes = 0) => new Date(base + dayOffset * 86400000 + minutes * 60000).toISOString();

  const user = (email: string, password: string, role: Role, firstName: string, lastName: string, i: number, isActive = true): DbUser => ({
    id: uuid(), email, password, role, firstName, lastName, isActive, lastLoginAt: null, createdAt: at(0, i), updatedAt: at(0, i),
  });
  const admin = user('admin@easyerp.local', 'ChangeMe123!', 'ADMIN', 'System', 'Admin', 0);
  db.users.push(admin,
    user('manager@easyerp.local', 'Demo1234!', 'MANAGER', 'Meera', 'Manager', 1),
    user('employee@easyerp.local', 'Demo1234!', 'EMPLOYEE', 'Esha', 'Employee', 2),
    user('inactive@easyerp.local', 'Demo1234!', 'EMPLOYEE', 'Ian', 'Inactive', 3, false));

  const wh = (code: string, name: string, address: string | null, isActive = true): Warehouse =>
    ({ id: uuid(), code, name, address, isActive, createdAt: at(0, 5), updatedAt: at(0, 5) });
  const main = wh('MAIN', 'Main Warehouse', '12 Industrial Estate, Pune');
  const east = wh('EAST', 'East Depot', '45 Ring Road, Kolkata');
  db.warehouses.push(main, east, wh('OLD', 'Old Store (closed)', null, false));

  const rows = [
    ['BOLT-M8', 'Hex Bolt M8 x 40mm', 'Fasteners', 'pcs', '0.12', '0.25', '500', '2000', '600'],
    ['NUT-M8', 'Hex Nut M8', 'Fasteners', 'pcs', '0.05', '0.10', '500', '1800', '500'],
    ['WASH-M8', 'Flat Washer M8', 'Fasteners', 'pcs', '0.02', '0.05', '1000', '400', '0'],
    ['CABLE-2.5', 'Copper Cable 2.5 sq mm', 'Electrical', 'm', '0.80', '1.40', '200', '750.5', '150'],
    ['SW-1G', 'Single Gang Switch', 'Electrical', 'pcs', '1.10', '2.20', '50', '30', '0'],
    ['PAINT-WHT-4L', 'White Emulsion Paint 4 L', 'Paints', 'can', '9.50', '15.00', '20', '64', '24'],
    ['GLOVE-L', 'Work Gloves, Large', 'Safety', 'pair', '1.50', '3.00', '40', '120', '40'],
    ['HELMET-Y', 'Safety Helmet, Yellow', 'Safety', 'pcs', '4.00', '7.50', '10', '0', '0'],
  ] as const;

  // Spread the sample history over two weeks so the dashboard has something to show.
  rows.forEach(([sku, name, category, unit, cost, sale, reorder, received, transferred], i) => {
    const p: Product = {
      id: uuid(), sku, name, description: null, category, unit, costPrice: norm(cost), salePrice: norm(sale),
      reorderLevel: norm(reorder), isActive: true, createdAt: at(0, 10 + i), updatedAt: at(0, 10 + i),
    };
    db.products.push(p);
    if (Number(received) > 0) move(db, admin.id, { type: 'RECEIPT', productId: p.id, warehouseId: main.id, quantity: received, reference: 'OPENING-STOCK', note: 'Sample opening stock' }, at(0, 30 + i));
    if (Number(transferred) > 0) move(db, admin.id, { type: 'TRANSFER', productId: p.id, fromWarehouseId: main.id, toWarehouseId: east.id, quantity: transferred, reference: 'TR-0001' }, at(3, i * 7));
  });
  const id = (sku: string) => db.products.find((p) => p.sku === sku)!.id;
  move(db, admin.id, { type: 'ISSUE', productId: id('BOLT-M8'), warehouseId: main.id, quantity: '150', reference: 'JOB-1042', note: 'Issued to assembly line' }, at(8, 600));
  move(db, admin.id, { type: 'ISSUE', productId: id('PAINT-WHT-4L'), warehouseId: east.id, quantity: '4', reference: 'JOB-1043' }, at(11, 660));
  move(db, admin.id, { type: 'ADJUSTMENT', productId: id('GLOVE-L'), warehouseId: main.id, countedQuantity: '78', note: 'Cycle count: 2 pairs damaged' }, at(13, 540));
  return db;
}

// ─── Stock movements, as in movements.service.ts ───

type MoveInput =
  | { type: 'RECEIPT' | 'ISSUE'; productId: string; warehouseId: string; quantity: string; reference?: string; note?: string }
  | { type: 'TRANSFER'; productId: string; fromWarehouseId: string; toWarehouseId: string; quantity: string; reference?: string; note?: string }
  | { type: 'ADJUSTMENT'; productId: string; warehouseId: string; countedQuantity: string; reference?: string; note: string };

function move(db: Db, userId: string, input: MoveInput, when = nowIso()): DbMovement {
  const product = db.products.find((p) => p.id === input.productId);
  if (!product) throw notFound('Product not found');
  if (!product.isActive) throw badRequest('Product is inactive');
  const whIds = input.type === 'TRANSFER' ? [input.fromWarehouseId, input.toWarehouseId] : [input.warehouseId];
  const whs = whIds.map((id) => db.warehouses.find((w) => w.id === id));
  if (whs.some((w) => !w)) throw notFound('Warehouse not found');
  if (whs.some((w) => !w!.isActive)) throw badRequest('Warehouse is inactive');

  const key = (w: string) => `${input.productId}:${w}`;
  for (const w of whIds) db.stock[key(w)] ??= { q: 0, updatedAt: when };
  const get = (w: string) => db.stock[key(w)].q;
  const set = (w: string, q: number) => { db.stock[key(w)] = { q, updatedAt: when }; };
  const short = (available: number, requested: number) =>
    new HttpError(409, 'INSUFFICIENT_STOCK', 'Insufficient stock', { available: fromMilli(available), requested: fromMilli(requested) });

  let from: string | null = null;
  let to: string | null = null;
  let qty: number;
  switch (input.type) {
    case 'RECEIPT':
      qty = toMilli(input.quantity);
      set(input.warehouseId, get(input.warehouseId) + qty);
      to = input.warehouseId;
      break;
    case 'ISSUE': {
      qty = toMilli(input.quantity);
      const available = get(input.warehouseId);
      if (available < qty) throw short(available, qty);
      set(input.warehouseId, available - qty);
      from = input.warehouseId;
      break;
    }
    case 'TRANSFER': {
      qty = toMilli(input.quantity);
      const available = get(input.fromWarehouseId);
      if (available < qty) throw short(available, qty);
      set(input.fromWarehouseId, available - qty);
      set(input.toWarehouseId, get(input.toWarehouseId) + qty);
      from = input.fromWarehouseId;
      to = input.toWarehouseId;
      break;
    }
    case 'ADJUSTMENT': {
      const counted = toMilli(input.countedQuantity);
      const delta = counted - get(input.warehouseId);
      if (delta === 0) throw badRequest('Counted quantity matches stock on hand; nothing to adjust');
      set(input.warehouseId, counted);
      if (delta > 0) to = input.warehouseId; else from = input.warehouseId;
      qty = Math.abs(delta);
      break;
    }
  }
  const m: DbMovement = {
    id: uuid(), type: input.type, productId: input.productId, fromWarehouseId: from, toWarehouseId: to,
    quantity: fromMilli(qty), reference: input.reference ?? null, note: input.note ?? null, createdById: userId, createdAt: when,
  };
  db.movements.push(m);
  return m;
}

// ─── The server ───

export class DemoServer {
  private db: Db;

  constructor(private readonly key = DB_KEY, private readonly persist = true) {
    this.db = this.load();
  }

  private load(): Db {
    if (this.persist) {
      try {
        const raw = localStorage.getItem(this.key);
        if (raw) {
          const db = JSON.parse(raw) as Db;
          if (db.version === 1) return db;
        }
      } catch { /* reseed */ }
    }
    const db = seed();
    this.save(db);
    return db;
  }

  private save(db = this.db) {
    if (this.persist) {
      try { localStorage.setItem(this.key, JSON.stringify(db)); } catch { /* storage full: keep in memory */ }
    }
  }

  /** Back to the sample data. Everyone is signed out. */
  reset() {
    this.db = seed();
    this.save();
  }

  transport: Transport = async (req) => {
    if (this.persist) await new Promise((r) => setTimeout(r, 120)); // feel like a network call
    // Work on a copy: a request that fails half-way changes nothing, like a database transaction.
    const draft = structuredClone(this.db);
    try {
      const out = this.handle(draft, req);
      if (req.method !== 'GET') { this.db = draft; this.save(); }
      return structuredClone(out);
    } catch (e) {
      if (e instanceof HttpError && e.commit) { this.db = draft; this.save(); }
      if (e instanceof HttpError) return { status: e.status, body: { error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } } };
      console.error(e);
      return { status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } } };
    }
  };

  private handle(db: Db, req: Request): Response {
    const { method, path } = req;
    const q = (req.query ?? {}) as Record<string, unknown>;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ok = (b: unknown, status = 200): Response => ({ status, body: b });
    const seg = path.split('/').filter(Boolean);

    if (path === '/health') return ok({ status: 'ok' });
    if (path === '/auth/login' && method === 'POST') return ok(this.login(db, body));
    if (path === '/auth/refresh' && method === 'POST') return ok(this.refresh(db, body));
    if (path === '/auth/logout' && method === 'POST') {
      const t = db.tokens.find((x) => x.token === body.refreshToken && !x.revokedAt);
      if (t) t.revokedAt = Date.now();
      return ok(null, 204);
    }

    const me = this.authenticate(db, req.token);
    const canManage = me.role === 'ADMIN' || me.role === 'MANAGER';
    const need = (...roles: Role[]) => { if (!roles.includes(me.role)) throw forbidden(); };
    const idParam = (s: string) => { const v = new V({ id: s }); const id = v.uuid('id'); v.done(); return id!; };

    // Auth (signed in)
    if (path === '/auth/me' && method === 'GET') return ok(publicUser(me));
    if (path === '/auth/change-password' && method === 'POST') {
      const v = new V(body);
      const current = v.str('currentPassword', { min: 1, max: 1000 });
      const next = v.password('newPassword');
      v.done();
      if (current !== me.password) throw badRequest('Current password is incorrect');
      me.password = next!;
      this.revokeAll(db, me.id);
      return ok(null, 204);
    }

    // Users
    if (seg[0] === 'users') {
      if (path === '/users/me' && method === 'PATCH') {
        const v = new V(body);
        const firstName = v.str('firstName', { min: 1, max: 100, optional: true });
        const lastName = v.str('lastName', { min: 1, max: 100, optional: true });
        v.done();
        if (firstName === undefined && lastName === undefined) throw badRequest('Validation failed', {});
        Object.assign(me, firstName !== undefined ? { firstName } : {}, lastName !== undefined ? { lastName } : {}, { updatedAt: nowIso() });
        return ok(publicUser(me));
      }
      if (seg.length === 1 && method === 'GET') {
        need('ADMIN', 'MANAGER');
        const v = new V(q);
        const search = v.str('search', { min: 1, max: 1000, optional: true });
        const role = v.oneOf<Role>('role', ['ADMIN', 'MANAGER', 'EMPLOYEE']);
        const isActive = v.flag('isActive');
        const pg = v.paging();
        v.done();
        const items = db.users
          .filter((u) => (role ? u.role === role : true) && (isActive === undefined ? true : u.isActive === isActive))
          .filter((u) => !search || contains(u.email, search) || contains(u.firstName, search) || contains(u.lastName, search))
          .map((u, i) => ({ u, i }))
          .sort((a, b) => b.u.createdAt.localeCompare(a.u.createdAt) || b.i - a.i)
          .map(({ u }) => publicUser(u));
        return ok(paginate(items, pg));
      }
      if (seg.length === 1 && method === 'POST') {
        need('ADMIN');
        const v = new V(body);
        const email = v.email('email');
        const password = v.password('password');
        const firstName = v.str('firstName', { min: 1, max: 100 });
        const lastName = v.str('lastName', { min: 1, max: 100 });
        const role = v.oneOf<Role>('role', ['ADMIN', 'MANAGER', 'EMPLOYEE']) ?? 'EMPLOYEE';
        v.done();
        if (db.users.some((u) => u.email === email)) throw conflict('A user with this email already exists');
        const t = nowIso();
        const u: DbUser = { id: uuid(), email: email!, password: password!, firstName: firstName!, lastName: lastName!, role, isActive: true, lastLoginAt: null, createdAt: t, updatedAt: t };
        db.users.push(u);
        return ok(publicUser(u), 201);
      }
      const id = idParam(seg[1]);
      const target = () => { const u = db.users.find((x) => x.id === id); if (!u) throw notFound('User not found'); return u; };
      if (seg.length === 2 && method === 'GET') {
        if (me.role === 'EMPLOYEE' && me.id !== id) throw forbidden();
        return ok(publicUser(target()));
      }
      if (seg.length === 2 && method === 'PATCH') {
        need('ADMIN');
        const v = new V(body);
        const patch = {
          email: v.email('email', true),
          firstName: v.str('firstName', { min: 1, max: 100, optional: true }) ?? undefined,
          lastName: v.str('lastName', { min: 1, max: 100, optional: true }) ?? undefined,
          role: v.oneOf<Role>('role', ['ADMIN', 'MANAGER', 'EMPLOYEE']),
          isActive: v.bool('isActive'),
        };
        v.done();
        return ok(this.updateUser(db, me.id, target(), patch));
      }
      if (seg.length === 2 && method === 'DELETE') {
        need('ADMIN');
        return ok(this.updateUser(db, me.id, target(), { isActive: false }));
      }
      if (seg[2] === 'reset-password' && method === 'POST') {
        need('ADMIN');
        const v = new V(body);
        const password = v.password('password');
        v.done();
        const u = target();
        u.password = password!;
        this.revokeAll(db, u.id);
        return ok(null, 204);
      }
    }

    // Inventory
    if (seg[0] === 'inventory') {
      const res = seg[1];
      if (res === 'products') return this.products(db, req, seg, q, body, canManage, idParam);
      if (res === 'warehouses') return this.warehouses(db, req, seg, q, body, canManage, idParam);
      if (res === 'stock' && method === 'GET' && seg[2] === 'low') return ok({ items: this.lowStock(db) });
      if (res === 'stock' && method === 'GET' && seg.length === 2) {
        const v = new V(q);
        const productId = v.uuid('productId', true);
        const warehouseId = v.uuid('warehouseId', true);
        const search = v.str('search', { min: 1, max: 1000, optional: true });
        const includeZero = v.flag('includeZero') ?? false;
        const pg = v.paging();
        v.done();
        const rows = Object.entries(db.stock)
          .map(([k, s]) => {
            const [pid, wid] = k.split(':');
            const p = db.products.find((x) => x.id === pid)!;
            const w = db.warehouses.find((x) => x.id === wid)!;
            return { product: { id: p.id, sku: p.sku, name: p.name, unit: p.unit }, warehouse: { id: w.id, code: w.code, name: w.name }, q: s.q, updatedAt: s.updatedAt };
          })
          .filter((r) => (!productId || r.product.id === productId) && (!warehouseId || r.warehouse.id === warehouseId) && (includeZero || r.q > 0))
          .filter((r) => !search || contains(r.product.sku, search) || contains(r.product.name, search))
          .sort((a, b) => a.product.sku.localeCompare(b.product.sku) || a.warehouse.code.localeCompare(b.warehouse.code))
          .map(({ q: qty, ...r }) => ({ product: r.product, warehouse: r.warehouse, quantity: fromMilli(qty), updatedAt: r.updatedAt }));
        return ok(paginate(rows, pg));
      }
      if (res === 'movements') {
        if (method === 'GET' && seg.length === 2) {
          const v = new V(q);
          const productId = v.uuid('productId', true);
          const warehouseId = v.uuid('warehouseId', true);
          const type = v.oneOf<MovementType>('type', ['RECEIPT', 'ISSUE', 'TRANSFER', 'ADJUSTMENT']);
          const from = v.date('from');
          const to = v.date('to');
          const pg = v.paging();
          v.done();
          const items = db.movements
            .filter((m) => (!productId || m.productId === productId) && (!type || m.type === type))
            .filter((m) => !warehouseId || m.fromWarehouseId === warehouseId || m.toWarehouseId === warehouseId)
            .filter((m) => (from === undefined || Date.parse(m.createdAt) >= from) && (to === undefined || Date.parse(m.createdAt) <= to))
            // Newest first; entries in the same millisecond keep the order they were recorded in.
            .map((m, i) => ({ m, i }))
            .sort((a, b) => b.m.createdAt.localeCompare(a.m.createdAt) || b.i - a.i)
            .map(({ m }) => this.expand(db, m));
          return ok(paginate(items, pg));
        }
        if (method === 'GET' && seg.length === 3) {
          const m = db.movements.find((x) => x.id === idParam(seg[2]));
          if (!m) throw notFound('Stock movement not found');
          return ok(this.expand(db, m));
        }
        if (method === 'POST' && seg.length === 2) {
          const input = this.movementBody(body);
          if (input.type === 'ADJUSTMENT' && me.role === 'EMPLOYEE') throw forbidden('Only admins and managers can adjust stock');
          return ok(this.expand(db, move(db, me.id, input)), 201);
        }
      }
    }

    throw new HttpError(404, 'NOT_FOUND', `Route ${method} ${path} not found`);
  }

  private login(db: Db, body: Record<string, unknown>) {
    const v = new V(body);
    const email = v.email('email');
    v.str('password', { min: 1, max: 200 });
    v.done();
    const u = db.users.find((x) => x.email === email);
    if (!u || u.password !== body.password || !u.isActive) throw unauthorized('Invalid email or password');
    u.lastLoginAt = nowIso();
    return { ...this.issue(db, u), user: publicUser(u) };
  }

  private issue(db: Db, u: DbUser) {
    const token = `demo-refresh.${uuid()}`;
    db.tokens.push({ token, userId: u.id, expiresAt: Date.now() + REFRESH_TTL, revokedAt: null });
    return { accessToken: `demo-access.${u.id}.${Date.now() + ACCESS_TTL}.${uuid()}`, refreshToken: token, tokenType: 'Bearer' as const, expiresIn: '15m' };
  }

  private refresh(db: Db, body: Record<string, unknown>) {
    const v = new V(body);
    v.str('refreshToken', { min: 1, max: 1000 });
    v.done();
    const t = db.tokens.find((x) => x.token === body.refreshToken);
    if (!t) throw unauthorized('Invalid refresh token');
    if (t.revokedAt) {
      this.revokeAll(db, t.userId);
      const e = unauthorized('Invalid refresh token');
      e.commit = true;
      throw e;
    }
    const u = db.users.find((x) => x.id === t.userId);
    if (t.expiresAt <= Date.now() || !u?.isActive) throw unauthorized('Invalid refresh token');
    t.revokedAt = Date.now();
    return this.issue(db, u);
  }

  private revokeAll(db: Db, userId: string) {
    for (const t of db.tokens) if (t.userId === userId && !t.revokedAt) t.revokedAt = Date.now();
  }

  private authenticate(db: Db, token?: string): DbUser {
    if (!token) throw unauthorized();
    const [kind, userId, exp] = token.split('.');
    const u = db.users.find((x) => x.id === userId);
    if (kind !== 'demo-access' || !u || !u.isActive || Number(exp) < Date.now()) throw unauthorized('Invalid or expired token');
    return u;
  }

  private updateUser(db: Db, actorId: string, u: DbUser, patch: { email?: string; firstName?: string; lastName?: string; role?: Role; isActive?: boolean }) {
    const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    if (!Object.keys(set).length) throw badRequest('Validation failed', {});
    if (actorId === u.id && patch.role !== undefined && patch.role !== 'ADMIN') throw badRequest('You cannot remove your own admin role');
    if (actorId === u.id && patch.isActive === false) throw badRequest('You cannot deactivate your own account');
    if (patch.email && db.users.some((x) => x.email === patch.email && x.id !== u.id)) throw conflict('A record with this value already exists');
    Object.assign(u, set, { updatedAt: nowIso() });
    if (patch.isActive === false) this.revokeAll(db, u.id);
    return publicUser(u);
  }

  private products(db: Db, req: Request, seg: string[], q: Record<string, unknown>, body: Record<string, unknown>, canManage: boolean, idParam: (s: string) => string): Response {
    const fields = (v: V, create: boolean) => {
      const out: Partial<Product> = {};
      const sku = v.str('sku', { min: 1, max: 64, optional: !create, re: [/^[A-Za-z0-9._-]+$/, 'SKU may only contain letters, digits, ".", "_" and "-"'], upper: true });
      const name = v.str('name', { min: 1, max: 200, optional: !create });
      const description = v.str('description', { max: 2000, optional: true, nullable: true });
      const category = v.str('category', { max: 100, optional: true, nullable: true });
      const unit = v.str('unit', { min: 1, max: 20, optional: true });
      const costPrice = v.decimal('costPrice', 2, { optional: true, nullable: true });
      const salePrice = v.decimal('salePrice', 2, { optional: true, nullable: true });
      const reorderLevel = v.decimal('reorderLevel', 3, { optional: true });
      const isActive = create ? undefined : v.bool('isActive');
      Object.entries({ sku, name, description, category, unit, costPrice, salePrice, reorderLevel, isActive })
        .forEach(([k, val]) => { if (val !== undefined) (out as Record<string, unknown>)[k] = val; });
      return out;
    };
    const skuFree = (sku: string, except?: string) => {
      if (db.products.some((p) => p.sku === sku && p.id !== except)) throw conflict(`A product with SKU ${sku} already exists`);
    };
    const find = (id: string) => { const p = db.products.find((x) => x.id === id); if (!p) throw notFound('Product not found'); return p; };
    const update = (p: Product, patch: Partial<Product>) => {
      if (patch.sku) skuFree(patch.sku, p.id);
      Object.assign(p, patch, { updatedAt: nowIso() });
      return p;
    };

    if (req.method === 'GET' && seg.length === 2) {
      const v = new V(q);
      const search = v.str('search', { min: 1, max: 1000, optional: true });
      const category = v.str('category', { min: 1, max: 1000, optional: true });
      const isActive = v.flag('isActive');
      const pg = v.paging();
      v.done();
      const items = db.products
        .filter((p) => (!category || (p.category ?? '').toLowerCase() === category.toLowerCase()) && (isActive === undefined || p.isActive === isActive))
        .filter((p) => !search || contains(p.sku, search) || contains(p.name, search))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { status: 200, body: paginate(items, pg) };
    }
    if (req.method === 'GET' && seg.length === 3) {
      const p = find(idParam(seg[2]));
      const levels = db.warehouses
        .filter((w) => db.stock[`${p.id}:${w.id}`])
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((w) => ({ warehouse: { id: w.id, code: w.code, name: w.name }, s: db.stock[`${p.id}:${w.id}`] }));
      return {
        status: 200,
        body: {
          ...p,
          totalQuantity: fromMilli(levels.reduce((a, l) => a + l.s.q, 0)),
          stock: levels.map((l) => ({ warehouse: l.warehouse, quantity: fromMilli(l.s.q), updatedAt: l.s.updatedAt })),
        },
      };
    }
    if (!canManage) throw forbidden();
    if (req.method === 'POST' && seg.length === 2) {
      const v = new V(body);
      const f = fields(v, true);
      v.done();
      skuFree(f.sku!);
      const t = nowIso();
      const p: Product = {
        id: uuid(), sku: f.sku!, name: f.name!, description: f.description ?? null, category: f.category ?? null, unit: f.unit ?? 'pcs',
        costPrice: f.costPrice ?? null, salePrice: f.salePrice ?? null, reorderLevel: f.reorderLevel ?? '0', isActive: true, createdAt: t, updatedAt: t,
      };
      db.products.push(p);
      return { status: 201, body: p };
    }
    if (req.method === 'PATCH' && seg.length === 3) {
      const id = idParam(seg[2]);
      const v = new V(body);
      const f = fields(v, false);
      v.done();
      if (!Object.keys(f).length) throw badRequest('Validation failed', {});
      return { status: 200, body: update(find(id), f) };
    }
    if (req.method === 'DELETE' && seg.length === 3) return { status: 200, body: update(find(idParam(seg[2])), { isActive: false }) };
    throw notFound(`Route ${req.method} ${req.path} not found`);
  }

  private warehouses(db: Db, req: Request, seg: string[], q: Record<string, unknown>, body: Record<string, unknown>, canManage: boolean, idParam: (s: string) => string): Response {
    const fields = (v: V, create: boolean) => {
      const code = v.str('code', { min: 1, max: 32, optional: !create, re: [/^[A-Za-z0-9_-]+$/, 'Code may only contain letters, digits, "_" and "-"'], upper: true });
      const name = v.str('name', { min: 1, max: 200, optional: !create });
      const address = v.str('address', { max: 500, optional: true, nullable: true });
      const isActive = create ? undefined : v.bool('isActive');
      return Object.fromEntries(Object.entries({ code, name, address, isActive }).filter(([, x]) => x !== undefined)) as Partial<Warehouse>;
    };
    const find = (id: string) => { const w = db.warehouses.find((x) => x.id === id); if (!w) throw notFound('Warehouse not found'); return w; };
    const codeFree = (code: string, except?: string) => {
      if (db.warehouses.some((w) => w.code === code && w.id !== except)) throw conflict(`A warehouse with code ${code} already exists`);
    };
    const update = (w: Warehouse, patch: Partial<Warehouse>) => {
      if (patch.code) codeFree(patch.code, w.id);
      if (patch.isActive === false && Object.entries(db.stock).some(([k, s]) => k.endsWith(`:${w.id}`) && s.q > 0)) {
        throw badRequest('Move or adjust out all stock before deactivating this warehouse');
      }
      Object.assign(w, patch, { updatedAt: nowIso() });
      return w;
    };

    if (req.method === 'GET' && seg.length === 2) {
      const v = new V(q);
      const search = v.str('search', { min: 1, max: 1000, optional: true });
      const isActive = v.flag('isActive');
      const pg = v.paging();
      v.done();
      const items = db.warehouses
        .filter((w) => isActive === undefined || w.isActive === isActive)
        .filter((w) => !search || contains(w.code, search) || contains(w.name, search))
        .sort((a, b) => a.code.localeCompare(b.code));
      return { status: 200, body: paginate(items, pg) };
    }
    if (req.method === 'GET' && seg.length === 3) return { status: 200, body: find(idParam(seg[2])) };
    if (!canManage) throw forbidden();
    if (req.method === 'POST' && seg.length === 2) {
      const v = new V(body);
      const f = fields(v, true);
      v.done();
      codeFree(f.code!);
      const t = nowIso();
      const w: Warehouse = { id: uuid(), code: f.code!, name: f.name!, address: f.address ?? null, isActive: true, createdAt: t, updatedAt: t };
      db.warehouses.push(w);
      return { status: 201, body: w };
    }
    if (req.method === 'PATCH' && seg.length === 3) {
      const id = idParam(seg[2]);
      const v = new V(body);
      const f = fields(v, false);
      v.done();
      if (!Object.keys(f).length) throw badRequest('Validation failed', {});
      return { status: 200, body: update(find(id), f) };
    }
    if (req.method === 'DELETE' && seg.length === 3) return { status: 200, body: update(find(idParam(seg[2])), { isActive: false }) };
    throw notFound(`Route ${req.method} ${req.path} not found`);
  }

  private lowStock(db: Db) {
    return db.products
      .filter((p) => p.isActive && toMilli(p.reorderLevel) > 0)
      .map((p) => {
        const total = Object.entries(db.stock).filter(([k]) => k.startsWith(`${p.id}:`)).reduce((a, [, s]) => a + s.q, 0);
        return { p, total };
      })
      .filter(({ p, total }) => total <= toMilli(p.reorderLevel))
      .sort((a, b) => a.p.sku.localeCompare(b.p.sku))
      .map(({ p, total }) => ({ id: p.id, sku: p.sku, name: p.name, unit: p.unit, reorderLevel: p.reorderLevel, totalQuantity: fromMilli(total) }));
  }

  private movementBody(body: Record<string, unknown>): MoveInput {
    const v = new V(body);
    const type = v.oneOf<MovementType>('type', ['RECEIPT', 'ISSUE', 'TRANSFER', 'ADJUSTMENT'], false);
    if (!type) v.done();
    const productId = v.uuid('productId');
    const reference = v.str('reference', { max: 100, optional: true }) ?? undefined;
    let out: MoveInput;
    if (type === 'TRANSFER') {
      const fromWarehouseId = v.uuid('fromWarehouseId');
      const toWarehouseId = v.uuid('toWarehouseId');
      const quantity = v.decimal('quantity', 3, { positive: true });
      const note = v.str('note', { max: 1000, optional: true }) ?? undefined;
      v.done();
      if (fromWarehouseId === toWarehouseId) throw badRequest('Validation failed', { toWarehouseId: ['Source and destination warehouses must differ'] });
      out = { type, productId: productId!, fromWarehouseId: fromWarehouseId!, toWarehouseId: toWarehouseId!, quantity: quantity!, reference, note };
    } else if (type === 'ADJUSTMENT') {
      const warehouseId = v.uuid('warehouseId');
      const countedQuantity = v.decimal('countedQuantity', 3);
      const note = v.str('note', { min: 1, max: 1000 });
      if (note === '') v.errors.note = ['A reason is required for adjustments'];
      v.done();
      out = { type, productId: productId!, warehouseId: warehouseId!, countedQuantity: countedQuantity!, reference, note: note! };
    } else {
      const warehouseId = v.uuid('warehouseId');
      const quantity = v.decimal('quantity', 3, { positive: true });
      const note = v.str('note', { max: 1000, optional: true }) ?? undefined;
      v.done();
      out = { type: type!, productId: productId!, warehouseId: warehouseId!, quantity: quantity!, reference, note };
    }
    return out;
  }

  private expand(db: Db, m: DbMovement): Movement {
    const p = db.products.find((x) => x.id === m.productId)!;
    const w = (id: string | null) => {
      const x = id ? db.warehouses.find((y) => y.id === id) : undefined;
      return x ? { id: x.id, code: x.code, name: x.name } : null;
    };
    const u = db.users.find((x) => x.id === m.createdById)!;
    return {
      ...m,
      product: { id: p.id, sku: p.sku, name: p.name, unit: p.unit },
      fromWarehouse: w(m.fromWarehouseId),
      toWarehouse: w(m.toWarehouseId),
      createdBy: { id: u.id, firstName: u.firstName, lastName: u.lastName },
    };
  }
}
