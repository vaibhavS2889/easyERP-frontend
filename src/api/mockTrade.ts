/**
 * Purchase and sales for the in-browser demo. easyERP-backend doesn't serve these yet, so the
 * routes below are a proposal: they follow the backend's conventions (company-scoped data,
 * decimals as strings, the same error shapes and role checks) so the backend can adopt them.
 *
 *   GET/POST /purchase/vendors, PATCH /purchase/vendors/:id     (and /sales/customers)
 *   GET/POST /purchase/orders, GET/PATCH /purchase/orders/:id    (and /sales/orders)
 *   POST /purchase/orders/:id/{submit|approve|reject|receive|bill|payments|cancel}
 *   POST /purchase/orders/:id/change, POST /sales/orders/:id/change: change the items of an approved or confirmed order
 *   POST /sales/orders/:id/{confirm|deliver|invoice|payments|cancel}
 *   GET/PATCH /trade/settings
 */
import type { Request, Response } from './client';
import {
  GST_RATES, INDIAN_STATES, type Order, type OrderStatus, type Party, type PartyKind, type Role, type TradeKind, type TradeSettings, type TallyLedgerSettings,
} from './types';
import { MOBILE_HINT, normalizeMobile } from '../lib/phone';
import { DEFAULT_LEDGERS } from '../lib/tally';
import { HttpError, V, badRequest, conflict, contains, forbidden, fromMilli, move, norm, notFound, nowIso, paginate, toMilli, uuid, type Db } from './mock';

export interface DbParty extends Party { companyId: string }
export interface DbLine { id: string; productId: string; quantity: string; unitPrice: string; taxRate: string; done: string }
export interface DbOrder {
  id: string; companyId: string; kind: TradeKind; number: string; status: OrderStatus; partyId: string; warehouseId: string;
  orderDate: string; notes: string | null; lines: DbLine[];
  document: { number: string; date: string; lines: { lineId: string; quantity: string }[] } | null;
  payments: { id: string; amount: string; date: string; reference: string | null; createdAt: string; createdById: string }[];
  history: { at: string; byId: string; action: string; note: string | null }[];
  /** While a change waits for approval: the items and status to go back to if it's rejected. */
  pendingChange?: { lines: DbLine[]; status: OrderStatus } | null;
  createdById: string; createdAt: string; updatedAt: string;
}
/** Kept on the demo database; added on first use so existing demo data isn't reset. */
export interface TradeDb {
  parties: DbParty[];
  orders: DbOrder[];
  settings: Record<string, TradeSettings>;
  seq: Record<string, number>;
  seeded: string[];
  /** Tally ledger names per company, once someone saved them. */
  tally?: Record<string, Omit<TallyLedgerSettings, 'company'> & { company: string }>;
}
export type WithTrade = Db & { trade?: TradeDb };

const DEFAULTS: TradeSettings = { approvalLimit: '5000', gstState: 'Maharashtra' };
const today = () => new Date().toISOString().slice(0, 10);

// Money in paise, quantities in thousandths: amount = qty × price, rounded to the paisa.
const paise = (s: string) => Math.round(Number(s) * 100);
const rupees = (p: number) => (p / 100).toFixed(2);
const lineAmount = (qty: string, price: string) => Math.round((toMilli(qty) * paise(price)) / 1000);
const taxOf = (amount: number, rate: string) => Math.round((amount * Number(rate)) / 100);

export function trade(db: WithTrade): TradeDb {
  db.trade ??= { parties: [], orders: [], settings: {}, seq: {}, seeded: [] };
  return db.trade;
}
const settingsOf = (t: TradeDb, cid: string) => (t.settings[cid] ??= { ...DEFAULTS });
export const nextNumber = (t: TradeDb, cid: string, prefix: string) => {
  const k = `${cid}:${prefix}`;
  t.seq[k] = (t.seq[k] ?? 0) + 1;
  return `${prefix}-${String(t.seq[k]).padStart(4, '0')}`;
};

/**
 * Seed every company not seeded yet (only the Demo Company gets sample data). Runs on the stored
 * database before each request: GET requests work on a copy that is thrown away.
 */
export function prepareTrade(db: WithTrade): boolean {
  const t = trade(db);
  const todo = db.companies.filter((c) => !t.seeded.includes(c.id));
  for (const c of todo) seedDemo(db, t, c.id);
  return todo.length > 0;
}

/** A little sample data for the Demo Company: parties and orders that haven't moved stock yet. */
function seedDemo(db: WithTrade, t: TradeDb, cid: string) {
  if (t.seeded.includes(cid)) return;
  t.seeded.push(cid);
  const company = db.companies.find((c) => c.id === cid);
  if (company?.code !== 'DEMO') return;
  // The Demo Company gets every module, so the whole prototype can be tried.
  for (const m of ['purchase', 'sales'] as const) if (!company.enabledModules.includes(m)) company.enabledModules.push(m);
  const at = nowIso();
  const party = (kind: PartyKind, name: string, state: string, gstin: string | null, phone: string, email: string, address: string): DbParty => {
    const p: DbParty = { id: uuid(), companyId: cid, kind, name, gstin, state, phone, email, address, isActive: true, createdAt: at, updatedAt: at };
    t.parties.push(p);
    return p;
  };
  const steel = party('VENDOR', 'Shree Fasteners Pvt Ltd', 'Maharashtra', '27AABCS1234F1Z5', '+91 98220 41234', 'sales@shreefasteners.example', 'Bhosari MIDC, Pune');
  const volt = party('VENDOR', 'Volt Electricals', 'Gujarat', '24AAFCV5678K1Z2', '+91 97240 54455', 'orders@volt.example', 'Naroda GIDC, Ahmedabad');
  party('VENDOR', 'SafeWear Supplies', 'Tamil Nadu', null, '+91 94440 27788', 'hello@safewear.example', 'Guindy, Chennai');
  const build = party('CUSTOMER', 'Kumar Builders', 'Maharashtra', '27AAKCK9012L1Z8', '+91 98200 33440', 'purchase@kumarbuilders.example', 'Andheri East, Mumbai');
  const homes = party('CUSTOMER', 'Green Homes LLP', 'Karnataka', '29AAJFG3456M1Z1', '+91 99860 66770', 'accounts@greenhomes.example', 'Whitefield, Bengaluru');
  party('CUSTOMER', 'Walk-in customer', 'Maharashtra', null, '+91 90000 00000', '', '');

  const admin = db.users.find((u) => u.companyId === cid && u.role === 'ADMIN')!;
  const manager = db.users.find((u) => u.companyId === cid && u.role === 'MANAGER') ?? admin;
  const employee = db.users.find((u) => u.companyId === cid && u.role === 'EMPLOYEE') ?? admin;
  const main = db.warehouses.find((w) => w.companyId === cid && w.code === 'MAIN')!;
  const sku = (s: string) => db.products.find((p) => p.companyId === cid && p.sku === s)!;
  const line = (s: string, quantity: string, unitPrice: string, taxRate = '18'): DbLine => ({ id: uuid(), productId: sku(s).id, quantity, unitPrice, taxRate, done: '0' });
  const order = (kind: TradeKind, status: OrderStatus, partyId: string, by: string, lines: DbLine[], history: [string, string, string | null][], notes: string | null = null) => {
    const o: DbOrder = {
      id: uuid(), companyId: cid, kind, number: nextNumber(t, cid, kind === 'PURCHASE' ? 'PO' : 'SO'), status, partyId, warehouseId: main.id,
      orderDate: today(), notes, lines, document: null, payments: [], history: history.map(([byId, action, note]) => ({ at, byId, action, note })),
      createdById: by, createdAt: at, updatedAt: at,
    };
    t.orders.push(o);
  };
  order('PURCHASE', 'APPROVED', volt.id, manager.id, [line('SW-1G', '200', '1.10'), line('CABLE-2.5', '500', '0.80')],
    [[manager.id, 'Created', null], [manager.id, 'Approved', 'Within the approval limit']], 'Restock switches before the Kumar Builders delivery');
  order('PURCHASE', 'PENDING_APPROVAL', steel.id, employee.id, [line('WASH-M8', '50000', '0.02'), line('BOLT-M8', '30000', '0.12')],
    [[employee.id, 'Created', null], [employee.id, 'Sent for approval', 'Over the ₹5,000 approval limit']]);
  order('PURCHASE', 'DRAFT', steel.id, employee.id, [line('NUT-M8', '5000', '0.05')], [[employee.id, 'Created', null]]);
  order('SALE', 'CONFIRMED', build.id, manager.id, [line('BOLT-M8', '400', '0.25'), line('NUT-M8', '400', '0.10'), line('PAINT-WHT-4L', '10', '15.00')],
    [[manager.id, 'Quote created', null], [manager.id, 'Confirmed', 'Customer accepted by phone']]);
  order('SALE', 'QUOTE', homes.id, employee.id, [line('GLOVE-L', '50', '3.00', '12'), line('HELMET-Y', '20', '7.50')], [[employee.id, 'Quote created', null]]);
}

const PURCHASE_FLOW: OrderStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'];
const SALES_FLOW: OrderStatus[] = ['QUOTE', 'CONFIRMED', 'PARTIALLY_DELIVERED', 'DELIVERED', 'CLOSED', 'CANCELLED'];

export function tradeRoutes(db: WithTrade, me: { id: string; role: Role; companyId: string | null }, req: Request, seg: string[]): Response | null {
  const area = seg[0];
  if (area !== 'purchase' && area !== 'sales' && area !== 'trade') return null;
  if (!me.companyId) throw forbidden('Sign in as a company user to use this');
  const cid = me.companyId;
  const company = db.companies.find((c) => c.id === cid)!;
  const has = (m: 'purchase' | 'sales') => company.enabledModules.includes(m);
  if (area === 'purchase' && !has('purchase')) throw forbidden('The purchase module is not enabled for your company');
  if (area === 'sales' && !has('sales')) throw forbidden('The sales module is not enabled for your company');
  if (area === 'trade' && !has('purchase') && !has('sales')) throw forbidden('The purchase and sales modules are not enabled for your company');
  const t = trade(db);
  const q = (req.query ?? {}) as Record<string, unknown>;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ok = (b: unknown, status = 200): Response => ({ status, body: b });
  const staff = me.role === 'ADMIN' || me.role === 'MANAGER';
  const needStaff = (what: string) => { if (!staff) throw forbidden(`Only admins and managers can ${what}`); };
  const idOf = (s: string) => { const v = new V({ id: s }); const id = v.uuid('id'); v.done(); return id!; };
  const { method } = req;

  if (area === 'trade' && seg[1] === 'tally-ledgers' && seg.length === 2) {
    t.tally ??= {};
    const current = (): TallyLedgerSettings => t.tally![cid] ?? { company: company.name, ...DEFAULT_LEDGERS, updatedAt: null, updatedBy: null };
    if (method === 'GET') return ok(current());
    if (method === 'PATCH') {
      needStaff('change Tally ledger names');
      const v = new V(body);
      const next: Record<string, string | null | undefined> = { company: v.str('company', { max: 200, optional: true }) };
      for (const k of Object.keys(DEFAULT_LEDGERS)) next[k] = v.str(k, { min: 1, max: 100, optional: true });
      v.done();
      const changes = Object.fromEntries(Object.entries(next).filter(([, x]) => x !== undefined));
      if (!Object.keys(changes).length) throw badRequest('Validation failed', {});
      const by = db.users.find((u) => u.id === me.id);
      t.tally[cid] = { ...current(), ...(changes as Partial<TallyLedgerSettings>), updatedAt: nowIso(), updatedBy: by ? `${by.firstName} ${by.lastName}` : null };
      return ok(t.tally[cid]);
    }
  }

  if (area === 'trade' && seg[1] === 'settings' && seg.length === 2) {
    if (method === 'GET') return ok(settingsOf(t, cid));
    if (method === 'PATCH') {
      if (me.role !== 'ADMIN') throw forbidden('Only admins can change these settings');
      const v = new V(body);
      const approvalLimit = v.decimal('approvalLimit', 2, { optional: true });
      const gstState = v.oneOf('gstState', INDIAN_STATES);
      v.done();
      if (approvalLimit === undefined && gstState === undefined) throw badRequest('Validation failed', {});
      const s = settingsOf(t, cid);
      if (approvalLimit) s.approvalLimit = approvalLimit;
      if (gstState) s.gstState = gstState;
      return ok(s);
    }
  }

  const kind: TradeKind = area === 'purchase' ? 'PURCHASE' : 'SALE';
  const partyKind: PartyKind = kind === 'PURCHASE' ? 'VENDOR' : 'CUSTOMER';
  const partyWord = kind === 'PURCHASE' ? 'Vendor' : 'Customer';

  // Vendors and customers
  if ((area === 'purchase' && seg[1] === 'vendors') || (area === 'sales' && seg[1] === 'customers')) {
    const mine = t.parties.filter((p) => p.companyId === cid && p.kind === partyKind);
    if (method === 'GET' && seg.length === 2) {
      const v = new V(q);
      const search = v.str('search', { min: 1, max: 1000, optional: true });
      const isActive = v.flag('isActive');
      const pg = v.paging();
      v.done();
      const items = mine
        .filter((p) => (isActive === undefined || p.isActive === isActive) && (!search || contains(p.name, search) || contains(p.gstin, search) || contains(p.state, search)))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(publicParty);
      return ok(paginate(items, pg));
    }
    const fields = (v: V, partial: boolean) => ({
      name: v.str('name', { min: 1, max: 200, optional: partial }) ?? undefined,
      gstin: v.str('gstin', { max: 15, optional: true, nullable: true, upper: true, re: [/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i, 'Enter a 15-character GSTIN, e.g. 27AABCS1234F1Z5'] }),
      state: v.oneOf('state', INDIAN_STATES, partial),
      phone: v.str('phone', { max: 30, optional: true, nullable: true }),
      email: v.str('email', { max: 200, optional: true, nullable: true, lower: true, re: [/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Invalid email address'] }),
      address: v.str('address', { max: 500, optional: true, nullable: true }),
      isActive: v.bool('isActive'),
    });
    /** Customers need a mobile number (SMS on deliveries); a vendor's is optional, but must be valid when given. */
    const checkPhone = (v: V, f: { phone?: string | null }, partial: boolean) => {
      if (f.phone === undefined && partial) return;
      if (!f.phone) { if (partyKind === 'CUSTOMER') (v.errors.phone ??= []).push('A mobile number is required for customers'); else f.phone = null; return; }
      const m = normalizeMobile(f.phone);
      if (!m) (v.errors.phone ??= []).push(MOBILE_HINT); else f.phone = m;
    };
    const blankToNull = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined).map(([k, x]) => [k, x === '' ? null : x]));
    if (method === 'POST' && seg.length === 2) {
      needStaff(`add ${partyWord.toLowerCase()}s`);
      const v = new V(body);
      const f = fields(v, false);
      checkPhone(v, f, false);
      v.done();
      if (mine.some((p) => p.name.toLowerCase() === f.name!.toLowerCase())) throw conflict(`A ${partyWord.toLowerCase()} with this name already exists`);
      const at = nowIso();
      const p: DbParty = { id: uuid(), companyId: cid, kind: partyKind, gstin: null, phone: null, email: null, address: null, isActive: true, ...blankToNull(f), name: f.name!, state: f.state!, createdAt: at, updatedAt: at };
      t.parties.push(p);
      return ok(publicParty(p), 201);
    }
    if (method === 'PATCH' && seg.length === 3) {
      needStaff(`edit ${partyWord.toLowerCase()}s`);
      const id = idOf(seg[2]);
      const v = new V(body);
      const f = fields(v, true);
      checkPhone(v, f, true);
      v.done();
      const p = mine.find((x) => x.id === id);
      if (!p) throw notFound(`${partyWord} not found`);
      if (f.name && mine.some((x) => x.id !== id && x.name.toLowerCase() === f.name!.toLowerCase())) throw conflict(`A ${partyWord.toLowerCase()} with this name already exists`);
      Object.assign(p, blankToNull(f), { updatedAt: nowIso() });
      return ok(publicParty(p));
    }
  }

  if (seg[1] !== 'orders') return null;
  const orders = t.orders.filter((o) => o.companyId === cid && o.kind === kind);
  const expand = (o: DbOrder) => expandOrder(db, t, o);
  /** The status that follows from how much has come in or gone out. */
  const goodsStatus = (o: DbOrder): OrderStatus => {
    const all = o.lines.every((l) => toMilli(l.done) >= toMilli(l.quantity));
    const any = o.lines.some((l) => toMilli(l.done) > 0);
    if (o.kind === 'PURCHASE') return all ? 'RECEIVED' : any ? 'PARTIALLY_RECEIVED' : 'APPROVED';
    return all ? 'DELIVERED' : any ? 'PARTIALLY_DELIVERED' : 'CONFIRMED';
  };
  const log = (o: DbOrder, action: string, note: string | null = null) => {
    const at = nowIso();
    o.history.push({ at, byId: me.id, action, note });
    o.updatedAt = at;
  };

  if (method === 'GET' && seg.length === 2) {
    const v = new V(q);
    const status = v.oneOf<OrderStatus>('status', kind === 'PURCHASE' ? PURCHASE_FLOW : SALES_FLOW);
    const partyId = v.uuid('partyId', true);
    const productId = v.uuid('productId', true);
    const search = v.str('search', { min: 1, max: 1000, optional: true });
    const pg = v.paging();
    v.done();
    const items = orders
      .filter((o) => (!status || o.status === status) && (!partyId || o.partyId === partyId) && (!productId || o.lines.some((l) => l.productId === productId)))
      .map(expand)
      .filter((o) => !search || contains(o.number, search) || contains(o.party.name, search) || contains(o.document?.number, search))
      .map((o, i) => ({ o, i }))
      .sort((a, b) => b.o.createdAt.localeCompare(a.o.createdAt) || b.i - a.i)
      .map(({ o }) => o);
    return ok(paginate(items, pg));
  }

  const body2lines = (v: V, raw: unknown) => {
    if (!Array.isArray(raw) || raw.length === 0) { v.errors.lines = ['Add at least one item']; return []; }
    if (raw.length > 100) { v.errors.lines = ['At most 100 lines']; return []; }
    return raw.map((r, i) => {
      const lv = new V((r ?? {}) as Record<string, unknown>);
      const productId = lv.uuid('productId');
      const quantity = lv.decimal('quantity', 3, { positive: true });
      const unitPrice = lv.decimal('unitPrice', 2);
      const taxRate = lv.oneOf('taxRate', GST_RATES, false);
      for (const [k, m] of Object.entries(lv.errors)) (v.errors[`lines.${i}.${k}`] ??= []).push(...m);
      return { productId: productId!, quantity: quantity!, unitPrice: unitPrice!, taxRate: taxRate! };
    });
  };
  const checkRefs = (partyId: string | undefined, warehouseId: string | undefined, lines: { productId: string }[]) => {
    if (partyId !== undefined) {
      const p = t.parties.find((x) => x.id === partyId && x.companyId === cid && x.kind === partyKind);
      if (!p) throw notFound(`${partyWord} not found`);
      if (!p.isActive) throw badRequest(`${partyWord} is inactive`);
    }
    if (warehouseId !== undefined) {
      const w = db.warehouses.find((x) => x.id === warehouseId && x.companyId === cid);
      if (!w) throw notFound('Warehouse not found');
      if (!w.isActive) throw badRequest('Warehouse is inactive');
    }
    for (const l of lines) {
      const p = db.products.find((x) => x.id === l.productId && x.companyId === cid);
      if (!p) throw notFound('Product not found');
      if (!p.isActive) throw badRequest(`${p.sku} is inactive`);
    }
  };
  const header = (v: V, partial: boolean) => ({
    partyId: v.uuid('partyId', partial),
    warehouseId: v.uuid('warehouseId', partial),
    orderDate: v.str('orderDate', { max: 10, optional: partial, re: [/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'] }),
    notes: v.str('notes', { max: 1000, optional: true, nullable: true }),
  });

  if (method === 'POST' && seg.length === 2) {
    const v = new V(body);
    const h = header(v, false);
    const lines = body2lines(v, body.lines);
    v.done();
    checkRefs(h.partyId, h.warehouseId, lines);
    const at = nowIso();
    const o: DbOrder = {
      id: uuid(), companyId: cid, kind, number: nextNumber(t, cid, kind === 'PURCHASE' ? 'PO' : 'SO'), status: kind === 'PURCHASE' ? 'DRAFT' : 'QUOTE',
      partyId: h.partyId!, warehouseId: h.warehouseId!, orderDate: h.orderDate!, notes: h.notes || null,
      lines: lines.map((l) => ({ id: uuid(), ...l, done: '0' })), document: null, payments: [], history: [], createdById: me.id, createdAt: at, updatedAt: at,
    };
    log(o, kind === 'PURCHASE' ? 'Created' : 'Quote created');
    t.orders.push(o);
    return ok(expand(o), 201);
  }

  const id = idOf(seg[2]);
  const o = orders.find((x) => x.id === id);
  if (!o) throw notFound(kind === 'PURCHASE' ? 'Purchase order not found' : 'Sales order not found');
  if (method === 'GET' && seg.length === 3) return ok(expand(o));

  if (method === 'PATCH' && seg.length === 3) {
    if (o.status !== 'DRAFT' && o.status !== 'QUOTE' && o.status !== 'REJECTED') throw conflict('Only drafts, quotes and rejected orders can be edited');
    const v = new V(body);
    const h = header(v, true);
    const lines = body.lines === undefined ? undefined : body2lines(v, body.lines);
    v.done();
    checkRefs(h.partyId, h.warehouseId, lines ?? []);
    if (h.partyId) o.partyId = h.partyId;
    if (h.warehouseId) o.warehouseId = h.warehouseId;
    if (h.orderDate) o.orderDate = h.orderDate;
    if (h.notes !== undefined) o.notes = h.notes || null;
    if (lines) o.lines = lines.map((l) => ({ id: uuid(), ...l, done: '0' }));
    if (o.status === 'REJECTED') o.status = 'DRAFT';
    log(o, 'Edited');
    return ok(expand(o));
  }

  if (method !== 'POST' || seg.length !== 4) return null;
  const action = seg[3];
  const note = () => { const v = new V(body); const n = v.str('note', { max: 1000, optional: true, nullable: true }); v.done(); return n || null; };
  const e = expand(o);

  switch (`${kind}:${action}`) {
    case 'PURCHASE:submit': {
      if (o.status !== 'DRAFT') throw conflict('Only a draft can be sent');
      if (e.needsApproval) { o.status = 'PENDING_APPROVAL'; log(o, 'Sent for approval', `Over the ₹${Number(settingsOf(t, cid).approvalLimit).toLocaleString('en-IN')} approval limit`); }
      else { o.status = 'APPROVED'; log(o, 'Approved', 'Within the approval limit'); }
      return ok(expand(o));
    }
    case 'PURCHASE:approve':
    case 'PURCHASE:reject': {
      needStaff('approve purchase orders');
      if (o.status !== 'PENDING_APPROVAL') throw conflict('This order is not waiting for approval');
      const n = note();
      if (action === 'reject' && !n) throw badRequest('Validation failed', { note: ['Say why it is rejected'] });
      if (o.pendingChange) {
        // Deciding on a change to an order that was already approved.
        if (action === 'approve') { o.status = goodsStatus(o); log(o, 'Change approved', n); }
        else { o.lines = o.pendingChange.lines; o.status = o.pendingChange.status; log(o, 'Change rejected: items put back as they were', n); }
        o.pendingChange = null;
        return ok(expand(o));
      }
      o.status = action === 'approve' ? 'APPROVED' : 'REJECTED';
      log(o, action === 'approve' ? 'Approved' : 'Rejected', n);
      return ok(expand(o));
    }
    case 'PURCHASE:change':
    case 'SALE:change': {
      const open: OrderStatus[] = kind === 'PURCHASE' ? ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED'] : ['CONFIRMED', 'PARTIALLY_DELIVERED', 'DELIVERED'];
      if (o.document) throw conflict(kind === 'PURCHASE' ? 'The bill is recorded, so this order is closed: make a new order for more items' : 'The invoice is raised, so this order is closed: make a new order for more items');
      if (!open.includes(o.status)) throw conflict(o.status === 'PENDING_APPROVAL' ? 'Wait for the approval decision before changing it again' : kind === 'PURCHASE' ? 'Only an approved order can be changed; edit a draft instead' : 'Only a confirmed order can be changed; edit a quote instead');
      const v = new V(body);
      const reason = v.str('reason', { max: 1000, optional: true, nullable: true });
      if (!reason?.trim()) (v.errors.reason ??= []).push('Say why it is changing, e.g. “customer asked for 10 more”');
      const lines = body2lines(v, body.lines);
      const ids = (Array.isArray(body.lines) ? body.lines : []).map((r) => ((r ?? {}) as { id?: unknown }).id);
      const word = kind === 'PURCHASE' ? 'received' : 'delivered';
      const next: DbLine[] = lines.map((l, i) => {
        const prev = typeof ids[i] === 'string' ? o.lines.find((x) => x.id === ids[i]) : undefined;
        if (prev && toMilli(prev.done) > 0) {
          if (l.productId && l.productId !== prev.productId) (v.errors[`lines.${i}.productId`] ??= []).push(`Can't swap an item that is already ${word}`);
          if (l.quantity && toMilli(l.quantity) < toMilli(prev.done)) (v.errors[`lines.${i}.quantity`] ??= []).push(`At least ${prev.done}: that many are already ${word}`);
        }
        return { id: prev?.id ?? uuid(), ...l, done: prev?.done ?? '0' };
      });
      for (const prev of o.lines) {
        if (toMilli(prev.done) > 0 && !next.some((l) => l.id === prev.id)) {
          const p = db.products.find((x) => x.id === prev.productId)!;
          (v.errors.lines ??= []).push(`${p.sku} can't be removed: ${prev.done} ${p.unit} already ${word}`);
        }
      }
      v.done();
      checkRefs(undefined, undefined, next.filter((l) => !o.lines.some((x) => x.id === l.id && x.productId === l.productId)));
      // What changed, in plain words, for the history.
      const sku = (pid: string) => db.products.find((x) => x.id === pid)!;
      const parts: string[] = [];
      for (const l of next) {
        const prev = o.lines.find((x) => x.id === l.id);
        const p = sku(l.productId);
        if (!prev) parts.push(`added ${p.sku} ${l.quantity} ${p.unit}`);
        else {
          if (prev.quantity !== l.quantity) parts.push(`${p.sku} ${prev.quantity} → ${l.quantity} ${p.unit}`);
          if (paise(prev.unitPrice) !== paise(l.unitPrice)) parts.push(`${p.sku} rate ₹${rupees(paise(prev.unitPrice))} → ₹${rupees(paise(l.unitPrice))}`);
          if (prev.taxRate !== l.taxRate) parts.push(`${p.sku} GST ${prev.taxRate}% → ${l.taxRate}%`);
        }
      }
      for (const prev of o.lines) if (!next.some((l) => l.id === prev.id)) { const p = sku(prev.productId); parts.push(`removed ${p.sku}`); }
      if (!parts.length) throw badRequest('Validation failed', { lines: ['Nothing changed'] });
      const before = { lines: o.lines, status: o.status, total: e.total };
      o.lines = next;
      o.status = goodsStatus(o);
      const after = expand(o);
      const what = `Order changed: ${parts.join(', ')}; total ₹${before.total} → ₹${after.total}`;
      // A bigger purchase over the limit goes back for approval, unless a manager or admin made the change.
      if (kind === 'PURCHASE' && !staff && after.needsApproval && paise(after.total) > paise(before.total)) {
        o.pendingChange = { lines: before.lines, status: before.status };
        o.status = 'PENDING_APPROVAL';
        log(o, `${what}. Sent for approval`, reason!.trim());
      } else log(o, what, reason!.trim());
      return ok(expand(o));
    }
    case 'SALE:confirm': {
      if (o.status !== 'QUOTE') throw conflict('Only a quote can be confirmed');
      o.status = 'CONFIRMED';
      log(o, 'Confirmed', note());
      return ok(expand(o));
    }
    case 'PURCHASE:receive':
    case 'SALE:deliver': {
      const allowed: OrderStatus[] = kind === 'PURCHASE' ? ['APPROVED', 'PARTIALLY_RECEIVED'] : ['CONFIRMED', 'PARTIALLY_DELIVERED'];
      if (!allowed.includes(o.status)) throw conflict(kind === 'PURCHASE' ? 'Only an approved order can be received' : 'Only a confirmed order can be delivered');
      const v = new V(body);
      const n = v.str('note', { max: 1000, optional: true, nullable: true });
      // Goods can come in to, or go out of, another warehouse than the order's (e.g. stock sits in EAST).
      const whId = v.uuid('warehouseId', true);
      const raw = body.lines;
      if (!Array.isArray(raw) || !raw.length) v.errors.lines = ['Enter a quantity for at least one item'];
      const picks = (Array.isArray(raw) ? raw : []).map((r, i) => {
        const lv = new V((r ?? {}) as Record<string, unknown>);
        const lineId = lv.uuid('lineId');
        const quantity = lv.decimal('quantity', 3, { positive: true });
        for (const [k, m] of Object.entries(lv.errors)) (v.errors[`lines.${i}.${k}`] ??= []).push(...m);
        return { lineId: lineId!, quantity: quantity! };
      });
      v.done();
      const wh = db.warehouses.find((x) => x.id === (whId ?? o.warehouseId) && x.companyId === cid);
      if (!wh) throw badRequest('Validation failed', { warehouseId: ['Warehouse not found'] });
      if (!wh.isActive) throw badRequest('Validation failed', { warehouseId: ['That warehouse is deactivated'] });
      for (const p of picks) {
        const l = o.lines.find((x) => x.id === p.lineId);
        if (!l) throw notFound('Order line not found');
        const left = toMilli(l.quantity) - toMilli(l.done);
        const product = db.products.find((x) => x.id === l.productId)!;
        if (toMilli(p.quantity) > left) throw badRequest(`${product.sku}: only ${fromMilli(left)} ${product.unit} left to ${kind === 'PURCHASE' ? 'receive' : 'deliver'}`);
        try {
          move(db, cid, me.id, kind === 'PURCHASE'
            ? { type: 'RECEIPT', productId: l.productId, warehouseId: wh.id, quantity: p.quantity, reference: o.number, note: `Received from ${e.party.name}` }
            : { type: 'ISSUE', productId: l.productId, warehouseId: wh.id, quantity: p.quantity, reference: o.number, note: `Delivered to ${e.party.name}` });
        } catch (err) {
          const d = (err as { details?: { available?: string; requested?: string } }).details;
          if (d?.available !== undefined) {
            // Say where the item is instead, so the user knows what to do.
            const elsewhere = db.warehouses
              .filter((w) => w.companyId === cid && w.isActive && w.id !== wh.id && (db.stock[`${product.id}:${w.id}`]?.q ?? 0) > 0)
              .map((w) => `${fromMilli(db.stock[`${product.id}:${w.id}`].q)} ${product.unit} in ${w.name}`);
            throw new HttpError(409, 'INSUFFICIENT_STOCK',
              `Not enough ${product.sku} in ${wh.name}: ${d.available} ${product.unit} available, ${d.requested} requested.` +
              (elsewhere.length ? ` There is ${elsewhere.join(', ')}: deliver from there, or transfer it first.` : ''), d);
          }
          throw err;
        }
        l.done = norm(fromMilli(toMilli(l.done) + toMilli(p.quantity)));
      }
      const all = o.lines.every((l) => toMilli(l.done) >= toMilli(l.quantity));
      o.status = kind === 'PURCHASE' ? (all ? 'RECEIVED' : 'PARTIALLY_RECEIVED') : (all ? 'DELIVERED' : 'PARTIALLY_DELIVERED');
      const what = picks.map((p) => { const l = o.lines.find((x) => x.id === p.lineId)!; const pr = db.products.find((x) => x.id === l.productId)!; return `${pr.sku} ${p.quantity} ${pr.unit}`; }).join(', ');
      const where = wh.id !== o.warehouseId ? (kind === 'PURCHASE' ? ` into ${wh.name}` : ` from ${wh.name}`) : '';
      log(o, kind === 'PURCHASE' ? `Goods received: ${what}${where}` : `Goods delivered: ${what}${where}`, n || null);
      return ok(expand(o));
    }
    case 'PURCHASE:bill':
    case 'SALE:invoice': {
      needStaff(kind === 'PURCHASE' ? 'record bills' : 'raise invoices');
      const allowed: OrderStatus[] = kind === 'PURCHASE' ? ['PARTIALLY_RECEIVED', 'RECEIVED'] : ['PARTIALLY_DELIVERED', 'DELIVERED'];
      if (!allowed.includes(o.status)) throw conflict(kind === 'PURCHASE' ? 'Receive the goods before recording the bill' : 'Deliver the goods before raising the invoice');
      const v = new V(body);
      const number = kind === 'PURCHASE' ? v.str('number', { min: 1, max: 50 }) : undefined;
      const date = v.str('date', { max: 10, re: [/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'] });
      v.done();
      o.document = { number: number ?? nextNumber(t, cid, 'INV'), date: date!, lines: o.lines.filter((l) => toMilli(l.done) > 0).map((l) => ({ lineId: l.id, quantity: l.done })) };
      const short = o.status === 'PARTIALLY_RECEIVED' || o.status === 'PARTIALLY_DELIVERED';
      o.status = 'CLOSED';
      log(o, kind === 'PURCHASE' ? `Bill ${o.document.number} recorded` : `Invoice ${o.document.number} raised`, short ? 'Covers only what was received; the rest of the order is closed' : null);
      return ok(expand(o));
    }
    case 'PURCHASE:payments':
    case 'SALE:payments': {
      needStaff('record payments');
      if (!o.document) throw conflict(kind === 'PURCHASE' ? 'Record the bill first' : 'Raise the invoice first');
      const v = new V(body);
      const amount = v.decimal('amount', 2, { positive: true });
      const date = v.str('date', { max: 10, re: [/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'] });
      const reference = v.str('reference', { max: 100, optional: true, nullable: true });
      v.done();
      const due = paise(e.document!.total) - paise(e.paid);
      if (paise(amount!) > due) throw badRequest(`Only ₹${rupees(due)} is due`);
      o.payments.push({ id: uuid(), amount: amount!, date: date!, reference: reference || null, createdAt: nowIso(), createdById: me.id });
      log(o, `${kind === 'PURCHASE' ? 'Payment made' : 'Payment received'}: ₹${Number(amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, reference || null);
      return ok(expand(o));
    }
    case 'PURCHASE:cancel':
    case 'SALE:cancel': {
      needStaff('cancel orders');
      if (o.lines.some((l) => toMilli(l.done) > 0)) throw conflict('Goods have already moved against this order, so it cannot be cancelled');
      if (o.status === 'CANCELLED' || o.status === 'CLOSED') throw conflict('This order is already closed');
      const n = note();
      o.status = 'CANCELLED';
      log(o, 'Cancelled', n);
      return ok(expand(o));
    }
  }
  return null;
}

function publicParty({ companyId: _c, ...p }: DbParty): Party { return p; }

function expandOrder(db: WithTrade, t: TradeDb, o: DbOrder): Order {
  const party = t.parties.find((p) => p.id === o.partyId)!;
  const w = db.warehouses.find((x) => x.id === o.warehouseId)!;
  const s = settingsOf(t, o.companyId);
  const name = (id: string) => { const u = db.users.find((x) => x.id === id); return u ? `${u.firstName} ${u.lastName}` : 'Someone'; };
  const creator = db.users.find((u) => u.id === o.createdById);
  let sub = 0;
  let tax = 0;
  const lines = o.lines.map((l) => {
    const p = db.products.find((x) => x.id === l.productId)!;
    const amount = lineAmount(l.quantity, l.unitPrice);
    const lt = taxOf(amount, l.taxRate);
    sub += amount;
    tax += lt;
    // The order's stock movements say which warehouse each item really went through (deliveries can be split).
    const by = new Map<string, number>();
    for (const m of db.movements) {
      if (m.companyId !== o.companyId || m.reference !== o.number || m.productId !== l.productId) continue;
      const wid = o.kind === 'PURCHASE' ? (m.type === 'RECEIPT' ? m.toWarehouseId : null) : (m.type === 'ISSUE' ? m.fromWarehouseId : null);
      if (wid) by.set(wid, (by.get(wid) ?? 0) + toMilli(m.quantity));
    }
    const sources = [...by].map(([wid, q]) => { const x = db.warehouses.find((y) => y.id === wid)!; return { warehouse: { id: x.id, code: x.code, name: x.name }, quantity: fromMilli(q) }; });
    return { id: l.id, product: { id: p.id, sku: p.sku, name: p.name, unit: p.unit }, quantity: l.quantity, unitPrice: rupees(paise(l.unitPrice)), taxRate: l.taxRate, done: l.done, amount: rupees(amount), tax: rupees(lt), sources };
  });
  let document: Order['document'] = null;
  if (o.document) {
    let ds = 0;
    let dt = 0;
    for (const d of o.document.lines) {
      const l = o.lines.find((x) => x.id === d.lineId)!;
      const a = lineAmount(d.quantity, l.unitPrice);
      ds += a;
      dt += taxOf(a, l.taxRate);
    }
    document = { number: o.document.number, date: o.document.date, subtotal: rupees(ds), tax: rupees(dt), total: rupees(ds + dt) };
  }
  const paid = o.payments.reduce((a, p) => a + paise(p.amount), 0);
  return {
    id: o.id, kind: o.kind, number: o.number, status: o.status,
    party: { id: party.id, name: party.name, state: party.state, gstin: party.gstin },
    warehouse: { id: w.id, code: w.code, name: w.name },
    orderDate: o.orderDate, notes: o.notes, lines,
    subtotal: rupees(sub), tax: rupees(tax), total: rupees(sub + tax),
    taxSplit: party.state === s.gstState ? 'INTRA' : 'INTER',
    needsApproval: o.kind === 'PURCHASE' && sub + tax > paise(s.approvalLimit),
    changePending: !!o.pendingChange,
    document,
    payments: o.payments.map(({ createdById: _b, ...p }) => p),
    paid: rupees(paid),
    paymentStatus: !document ? null : paid === 0 ? 'UNPAID' : paid >= paise(document.total) ? 'PAID' : 'PARTLY_PAID',
    history: o.history.map((h) => ({ at: h.at, by: name(h.byId), action: h.action, note: h.note })),
    createdBy: { id: o.createdById, firstName: creator?.firstName ?? '', lastName: creator?.lastName ?? '' },
    createdAt: o.createdAt, updatedAt: o.updatedAt,
  };
}
