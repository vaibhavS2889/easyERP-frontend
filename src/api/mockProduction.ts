/**
 * Production for the in-browser demo, in the backend's conventions (company-scoped data, decimals as strings, the same errors):
 *
 *   GET/PATCH /production/settings
 *   GET/POST /production/boms, GET/PATCH /production/boms/:id
 *   GET/POST /production/work-orders, GET /production/work-orders/:id
 *   POST /production/work-orders/from-sales { salesOrderId }: work orders for what a sales order still needs
 *   POST /production/work-orders/:id/{release|issue|send|log|output|return|close|cancel}
 *   POST /production/work-orders/:id/outputs/:entryId/{approve|reject}
 *   GET /production/scrap-report?month=YYYY-MM: expected against actual scrap, and each work order's material balance
 *
 * The flow: a bill of materials (BOM) says what one piece needs and its steps (OP10, OP20, …).
 * A work order makes N pieces: material is issued out of the raw-material store, each step logs
 * good and rejected pieces (a step can only work on what the step before passed on; outside steps
 * go to a job worker and come back), and a production entry puts good parts into the finished-goods
 * store and rejects and scrap into the reject store, after approval if the company wants that.
 *
 * Material balance: with a finished weight per piece on the BOM, every work order checks that
 * (good + rejected) × finished weight + scrap matches the material used for those pieces, within a
 * tolerance (the BOM's, else the company's, 5% by default). More than was issued is refused; a gap
 * over the tolerance needs a reason before the work order can be closed.
 */
import type { Request, Response } from './client';
import {
  WORK_ORDER_STATUSES, type Bom, type MaterialBalance, type ProductionSettings, type ScrapReport, type Role, type StepStatus, type WorkOrder, type WorkOrderStatus,
} from './types';
import { HttpError, V, badRequest, conflict, contains, forbidden, fromMilli, move, notFound, nowIso, paginate, toMilli, uuid, type Db } from './mock';
import { nextNumber as tradeNumber, trade, type DbOrder, type DbParty, type WithTrade } from './mockTrade';

interface DbStep { id: string; name: string; workstation: string | null; minutes: string | null; outside: boolean; jobWorker: string | null }
interface DbBom {
  id: string; companyId: string; code: string; productId: string;
  materials: { productId: string; quantity: string }[];
  scrap: { productId: string; quantity: string } | null;
  operations: DbStep[];
  rmWarehouseId: string; fgWarehouseId: string; rejectWarehouseId: string;
  /** Weight of one finished piece, in the scrap item's unit; turns on the material balance. */
  netWeight?: string | null;
  /** Allowed gap in the material balance, in %; null uses the company's. */
  tolerance?: string | null;
  notes: string | null; isActive: boolean; createdAt: string; updatedAt: string;
}
/** Quantities on work orders are kept in thousandths (like stock), so the maths is exact. */
interface DbWoStep extends DbStep { code: string; sent: number; good: number; rejected: number }
interface DbOutput {
  id: string; number: string; good: number; rejected: number; scrap: number; status: 'PENDING' | 'APPROVED' | 'REJECTED';
  note: string | null; byId: string; at: string; decidedById: string | null; decisionNote: string | null;
}
interface DbWo {
  id: string; companyId: string; number: string; status: WorkOrderStatus; productId: string; bomId: string;
  quantity: number; dueDate: string | null; salesOrderId: string | null; notes: string | null;
  /** The work order this one makes parts for. */
  parentId?: string | null;
  /** Pieces material has been issued for, after returns. */
  issued: number;
  /** Copied from the BOM when the work order is made, so later BOM edits don't change it. */
  materials: { productId: string; perPiece: string }[];
  scrapProductId: string | null;
  scrapPerPiece?: string | null;
  netWeight?: string | null;
  tolerance?: string | null;
  rmWarehouseId: string; fgWarehouseId: string; rejectWarehouseId: string;
  operations: DbWoStep[];
  outputs: DbOutput[];
  history: { at: string; byId: string; action: string; note: string | null }[];
  createdById: string; createdAt: string; updatedAt: string;
}
export interface ProductionDb {
  boms: DbBom[];
  workOrders: DbWo[];
  settings: Record<string, ProductionSettings>;
  seq: Record<string, number>;
  seeded: string[];
  /** Companies given the sample assembly (a part made from parts made in-house). */
  assemblies?: string[];
}
type WithProduction = WithTrade & { production?: ProductionDb };
type Me = { id: string; role: Role; companyId: string | null };

// Wrapped, not aliased: mock.ts imports this file before it defines these.
const M = (s: string) => toMilli(s);
const F = (m: number) => fromMilli(m);
/** Material for `pieces` (thousandths) at `per` a piece, in thousandths. */
const times = (per: string, pieces: number) => Math.round((M(per) * pieces) / 1000);
const today = (days = 0) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

function prod(db: WithProduction): ProductionDb {
  db.production ??= { boms: [], workOrders: [], settings: {}, seq: {}, seeded: [] };
  return db.production;
}
const settingsOf = (p: ProductionDb, cid: string) => {
  const x = (p.settings[cid] ??= { approveOutput: false, scrapTolerance: '5' });
  x.scrapTolerance ??= '5';
  return x;
};
const nextNumber = (p: ProductionDb, cid: string, prefix: string) => {
  const k = `${cid}:${prefix}`;
  p.seq[k] = (p.seq[k] ?? 0) + 1;
  return `${prefix}-${String(p.seq[k]).padStart(4, '0')}`;
};
const productRef = (db: Db, id: string) => { const x = db.products.find((p) => p.id === id)!; return { id: x.id, sku: x.sku, name: x.name, unit: x.unit }; };
const whRef = (db: Db, id: string) => { const x = db.warehouses.find((w) => w.id === id)!; return { id: x.id, code: x.code, name: x.name }; };
const onHand = (db: Db, productId: string, warehouseId: string) => db.stock[`${productId}:${warehouseId}`]?.q ?? 0;
const userName = (db: Db, id: string | null) => { const u = id ? db.users.find((x) => x.id === id) : undefined; return u ? `${u.firstName} ${u.lastName}` : 'Someone'; };

// ─── Where a work order stands, worked out from what was recorded ───

function calc(wo: DbWo) {
  let input = wo.issued;
  let upstreamDone = wo.issued >= wo.quantity;
  const steps = wo.operations.map((o, i) => {
    const processed = o.good + o.rejected;
    const atVendor = o.outside ? o.sent - processed : 0;
    const canLog = o.outside ? atVendor : input - processed;
    const canSend = o.outside ? input - o.sent : 0;
    let status: StepStatus;
    if (i === 0 && wo.issued === 0) status = 'AWAITING_MATERIAL';
    else if (atVendor > 0) status = 'AT_VENDOR';
    else if (canLog > 0 || canSend > 0) status = 'READY';
    else if (upstreamDone) status = 'DONE';
    else status = i === 0 ? 'AWAITING_MATERIAL' : 'BLOCKED';
    const row = { o, input, canLog, canSend, status };
    upstreamDone = status === 'DONE';
    input = o.good;
    return row;
  });
  const sum = (s: DbOutput['status'], k: 'good' | 'rejected') => wo.outputs.filter((e) => e.status === s).reduce((a, e) => a + e[k], 0);
  const produced = sum('APPROVED', 'good');
  const rejected = sum('APPROVED', 'rejected');
  const pendingGood = sum('PENDING', 'good');
  const pendingRej = sum('PENDING', 'rejected');
  const last = steps.at(-1);
  const first = steps[0];
  const outputLeft = last ? last.o.good - produced - pendingGood : wo.issued - produced - rejected - pendingGood - pendingRej;
  const rejectsLeft = last ? wo.operations.reduce((a, o) => a + o.rejected, 0) - rejected - pendingRej : 0;
  const returnable = first ? wo.issued - (first.o.outside ? first.o.sent : first.o.good + first.o.rejected) : outputLeft;
  return { steps, produced, rejected, pendingGood, pendingRej, outputLeft, rejectsLeft, returnable };
}

// ─── Material balance: does what came out match the material that went in? ───

function balanceOf(db: Db, wo: DbWo, extra = { pieces: 0, scrap: 0 }): MaterialBalance & { raw: { issued: number; out: number } } {
  const tolerance = wo.tolerance ?? settingsOf(prodOf(db), wo.companyId).scrapTolerance ?? '5';
  const unit = wo.scrapProductId ? productRef(db, wo.scrapProductId).unit : '';
  const live = wo.outputs.filter((e) => e.status !== 'REJECTED');
  const pieces = live.reduce((a, e) => a + e.good + e.rejected, 0) + extra.pieces;
  const scrap = live.reduce((a, e) => a + e.scrap, 0) + extra.scrap;
  const empty = { unit, issued: '0', inProcess: '0', used: '0', pieces: F(pieces), parts: '0', scrap: F(scrap), unaccounted: '0', unaccountedPct: '0', tolerance };
  const skip = (reason: string) => ({ ...empty, state: 'NOT_CHECKED' as const, reason, raw: { issued: 0, out: 0 } });
  if (!wo.scrapProductId) return skip('The bill of materials has no scrap item');
  if (!wo.netWeight) return skip('Add the finished weight per piece to the bill of materials');
  const other = wo.materials.map((m) => productRef(db, m.productId)).filter((p) => p.unit !== unit);
  if (other.length) return skip(`${other.map((p) => p.sku).join(', ')} is counted in ${other[0].unit}, scrap in ${unit}: they can't be compared`);
  const perPiece = wo.materials.reduce((a, m) => a + M(m.perPiece), 0); // thousandths of a unit per piece
  const issued = Math.round((perPiece * wo.issued) / 1000);
  const used = Math.round((perPiece * pieces) / 1000);
  const parts = times(wo.netWeight, pieces);
  const out = parts + scrap;
  const gap = used - out;
  const pct = used > 0 ? Math.round((gap / used) * 1000) / 10 : 0;
  const state = out > issued ? 'OVER_ISSUED' : pieces === 0 ? 'NOTHING_YET' : pct > Number(tolerance) ? 'OVER_TOLERANCE' : 'OK';
  return {
    unit, issued: F(issued), inProcess: F(Math.max(0, issued - used)), used: F(used), pieces: F(pieces), parts: F(parts), scrap: F(scrap),
    unaccounted: F(gap), unaccountedPct: String(pct), tolerance, state, reason: null, raw: { issued, out },
  };
}
const publicBalance = (b: ReturnType<typeof balanceOf>): MaterialBalance => { const { raw: _raw, ...rest } = b; return rest; };

// ─── Actions, shared by the routes and the sample data ───

function log(wo: DbWo, byId: string, action: string, note: string | null = null, at = nowIso()) {
  wo.history.push({ at, byId, action, note });
  wo.updatedAt = at;
}
const pcs = (m: number) => `${F(m)} pcs`;

function issue(db: Db, wo: DbWo, pieces: number, byId: string) {
  if (wo.status === 'DRAFT') throw conflict('Release the work order before issuing material');
  if (wo.status !== 'RELEASED' && wo.status !== 'IN_PROGRESS') throw conflict('Material can only be issued to an open work order');
  const left = wo.quantity - wo.issued;
  if (left <= 0) throw conflict('Material for every piece has been issued already');
  if (pieces > left) throw badRequest('Validation failed', { pieces: [`Only ${pcs(left)} are left to issue for`] });
  const rm = db.warehouses.find((w) => w.id === wo.rmWarehouseId)!;
  // Check every material first, so the message can say how many pieces the store can cover.
  for (const m of wo.materials) {
    const need = times(m.perPiece, pieces);
    const have = onHand(db, m.productId, rm.id);
    if (have < need) {
      const p = productRef(db, m.productId);
      const enough = Math.floor(have / M(m.perPiece)) * 1000;
      throw new HttpError(409, 'INSUFFICIENT_STOCK',
        `Not enough ${p.sku} in ${rm.name}: ${F(have)} ${p.unit} there, ${F(need)} ${p.unit} needed for ${pcs(pieces)}.` +
        (enough > 0 ? ` That covers ${pcs(enough)}: issue those now, and buy or transfer the rest.` : ' Buy it or transfer it there first.'),
        { available: F(have), requested: F(need) });
    }
  }
  const part = productRef(db, wo.productId);
  for (const m of wo.materials) {
    move(db, wo.companyId, byId, { type: 'ISSUE', productId: m.productId, warehouseId: rm.id, quantity: F(times(m.perPiece, pieces)), reference: wo.number, note: `Issued to production: ${part.sku} ${pcs(pieces)}` });
  }
  wo.issued += pieces;
  wo.status = 'IN_PROGRESS';
  const what = wo.materials.map((m) => { const p = productRef(db, m.productId); return `${p.sku} ${F(times(m.perPiece, pieces))} ${p.unit}`; }).join(', ');
  log(wo, byId, `Material issued for ${pcs(pieces)}: ${what}`, `From ${rm.name}`);
}

function stepOf(wo: DbWo, id: string) {
  const i = wo.operations.findIndex((o) => o.id === id);
  if (i < 0) throw notFound('Step not found on this work order');
  return { i, row: calc(wo).steps[i] };
}

function send(wo: DbWo, stepId: string, quantity: number, challan: string | null, byId: string) {
  if (wo.status !== 'IN_PROGRESS') throw conflict('Issue material first: the work order is not in production');
  const { i, row } = stepOf(wo, stepId);
  if (!row.o.outside) throw badRequest(`${row.o.code} is done in-house: log it instead`);
  if (row.canSend <= 0) throw conflict(i === 0 ? 'Nothing to send: issue material first' : `Nothing to send yet: ${wo.operations[i - 1].code} hasn’t passed any more pieces on`);
  if (quantity > row.canSend) throw badRequest('Validation failed', { quantity: [`Only ${pcs(row.canSend)} are ready to send`] });
  row.o.sent += quantity;
  log(wo, byId, `${row.o.code} ${row.o.name}: ${pcs(quantity)} sent to ${row.o.jobWorker ?? 'the job worker'}`, challan ? `Challan ${challan}` : null);
}

function logStep(wo: DbWo, stepId: string, good: number, rejected: number, extra: { operator?: string | null; shift?: string | null; note?: string | null }, byId: string, at?: string) {
  if (wo.status !== 'IN_PROGRESS') throw conflict(wo.status === 'RELEASED' ? 'Issue material first' : 'This work order is not in production');
  const { i, row } = stepOf(wo, stepId);
  if (good + rejected <= 0) throw badRequest('Validation failed', { good: ['Enter good or rejected pieces'] });
  if (good + rejected > row.canLog) {
    const why = row.o.outside
      ? (row.canLog > 0 ? `Only ${pcs(row.canLog)} are with ${row.o.jobWorker ?? 'the job worker'}` : `Nothing is with ${row.o.jobWorker ?? 'the job worker'}: send pieces out first`)
      : row.status === 'AWAITING_MATERIAL' ? 'Issue material first'
      : row.canLog > 0 ? `${row.o.code} can take at most ${pcs(row.canLog)} now${i > 0 ? `: ${wo.operations[i - 1].code} has passed on ${pcs(row.input)}` : ''}`
      : i > 0 ? `Nothing has reached ${row.o.code} yet: ${wo.operations[i - 1].code} must finish some pieces first` : `Every issued piece has been through ${row.o.code}: issue more material`;
    throw badRequest('Validation failed', { good: [why] });
  }
  row.o.good += good;
  row.o.rejected += rejected;
  const who = [extra.operator && `Operator ${extra.operator}`, extra.shift && `shift ${extra.shift}`, extra.note].filter(Boolean).join(' · ') || null;
  log(wo, byId, `${row.o.code} ${row.o.name}: ${pcs(good)} good${rejected ? `, ${pcs(rejected)} rejected` : ''}${row.o.outside ? ` (back from ${row.o.jobWorker ?? 'job worker'})` : ''}`, who, at);
}

function post(db: Db, wo: DbWo, e: DbOutput, byId: string) {
  const part = productRef(db, wo.productId);
  if (e.good) move(db, wo.companyId, byId, { type: 'RECEIPT', productId: wo.productId, warehouseId: wo.fgWarehouseId, quantity: F(e.good), reference: wo.number, note: `Produced: ${part.sku} (${e.number})` });
  if (e.rejected) move(db, wo.companyId, byId, { type: 'RECEIPT', productId: wo.productId, warehouseId: wo.rejectWarehouseId, quantity: F(e.rejected), reference: wo.number, note: `Rejected in production (${e.number})` });
  if (e.scrap && wo.scrapProductId) move(db, wo.companyId, byId, { type: 'RECEIPT', productId: wo.scrapProductId, warehouseId: wo.rejectWarehouseId, quantity: F(e.scrap), reference: wo.number, note: `Scrap from ${part.sku} (${e.number})` });
  const c = calc(wo);
  if (c.produced + c.rejected >= wo.quantity && wo.status === 'IN_PROGRESS') { wo.status = 'COMPLETED'; log(wo, byId, 'Completed: every piece is accounted for'); }
}

function output(db: Db, wo: DbWo, good: number, rejected: number, scrap: number, note: string | null, needsApproval: boolean, byId: string) {
  if (wo.status !== 'IN_PROGRESS') throw conflict(wo.status === 'RELEASED' ? 'Issue material first' : 'This work order is not in production');
  const c = calc(wo);
  const errors: Record<string, string[]> = {};
  if (good + rejected + scrap <= 0) errors.good = ['Enter the good pieces, rejects or scrap'];
  const last = wo.operations.at(-1);
  if (good > c.outputLeft) errors.good = [c.outputLeft > 0 ? `Only ${pcs(c.outputLeft)} are ready${last ? `: ${last.code} has passed ${pcs(last.good)}` : ''}` : last ? `No finished pieces yet: log ${last.code} first` : 'No pieces left: issue more material'];
  if (last && rejected > c.rejectsLeft) errors.rejected = [c.rejectsLeft > 0 ? `Only ${pcs(c.rejectsLeft)} were rejected at the steps` : 'No rejects were logged at the steps'];
  if (!last && good + rejected > c.outputLeft) errors.rejected = [`Good and rejected together can be at most ${pcs(c.outputLeft)}`];
  if (scrap > 0 && !wo.scrapProductId) errors.scrap = ['The bill of materials has no scrap item'];
  if (!Object.keys(errors).length) {
    const b = balanceOf(db, wo, { pieces: good + rejected, scrap });
    if (b.state === 'OVER_ISSUED') {
      errors.scrap = [`Parts and scrap come to ${F(b.raw.out)} ${b.unit}, but only ${F(b.raw.issued)} ${b.unit} of material was issued: check the scrap weight`];
    }
  }
  if (Object.keys(errors).length) throw badRequest('Validation failed', errors);
  const e: DbOutput = { id: uuid(), number: nextNumber(prodOf(db), wo.companyId, 'PE'), good, rejected, scrap, status: needsApproval ? 'PENDING' : 'APPROVED', note, byId, at: nowIso(), decidedById: null, decisionNote: null };
  wo.outputs.push(e);
  const scrapUnit = wo.scrapProductId ? productRef(db, wo.scrapProductId).unit : '';
  const what = [`${pcs(good)} good`, rejected && `${pcs(rejected)} rejected`, scrap && `${F(scrap)} ${scrapUnit} scrap`].filter(Boolean).join(', ');
  log(wo, byId, `Production entry ${e.number}: ${what}${needsApproval ? '. Waiting for approval' : ''}`, note);
  if (!needsApproval) post(db, wo, e, byId);
  return e;
}
const prodOf = (db: Db) => prod(db as WithProduction);

function returnMaterial(db: Db, wo: DbWo, pieces: number, byId: string) {
  if (wo.status !== 'IN_PROGRESS' && wo.status !== 'COMPLETED') throw conflict('Nothing is issued to this work order');
  const c = calc(wo);
  if (c.returnable <= 0) throw conflict('All issued material has gone into production');
  if (pieces > c.returnable) throw badRequest('Validation failed', { pieces: [`Material for at most ${pcs(c.returnable)} is unused`] });
  for (const m of wo.materials) {
    move(db, wo.companyId, byId, { type: 'RECEIPT', productId: m.productId, warehouseId: wo.rmWarehouseId, quantity: F(times(m.perPiece, pieces)), reference: wo.number, note: 'Unused material returned from production' });
  }
  wo.issued -= pieces;
  if (wo.issued === 0) wo.status = 'RELEASED';
  log(wo, byId, `Material for ${pcs(pieces)} returned to ${whRef(db, wo.rmWarehouseId).name}`);
}

// ─── Sample data for the Demo Company: an auto-parts maker that presses steel into parts ───

export function prepareProduction(db: WithProduction): boolean {
  const p = prod(db);
  const todo = db.companies.filter((c) => !p.seeded.includes(c.id));
  for (const c of todo) seed(db, p, c.id);
  const old = p.boms.some((b) => b.netWeight === undefined) || p.workOrders.some((w) => w.netWeight === undefined);
  if (old) upgrade(db, p);
  p.assemblies ??= [];
  const assy = db.companies.filter((c) => p.seeded.includes(c.id) && !p.assemblies!.includes(c.id));
  for (const c of assy) seedAssembly(db, p, c.id);
  return todo.length > 0 || old || assy.length > 0;
}

/** A two-level sample: the bracket assembly is welded from two gussets and a stay (both pressed in-house) and bought bolts. */
function seedAssembly(db: WithProduction, p: ProductionDb, cid: string) {
  p.assemblies!.push(cid);
  const company = db.companies.find((c) => c.id === cid);
  if (company?.code !== 'DEMO') return;
  const sku = (s: string) => db.products.find((x) => x.companyId === cid && x.sku === s);
  const gusset = sku('GUSSET-IN-R'), stay = sku('STAY-MTG');
  const main = db.warehouses.find((w) => w.companyId === cid && w.code === 'MAIN');
  const rej = db.warehouses.find((w) => w.companyId === cid && w.code === 'REJ') ?? main;
  const admin = db.users.find((u) => u.companyId === cid && u.role === 'ADMIN');
  if (!gusset || !stay || !main || !rej || !admin || sku('BRKT-ASSY')) return;
  const at = nowIso();
  const add = (s: string, name: string, category: string, unit: string, cost: string | null, sale: string | null, reorder: string) => {
    const x = { id: uuid(), companyId: cid, sku: s, name, description: null, category, unit, costPrice: cost, salePrice: sale, reorderLevel: reorder, isActive: true, createdAt: at, updatedAt: at };
    db.products.push(x);
    return x;
  };
  // The demo already sells M8 bolts; the assembly uses the same item.
  let bolt = sku('BOLT-M8');
  if (!bolt) {
    bolt = add('BOLT-M8', 'Hex bolt M8 x 25', 'Bought-out', 'pcs', '2.50', null, '1000');
    move(db, cid, admin.id, { type: 'RECEIPT', productId: bolt.id, warehouseId: main.id, quantity: '2000', reference: 'OPENING-STOCK', note: 'Sample opening stock' });
  }
  const assy = add('BRKT-ASSY', 'Bracket assembly LH', 'Assemblies', 'pcs', '95', '160', '20');
  const step = (name: string, workstation: string | null, minutes: string | null, jobWorker: string | null = null): DbStep =>
    ({ id: uuid(), name, workstation, minutes, outside: !!jobWorker, jobWorker });
  p.boms.push({
    id: uuid(), companyId: cid, code: nextNumber(p, cid, 'BOM'), productId: assy.id,
    materials: [{ productId: gusset.id, quantity: '2' }, { productId: stay.id, quantity: '1' }, { productId: bolt.id, quantity: '4' }],
    scrap: null, netWeight: null, tolerance: null,
    operations: [step('Welding', 'Welding bay 1', '2'), step('Powder coating', null, null, 'Shree Powder Coaters'), step('Final inspection', 'QC table', '0.5')],
    rmWarehouseId: main.id, fgWarehouseId: main.id, rejectWarehouseId: rej.id,
    notes: 'Two gussets and a stay, welded and coated', isActive: true, createdAt: at, updatedAt: at,
  });
}

function seed(db: WithProduction, p: ProductionDb, cid: string) {
  p.seeded.push(cid);
  const company = db.companies.find((c) => c.id === cid);
  if (company?.code !== 'DEMO') return;
  if (!company.enabledModules.includes('production')) company.enabledModules.push('production');
  settingsOf(p, cid).approveOutput = true;
  const at = nowIso();
  const admin = db.users.find((u) => u.companyId === cid && u.role === 'ADMIN')!;
  const manager = db.users.find((u) => u.companyId === cid && u.role === 'MANAGER') ?? admin;
  const employee = db.users.find((u) => u.companyId === cid && u.role === 'EMPLOYEE') ?? admin;
  const main = db.warehouses.find((w) => w.companyId === cid && w.code === 'MAIN')!;
  let rej = db.warehouses.find((w) => w.companyId === cid && w.code === 'REJ');
  if (!rej) { rej = { id: uuid(), companyId: cid, code: 'REJ', name: 'Reject Store', address: 'Behind press shop, Main plant', isActive: true, createdAt: at, updatedAt: at }; db.warehouses.push(rej); }

  const item = (sku: string, name: string, category: string, unit: string, cost: string | null, sale: string | null, reorder: string, opening: string) => {
    let x = db.products.find((y) => y.companyId === cid && y.sku === sku);
    if (!x) {
      x = { id: uuid(), companyId: cid, sku, name, description: null, category, unit, costPrice: cost, salePrice: sale, reorderLevel: reorder, isActive: true, createdAt: at, updatedAt: at };
      db.products.push(x);
      if (Number(opening) > 0) move(db, cid, admin.id, { type: 'RECEIPT', productId: x.id, warehouseId: main.id, quantity: opening, reference: 'OPENING-STOCK', note: 'Sample opening stock' });
    }
    return x.id;
  };
  const crca = item('CRCA-1.6', 'CRCA steel sheet 1.6 mm', 'Raw material', 'kg', '68', null, '500', '1200');
  const hr = item('HR-3.0', 'HR steel strip 3.0 mm', 'Raw material', 'kg', '62', null, '400', '800');
  const pipe = item('MS-PIPE-19', 'MS pipe 19 mm OD', 'Raw material', 'm', '45', null, '100', '300');
  const scrap = item('SCRAP-MS', 'MS steel scrap', 'Scrap', 'kg', '30', '32', '0', '0');
  const gusset = item('GUSSET-IN-R', 'Gusset inner R', 'Finished parts', 'pcs', '9.50', '18', '200', '0');
  const stay = item('STAY-MTG', 'Stay mounting bracket', 'Finished parts', 'pcs', '14', '24', '150', '0');
  const pipeL = item('PIPE-L', 'Pipe L bend', 'Finished parts', 'pcs', '31', '55', '50', '0');

  const step = (name: string, workstation: string | null, minutes: string | null, jobWorker: string | null = null): DbStep =>
    ({ id: uuid(), name, workstation, minutes, outside: !!jobWorker, jobWorker });
  const bom = (productId: string, materials: [string, string][], scrapQty: string | null, netWeight: string | null, operations: DbStep[], notes: string | null = null) => {
    const b: DbBom = {
      id: uuid(), companyId: cid, code: nextNumber(p, cid, 'BOM'), productId, materials: materials.map(([productId, quantity]) => ({ productId, quantity })),
      scrap: scrapQty ? { productId: scrap, quantity: scrapQty } : null, operations, netWeight, tolerance: null, rmWarehouseId: main.id, fgWarehouseId: main.id, rejectWarehouseId: rej!.id,
      notes, isActive: true, createdAt: at, updatedAt: at,
    };
    p.boms.push(b);
    return b;
  };
  const bGusset = bom(gusset, [[crca, '0.18']], '0.03', '0.15', [
    step('Shearing', 'Shearing M/C 1', '0.2'), step('Blanking', 'Press 100T', '0.3'), step('Piercing', 'Press 60T', '0.25'),
    step('Forming', 'Press 100T', '0.3'), step('Zinc plating', null, null, 'Sai Plating Works'), step('Final inspection', 'QC table', '0.1'),
  ], 'Buyer part name: GUSSET INNER R (Indo Auto)');
  const bStay = bom(stay, [[hr, '0.42']], '0.05', '0.37', [
    step('Blanking', 'Press 100T', '0.3'), step('Bending', 'Press brake', '0.5'), step('Piercing', 'Press 60T', '0.25'), step('Inspection', 'QC table', '0.1'),
  ]);
  const bPipe = bom(pipeL, [[pipe, '0.65']], '0.02', '0.42', [
    step('Cutting', 'Pipe cutter', '0.4'), step('Bending', 'Pipe bender', '0.8'), step('End forming', 'Press 60T', '0.4'), step('Inspection', 'QC table', '0.1'),
  ]);

  // A buyer and a confirmed order that production works towards.
  const t = trade(db);
  const buyer: DbParty = { id: uuid(), companyId: cid, kind: 'CUSTOMER', name: 'Indo Auto Components Pvt Ltd', gstin: '27AACCI4521R1Z3', state: 'Maharashtra', phone: '+919823011223', email: 'purchase@indoauto.example', address: 'Chakan MIDC, Pune', isActive: true, createdAt: at, updatedAt: at };
  t.parties.push(buyer);
  const so: DbOrder = {
    id: uuid(), companyId: cid, kind: 'SALE', number: tradeNumber(t, cid, 'SO'), status: 'CONFIRMED', partyId: buyer.id, warehouseId: main.id, orderDate: today(-3),
    notes: 'Monthly schedule, December', document: null, payments: [], createdById: manager.id, createdAt: at, updatedAt: at,
    lines: [
      { id: uuid(), productId: gusset, quantity: '500', unitPrice: '18', taxRate: '18', done: '0' },
      { id: uuid(), productId: stay, quantity: '300', unitPrice: '24', taxRate: '18', done: '0' },
    ],
    history: [{ at, byId: manager.id, action: 'Quote created', note: null }, { at, byId: manager.id, action: 'Confirmed', note: 'Schedule received by email' }],
  };
  t.orders.push(so);

  const wo1 = makeWo(db, p, bGusset, M('200'), today(5), so.id, null, manager.id);
  release(wo1, manager.id);
  issue(db, wo1, M('200'), employee.id);
  const [s1, s2, s3, s4, s5] = wo1.operations;
  logStep(wo1, s1.id, M('200'), 0, { operator: 'Ramesh', shift: 'A' }, employee.id);
  logStep(wo1, s2.id, M('196'), M('4'), { operator: 'Ramesh', shift: 'A', note: 'Burr on edge' }, employee.id);
  logStep(wo1, s3.id, M('150'), 0, { operator: 'Sunil', shift: 'B' }, employee.id);
  logStep(wo1, s4.id, M('120'), M('2'), { operator: 'Sunil', shift: 'B' }, employee.id);
  send(wo1, s5.id, M('100'), 'JW/112', employee.id);

  const wo2 = makeWo(db, p, bStay, M('300'), today(8), so.id, null, manager.id);
  release(wo2, manager.id);

  const wo3 = makeWo(db, p, bPipe, M('100'), today(-1), null, 'For stock', manager.id);
  release(wo3, manager.id);
  issue(db, wo3, M('100'), employee.id);
  const steps3 = wo3.operations;
  logStep(wo3, steps3[0].id, M('100'), 0, { operator: 'Vijay', shift: 'A' }, employee.id);
  logStep(wo3, steps3[1].id, M('98'), M('2'), { operator: 'Vijay', shift: 'A', note: 'Wrinkle at bend' }, employee.id);
  logStep(wo3, steps3[2].id, M('98'), 0, { operator: 'Vijay', shift: 'A' }, employee.id);
  logStep(wo3, steps3[3].id, M('98'), 0, { operator: 'Asha', shift: 'General' }, employee.id);
  const e = output(db, wo3, M('98'), M('2'), M('2'), null, true, employee.id);
  e.status = 'APPROVED'; e.decidedById = manager.id;
  log(wo3, manager.id, `Production entry ${e.number} approved: stock updated`);
  post(db, wo3, e, manager.id);

  makeWo(db, p, bGusset, M('300'), today(12), null, 'Buffer stock for January', manager.id);

  // Two finished batches for the scrap report: one balances, one has material unaccounted for.
  const finished = (pieces: string, rejected: string, scrapKg: string, notes: string) => {
    const wo = makeWo(db, p, bStay, M(pieces), today(-2), null, notes, manager.id);
    release(wo, manager.id);
    issue(db, wo, M(pieces), employee.id);
    for (const [i, o] of wo.operations.entries()) logStep(wo, o.id, M(pieces) - (i >= 1 ? M(rejected) : 0), i === 1 ? M(rejected) : 0, { operator: 'Manoj', shift: 'A' }, employee.id);
    output(db, wo, M(pieces) - M(rejected), M(rejected), M(scrapKg), null, false, manager.id);
    return wo;
  };
  const ok = finished('50', '1', '2.3', 'For stock');
  ok.status = 'CLOSED';
  log(ok, manager.id, 'Closed');
  finished('40', '0', '1', 'For stock: scrap weighed light');
}

/** Demo data saved before the material balance existed: give the sample parts their finished weights. */
function upgrade(db: WithProduction, p: ProductionDb) {
  const weights: Record<string, string> = { 'GUSSET-IN-R': '0.15', 'STAY-MTG': '0.37', 'PIPE-L': '0.42' };
  for (const b of p.boms) {
    if (b.netWeight !== undefined) continue;
    b.netWeight = weights[db.products.find((x) => x.id === b.productId)?.sku ?? ''] ?? null;
    b.tolerance = null;
  }
  for (const w of p.workOrders) {
    if (w.netWeight !== undefined) continue;
    const b = p.boms.find((x) => x.id === w.bomId);
    w.netWeight = b?.netWeight ?? null; w.tolerance = b?.tolerance ?? null; w.scrapPerPiece = b?.scrap?.quantity ?? null;
  }
}

function makeWo(db: Db, p: ProductionDb, b: DbBom, quantity: number, dueDate: string | null, salesOrderId: string | null, notes: string | null, byId: string) {
  const at = nowIso();
  const wo: DbWo = {
    id: uuid(), companyId: b.companyId, number: nextNumber(p, b.companyId, 'WO'), status: 'DRAFT', productId: b.productId, bomId: b.id,
    quantity, dueDate, salesOrderId, notes, issued: 0,
    materials: b.materials.map((m) => ({ productId: m.productId, perPiece: m.quantity })), scrapProductId: b.scrap?.productId ?? null,
    scrapPerPiece: b.scrap?.quantity ?? null, netWeight: b.netWeight ?? null, tolerance: b.tolerance ?? null,
    rmWarehouseId: b.rmWarehouseId, fgWarehouseId: b.fgWarehouseId, rejectWarehouseId: b.rejectWarehouseId,
    operations: b.operations.map((o, i) => ({ ...o, code: `OP${(i + 1) * 10}`, sent: 0, good: 0, rejected: 0 })),
    outputs: [], history: [], createdById: byId, createdAt: at, updatedAt: at,
  };
  p.workOrders.push(wo);
  log(wo, byId, `Created for ${pcs(quantity)} of ${productRef(db, b.productId).sku}`, notes);
  return wo;
}
function release(wo: DbWo, byId: string) {
  if (wo.status !== 'DRAFT') throw conflict('Only a draft can be released');
  wo.status = 'RELEASED';
  log(wo, byId, 'Released to the shop floor');
}

// ─── Routes ───

export function productionRoutes(db: WithProduction, me: Me, req: Request, seg: string[]): Response | null {
  if (seg[0] !== 'production') return null;
  if (!me.companyId) throw forbidden('Sign in as a company user to use this');
  const cid = me.companyId;
  const company = db.companies.find((c) => c.id === cid)!;
  if (!company.enabledModules.includes('production')) throw forbidden('The production module is not enabled for your company');
  const p = prod(db);
  const q = (req.query ?? {}) as Record<string, unknown>;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ok = (b: unknown, status = 200): Response => ({ status, body: b });
  const staff = me.role === 'ADMIN' || me.role === 'MANAGER';
  const needStaff = (what: string) => { if (!staff) throw forbidden(`Only admins and managers can ${what}`); };
  const idOf = (s: string) => { const v = new V({ id: s }); const id = v.uuid('id'); v.done(); return id!; };
  const { method } = req;

  if (seg[1] === 'settings' && seg.length === 2) {
    if (method === 'GET') return ok(settingsOf(p, cid));
    if (method === 'PATCH') {
      if (me.role !== 'ADMIN') throw forbidden('Only admins can change these settings');
      const v = new V(body);
      const approveOutput = v.bool('approveOutput');
      const scrapTolerance = v.decimal('scrapTolerance', 1, { optional: true });
      if (scrapTolerance !== undefined && Number(scrapTolerance) > 50) (v.errors.scrapTolerance ??= []).push('At most 50%');
      v.done();
      if (approveOutput !== undefined) settingsOf(p, cid).approveOutput = approveOutput;
      if (scrapTolerance != null) settingsOf(p, cid).scrapTolerance = scrapTolerance;
      return ok(settingsOf(p, cid));
    }
  }

  const product = (id: string, field: string, v: V) => {
    const x = db.products.find((y) => y.id === id && y.companyId === cid);
    if (!x) (v.errors[field] ??= []).push('Item not found');
    else if (!x.isActive) (v.errors[field] ??= []).push(`${x.sku} is inactive`);
    return x;
  };
  const warehouse = (id: string | undefined, field: string, v: V) => {
    if (!id) return;
    const x = db.warehouses.find((y) => y.id === id && y.companyId === cid);
    if (!x) (v.errors[field] ??= []).push('Warehouse not found');
    else if (!x.isActive) (v.errors[field] ??= []).push(`${x.name} is deactivated`);
  };

  // ── Bills of materials ──
  if (seg[1] === 'boms') {
    const mine = p.boms.filter((b) => b.companyId === cid);
    if (method === 'GET' && seg.length === 2) {
      const v = new V(q);
      const search = v.str('search', { min: 1, max: 200, optional: true });
      const productId = v.uuid('productId', true);
      const isActive = v.flag('isActive');
      const pg = v.paging();
      v.done();
      const items = mine.map((b) => expandBom(db, b))
        .filter((b) => (!productId || b.product.id === productId) && (isActive === undefined || b.isActive === isActive)
          && (!search || contains(b.code, search) || contains(b.product.sku, search) || contains(b.product.name, search)))
        .sort((a, b) => a.product.sku.localeCompare(b.product.sku));
      return ok(paginate(items, pg));
    }
    const fields = (v: V, partial: boolean) => {
      const productId = v.uuid('productId', partial);
      const rmWarehouseId = v.uuid('rmWarehouseId', partial);
      const fgWarehouseId = v.uuid('fgWarehouseId', partial);
      const rejectWarehouseId = v.uuid('rejectWarehouseId', partial);
      const notes = v.str('notes', { max: 1000, optional: true, nullable: true });
      const isActive = v.bool('isActive');
      const scrapProductId = body.scrapProductId === null || body.scrapProductId === '' ? null : v.uuid('scrapProductId', true);
      const scrapQuantity = body.scrapQuantity === null || body.scrapQuantity === '' ? null : v.decimal('scrapQuantity', 3, { optional: true, positive: true });
      const netWeight = body.netWeight === null || body.netWeight === '' ? null : v.decimal('netWeight', 3, { optional: true, positive: true });
      const tolerance = body.tolerance === null || body.tolerance === '' ? null : v.decimal('tolerance', 1, { optional: true });
      if (tolerance && Number(tolerance) > 50) (v.errors.tolerance ??= []).push('At most 50%');
      let materials: { productId: string; quantity: string }[] | undefined;
      if (body.materials !== undefined || !partial) {
        const raw = body.materials;
        if (!Array.isArray(raw) || !raw.length) v.errors.materials = ['Add at least one raw material'];
        materials = (Array.isArray(raw) ? raw : []).map((r, i) => {
          const lv = new V((r ?? {}) as Record<string, unknown>);
          const m = { productId: lv.uuid('productId')!, quantity: lv.decimal('quantity', 3, { positive: true })! };
          for (const [k, e] of Object.entries(lv.errors)) (v.errors[`materials.${i}.${k}`] ??= []).push(...e);
          return m;
        });
      }
      let operations: DbStep[] | undefined;
      if (body.operations !== undefined || !partial) {
        const raw = body.operations;
        if (!Array.isArray(raw)) v.errors.operations = ['Expected a list of steps'];
        else if (raw.length > 30) v.errors.operations = ['At most 30 steps'];
        operations = (Array.isArray(raw) ? raw : []).map((r, i) => {
          const src = (r ?? {}) as Record<string, unknown>;
          const lv = new V(src);
          const o: DbStep = {
            id: typeof src.id === 'string' ? src.id : uuid(),
            name: lv.str('name', { min: 1, max: 100 }) ?? '',
            workstation: lv.str('workstation', { max: 100, optional: true, nullable: true }) || null,
            minutes: lv.decimal('minutes', 2, { optional: true, nullable: true }) ?? null,
            outside: lv.bool('outside') ?? false,
            jobWorker: lv.str('jobWorker', { max: 200, optional: true, nullable: true }) || null,
          };
          if (o.outside && !o.jobWorker) (lv.errors.jobWorker ??= []).push('Name the job worker for an outside step');
          if (!o.outside) o.jobWorker = null;
          for (const [k, e] of Object.entries(lv.errors)) (v.errors[`operations.${i}.${k}`] ??= []).push(...e);
          return o;
        });
      }
      return { productId, rmWarehouseId, fgWarehouseId, rejectWarehouseId, notes, isActive, scrapProductId, scrapQuantity, netWeight, tolerance, materials, operations };
    };
    const check = (v: V, f: ReturnType<typeof fields>, partProductId: string) => {
      if (f.productId) product(f.productId, 'productId', v);
      f.materials?.forEach((m, i) => {
        if (!m.productId) return;
        product(m.productId, `materials.${i}.productId`, v);
        if (m.productId === partProductId) (v.errors[`materials.${i}.productId`] ??= []).push('A part can’t be made from itself');
      });
      if (f.materials && new Set(f.materials.map((m) => m.productId)).size < f.materials.length) (v.errors.materials ??= []).push('Each raw material once, please');
      if (f.scrapProductId) product(f.scrapProductId, 'scrapProductId', v);
      if (f.scrapProductId && !f.scrapQuantity && f.scrapQuantity !== undefined) (v.errors.scrapQuantity ??= []).push('How much scrap per piece?');
      if (f.netWeight && f.materials) {
        const units = new Set(f.materials.map((m) => db.products.find((x) => x.id === m.productId)?.unit));
        const total = f.materials.reduce((a, m) => a + Number(m.quantity || 0), 0);
        if (units.size === 1 && Number(f.netWeight) > total) (v.errors.netWeight ??= []).push(`Can’t weigh more than the ${total} of material that goes into it`);
      }
      warehouse(f.rmWarehouseId, 'rmWarehouseId', v);
      warehouse(f.fgWarehouseId, 'fgWarehouseId', v);
      warehouse(f.rejectWarehouseId, 'rejectWarehouseId', v);
      v.done();
    };
    const activeFor = (productId: string, except?: string) => mine.find((b) => b.productId === productId && b.isActive && b.id !== except);
    /** Following the active BOMs, does a material lead back to the part? Checked whenever the BOM is (or becomes) active. */
    const refuseLoop = (partId: string, materials: { productId: string }[], except?: string) => {
      const sku = (id: string) => productRef(db, id).sku;
      const walk = (pid: string, path: string[], seen: Set<string>): string[] | null => {
        if (pid === partId) return [...path, sku(pid)];
        if (seen.has(pid)) return null;
        seen.add(pid);
        const sub = mine.find((x) => x.productId === pid && x.isActive && x.id !== except && x.productId !== partId);
        for (const m of sub?.materials ?? []) { const hit = walk(m.productId, [...path, sku(pid)], seen); if (hit) return hit; }
        return null;
      };
      materials.forEach((m, i) => {
        const chain = walk(m.productId, [sku(partId)], new Set());
        if (chain) throw badRequest('Validation failed', { [`materials.${i}.productId`]: [`A part can’t contain itself: ${chain.join(' → ')}`] });
      });
    };
    if (method === 'POST' && seg.length === 2) {
      needStaff('manage bills of materials');
      const v = new V(body);
      const f = fields(v, false);
      check(v, f, f.productId!);
      const active = f.isActive ?? true;
      const clash = active && activeFor(f.productId!);
      if (clash) throw conflict(`${productRef(db, f.productId!).sku} already has an active bill of materials (${clash.code}): deactivate it first`);
      if (active) refuseLoop(f.productId!, f.materials!);
      const at = nowIso();
      const b: DbBom = {
        id: uuid(), companyId: cid, code: nextNumber(p, cid, 'BOM'), productId: f.productId!, materials: f.materials!,
        scrap: f.scrapProductId && f.scrapQuantity ? { productId: f.scrapProductId, quantity: f.scrapQuantity } : null,
        operations: f.operations!, rmWarehouseId: f.rmWarehouseId!, fgWarehouseId: f.fgWarehouseId!, rejectWarehouseId: f.rejectWarehouseId!,
        netWeight: f.netWeight ?? null, tolerance: f.tolerance ?? null,
        notes: f.notes || null, isActive: active, createdAt: at, updatedAt: at,
      };
      p.boms.push(b);
      return ok(expandBom(db, b), 201);
    }
    const id = idOf(seg[2]);
    const b = mine.find((x) => x.id === id);
    if (!b) throw notFound('Bill of materials not found');
    if (method === 'GET' && seg.length === 3) return ok(expandBom(db, b));
    if (method === 'PATCH' && seg.length === 3) {
      needStaff('manage bills of materials');
      const v = new V(body);
      const f = fields(v, true);
      check(v, f, f.productId ?? b.productId);
      const productId = f.productId ?? b.productId;
      const active = f.isActive ?? b.isActive;
      const clash = active && activeFor(productId, b.id);
      if (clash) throw conflict(`${productRef(db, productId).sku} already has an active bill of materials (${clash.code}): deactivate it first`);
      if (active) refuseLoop(productId, f.materials ?? b.materials, b.id);
      b.productId = productId;
      b.isActive = active;
      if (f.materials) b.materials = f.materials;
      if (f.operations) b.operations = f.operations;
      if (f.rmWarehouseId) b.rmWarehouseId = f.rmWarehouseId;
      if (f.fgWarehouseId) b.fgWarehouseId = f.fgWarehouseId;
      if (f.rejectWarehouseId) b.rejectWarehouseId = f.rejectWarehouseId;
      if (f.notes !== undefined) b.notes = f.notes || null;
      if (f.netWeight !== undefined) b.netWeight = f.netWeight;
      if (f.tolerance !== undefined) b.tolerance = f.tolerance;
      if (f.scrapProductId === null) b.scrap = null;
      else if (f.scrapProductId) b.scrap = { productId: f.scrapProductId, quantity: f.scrapQuantity ?? b.scrap?.quantity ?? '0' };
      else if (f.scrapQuantity && b.scrap) b.scrap.quantity = f.scrapQuantity;
      b.updatedAt = nowIso();
      return ok(expandBom(db, b));
    }
    return null;
  }

  if (seg[1] === 'scrap-report' && seg.length === 2 && method === 'GET') {
    const v = new V(q);
    const month = v.str('month', { max: 7, optional: true, re: [/^\d{4}-\d{2}$/, 'Use YYYY-MM'] }) ?? nowIso().slice(0, 7);
    v.done();
    return ok(scrapReport(db, p.workOrders.filter((w) => w.companyId === cid), month));
  }

  if (seg[1] !== 'work-orders') return null;
  const orders = p.workOrders.filter((w) => w.companyId === cid);
  const expand = (w: DbWo) => expandWo(db, w);

  if (method === 'GET' && seg.length === 2) {
    const v = new V(q);
    const status = v.oneOf<WorkOrderStatus>('status', WORK_ORDER_STATUSES);
    const search = v.str('search', { min: 1, max: 200, optional: true });
    const salesOrderId = v.uuid('salesOrderId', true);
    const productId = v.uuid('productId', true);
    const parentWorkOrderId = v.uuid('parentWorkOrderId', true);
    const pg = v.paging();
    v.done();
    const items = orders
      .filter((w) => (!status || w.status === status) && (!salesOrderId || w.salesOrderId === salesOrderId) && (!productId || w.productId === productId)
        && (!parentWorkOrderId || w.parentId === parentWorkOrderId))
      .map(expand)
      .filter((w) => !search || contains(w.number, search) || contains(w.product.sku, search) || contains(w.product.name, search) || contains(w.salesOrder?.number, search) || contains(w.salesOrder?.customer, search))
      .map((w, i) => ({ w, i }))
      .sort((a, b) => b.w.createdAt.localeCompare(a.w.createdAt) || b.i - a.i)
      .map(({ w }) => w);
    return ok(paginate(items, pg));
  }

  const activeBom = (productId: string) => p.boms.find((b) => b.companyId === cid && b.productId === productId && b.isActive);
  const saleOf = (id: string) => trade(db).orders.find((o) => o.id === id && o.companyId === cid && o.kind === 'SALE');

  if (method === 'POST' && seg.length === 2) {
    needStaff('create work orders');
    const v = new V(body);
    const productId = v.uuid('productId');
    const quantity = v.decimal('quantity', 3, { positive: true });
    const dueDate = v.str('dueDate', { max: 10, optional: true, nullable: true, re: [/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'] });
    const salesOrderId = body.salesOrderId === null || body.salesOrderId === '' ? null : v.uuid('salesOrderId', true);
    const notes = v.str('notes', { max: 1000, optional: true, nullable: true });
    const parentId = body.parentWorkOrderId === null || body.parentWorkOrderId === '' ? null : v.uuid('parentWorkOrderId', true);
    if (productId) product(productId, 'productId', v);
    const parent = parentId ? orders.find((w) => w.id === parentId) : undefined;
    if (parentId && !parent) (v.errors.parentWorkOrderId ??= []).push('Work order not found');
    v.done();
    if (parent && (parent.status === 'CLOSED' || parent.status === 'CANCELLED')) throw conflict(`${parent.number} is ${parent.status.toLowerCase()}`);
    const b = activeBom(productId!);
    if (!b) throw badRequest('Validation failed', { productId: [`${productRef(db, productId!).sku} has no active bill of materials: add one first`] });
    if (salesOrderId && !saleOf(salesOrderId)) throw notFound('Sales order not found');
    const wo = makeWo(db, p, b, M(quantity!), dueDate || null, salesOrderId ?? null, notes || null, me.id);
    if (parent) { wo.parentId = parent.id; log(parent, me.id, `${wo.number} made for ${pcs(wo.quantity)} of ${productRef(db, wo.productId).sku}`); }
    return ok(expand(wo), 201);
  }

  if (method === 'POST' && seg[2] === 'from-sales' && seg.length === 3) {
    needStaff('create work orders');
    const v = new V(body);
    const salesOrderId = v.uuid('salesOrderId');
    v.done();
    const so = saleOf(salesOrderId!);
    if (!so) throw notFound('Sales order not found');
    if (so.status !== 'CONFIRMED' && so.status !== 'PARTIALLY_DELIVERED') throw conflict('Only a confirmed order that isn’t fully delivered can go to production');
    const created: WorkOrder[] = [];
    const skipped: { sku: string; reason: string }[] = [];
    for (const l of so.lines) {
      const part = productRef(db, l.productId);
      const remaining = M(l.quantity) - M(l.done);
      if (remaining <= 0) { skipped.push({ sku: part.sku, reason: 'already delivered' }); continue; }
      const b = activeBom(l.productId);
      if (!b) { skipped.push({ sku: part.sku, reason: 'no bill of materials: it is bought, not made' }); continue; }
      const covered = orders.filter((w) => w.salesOrderId === so.id && w.productId === l.productId && w.status !== 'CANCELLED')
        .reduce((a, w) => a + (w.status === 'CLOSED' ? calc(w).produced : w.quantity), 0);
      const inStock = onHand(db, l.productId, b.fgWarehouseId);
      const need = remaining - covered - inStock;
      if (need <= 0) {
        skipped.push({ sku: part.sku, reason: covered > 0 ? `work orders already cover ${pcs(covered)}` : `${pcs(inStock)} in stock already` });
        continue;
      }
      const notes = [inStock > 0 && `${pcs(inStock)} taken from stock`, covered > 0 && `${pcs(covered)} on earlier work orders`].filter(Boolean).join('; ') || null;
      const wo = makeWo(db, p, b, need, null, so.id, notes, me.id);
      created.push(expand(wo));
    }
    return ok({ created, skipped }, created.length ? 201 : 200);
  }

  const id = idOf(seg[2]);
  const wo = orders.find((x) => x.id === id);
  if (!wo) throw notFound('Work order not found');
  if (method === 'GET' && seg.length === 3) return ok(expand(wo));
  if (method !== 'POST') return null;
  const note = () => { const v = new V(body); const n = v.str('note', { max: 1000, optional: true, nullable: true }); v.done(); return n || null; };
  const amount = (k: string, v: V, optional = false) => { const x = v.decimal(k, 3, { optional }); return x ? M(x) : 0; };

  // Approve or reject a waiting production entry.
  if (seg[3] === 'outputs' && seg.length === 6) {
    needStaff('approve production entries');
    const e = wo.outputs.find((x) => x.id === seg[4]);
    if (!e) throw notFound('Production entry not found');
    if (e.status !== 'PENDING') throw conflict('This entry has been decided already');
    const n = note();
    if (seg[5] === 'approve') {
      e.status = 'APPROVED'; e.decidedById = me.id; e.decisionNote = n;
      log(wo, me.id, `Production entry ${e.number} approved: stock updated`, n);
      post(db, wo, e, me.id);
      return ok(expand(wo));
    }
    if (seg[5] === 'reject') {
      if (!n) throw badRequest('Validation failed', { note: ['Say why, so it can be corrected and entered again'] });
      e.status = 'REJECTED'; e.decidedById = me.id; e.decisionNote = n;
      log(wo, me.id, `Production entry ${e.number} rejected: nothing moved`, n);
      return ok(expand(wo));
    }
    return null;
  }
  if (seg.length !== 4) return null;

  switch (seg[3]) {
    case 'release': {
      needStaff('release work orders');
      note();
      release(wo, me.id);
      return ok(expand(wo));
    }
    case 'issue': {
      const v = new V(body);
      const pieces = amount('pieces', v);
      if (v.has('pieces') && pieces <= 0) (v.errors.pieces ??= []).push('Must be greater than 0');
      v.done();
      issue(db, wo, pieces, me.id);
      return ok(expand(wo));
    }
    case 'send': {
      const v = new V(body);
      const stepId = v.str('stepId', { min: 1, max: 100 });
      const quantity = amount('quantity', v);
      const challan = v.str('challan', { max: 100, optional: true, nullable: true });
      if (v.has('quantity') && quantity <= 0) (v.errors.quantity ??= []).push('Must be greater than 0');
      v.done();
      send(wo, stepId!, quantity, challan || null, me.id);
      return ok(expand(wo));
    }
    case 'log': {
      const v = new V(body);
      const stepId = v.str('stepId', { min: 1, max: 100 });
      const good = amount('good', v, true);
      const rejected = amount('rejected', v, true);
      const operator = v.str('operator', { max: 100, optional: true, nullable: true });
      const shift = v.str('shift', { max: 20, optional: true, nullable: true });
      const n = v.str('note', { max: 1000, optional: true, nullable: true });
      v.done();
      logStep(wo, stepId!, good, rejected, { operator, shift, note: n }, me.id);
      return ok(expand(wo));
    }
    case 'output': {
      const v = new V(body);
      const good = amount('good', v, true);
      const rejected = amount('rejected', v, true);
      const scrapQty = amount('scrap', v, true);
      const n = v.str('note', { max: 1000, optional: true, nullable: true });
      v.done();
      // A manager or admin's own entry needs no second approval.
      output(db, wo, good, rejected, scrapQty, n || null, settingsOf(p, cid).approveOutput && !staff, me.id);
      return ok(expand(wo));
    }
    case 'return': {
      const v = new V(body);
      const pieces = amount('pieces', v);
      if (v.has('pieces') && pieces <= 0) (v.errors.pieces ??= []).push('Must be greater than 0');
      v.done();
      returnMaterial(db, wo, pieces, me.id);
      return ok(expand(wo));
    }
    case 'close': {
      needStaff('close work orders');
      const n = note();
      if (wo.status !== 'IN_PROGRESS' && wo.status !== 'COMPLETED') throw conflict('Only a work order in production or completed can be closed');
      if (wo.outputs.some((e) => e.status === 'PENDING')) throw conflict('Approve or reject the waiting production entries first');
      const b = balanceOf(db, wo);
      if (b.state === 'OVER_TOLERANCE' && !n) {
        throw badRequest('Validation failed', { note: [`${b.unaccountedPct}% of the material (${b.unaccounted} ${b.unit}) isn’t accounted for, over the ${b.tolerance}% allowed: say why before closing`] });
      }
      const c = calc(wo);
      const short = wo.quantity - c.produced - c.rejected;
      wo.status = 'CLOSED';
      const gap = b.state === 'OVER_TOLERANCE' ? ` with ${b.unaccounted} ${b.unit} (${b.unaccountedPct}%) of material unaccounted for` : '';
      log(wo, me.id, (short > 0 ? `Closed short: ${pcs(c.produced)} made of ${pcs(wo.quantity)}` : 'Closed') + gap, n);
      return ok(expand(wo));
    }
    case 'cancel': {
      needStaff('cancel work orders');
      const n = note();
      if (wo.status !== 'DRAFT' && wo.status !== 'RELEASED') throw conflict(wo.status === 'IN_PROGRESS' ? 'Material is issued: return it first, or close the work order' : 'This work order is already finished');
      wo.status = 'CANCELLED';
      log(wo, me.id, 'Cancelled', n);
      return ok(expand(wo));
    }
  }
  return null;
}

function expandBom(db: Db, b: DbBom): Bom {
  return {
    id: b.id, code: b.code, product: productRef(db, b.productId),
    materials: b.materials.map((m) => ({ product: productRef(db, m.productId), quantity: m.quantity })),
    scrap: b.scrap ? { product: productRef(db, b.scrap.productId), quantity: b.scrap.quantity } : null,
    operations: b.operations.map((o, i) => ({ ...o, code: `OP${(i + 1) * 10}` })),
    rmWarehouse: whRef(db, b.rmWarehouseId), fgWarehouse: whRef(db, b.fgWarehouseId), rejectWarehouse: whRef(db, b.rejectWarehouseId),
    netWeight: b.netWeight ?? null, tolerance: b.tolerance ?? null,
    notes: b.notes, isActive: b.isActive, createdAt: b.createdAt, updatedAt: b.updatedAt,
  };
}

function expandWo(db: WithProduction, w: DbWo): WorkOrder {
  const c = calc(w);
  const so = w.salesOrderId ? trade(db).orders.find((o) => o.id === w.salesOrderId) : undefined;
  const customer = so ? trade(db).parties.find((x) => x.id === so.partyId)?.name ?? '' : '';
  const toIssue = Math.max(0, w.quantity - w.issued);
  const creator = db.users.find((u) => u.id === w.createdById);
  return {
    id: w.id, number: w.number, status: w.status, product: productRef(db, w.productId),
    bom: { id: w.bomId, code: prod(db).boms.find((b) => b.id === w.bomId)?.code ?? '' },
    quantity: F(w.quantity), dueDate: w.dueDate, salesOrder: so ? { id: so.id, number: so.number, customer } : null, notes: w.notes,
    parentWorkOrder: (() => { const x = w.parentId ? prod(db).workOrders.find((y) => y.id === w.parentId) : undefined; return x ? { id: x.id, number: x.number, product: { sku: productRef(db, x.productId).sku } } : null; })(),
    children: prod(db).workOrders.filter((y) => y.parentId === w.id).map((y) => ({ id: y.id, number: y.number, status: y.status, product: { sku: productRef(db, y.productId).sku }, quantity: F(y.quantity) })),
    rmWarehouse: whRef(db, w.rmWarehouseId), fgWarehouse: whRef(db, w.fgWarehouseId), rejectWarehouse: whRef(db, w.rejectWarehouseId),
    issued: F(w.issued), toIssue: F(toIssue), returnable: F(Math.max(0, c.returnable)),
    materials: w.materials.map((m) => {
      const available = onHand(db, m.productId, w.rmWarehouseId);
      const stillNeeded = times(m.perPiece, toIssue);
      return {
        product: productRef(db, m.productId), perPiece: m.perPiece, required: F(times(m.perPiece, w.quantity)), issued: F(times(m.perPiece, w.issued)),
        available: F(available), short: F(Math.max(0, stillNeeded - available)),
      };
    }),
    scrapProduct: w.scrapProductId ? productRef(db, w.scrapProductId) : null,
    netWeight: w.netWeight ?? null,
    balance: publicBalance(balanceOf(db, w)),
    operations: c.steps.map(({ o, input, canLog, canSend, status }) => ({
      id: o.id, code: o.code, name: o.name, workstation: o.workstation, minutes: o.minutes, outside: o.outside, jobWorker: o.jobWorker,
      input: F(input), good: F(o.good), rejected: F(o.rejected), sent: F(o.sent), canLog: F(Math.max(0, canLog)), canSend: F(Math.max(0, canSend)), status,
    })),
    produced: F(c.produced), rejected: F(c.rejected), outputLeft: F(Math.max(0, c.outputLeft)), rejectsLeft: F(Math.max(0, c.rejectsLeft)),
    pending: { good: F(c.pendingGood), rejected: F(c.pendingRej) },
    outputs: w.outputs.map((e) => ({
      id: e.id, number: e.number, good: F(e.good), rejected: F(e.rejected), scrap: F(e.scrap), status: e.status, note: e.note,
      by: userName(db, e.byId), at: e.at, decidedBy: e.decidedById ? userName(db, e.decidedById) : null, decisionNote: e.decisionNote,
    })),
    history: w.history.map((h) => ({ at: h.at, by: userName(db, h.byId), action: h.action, note: h.note })),
    createdBy: { id: w.createdById, firstName: creator?.firstName ?? '', lastName: creator?.lastName ?? '' },
    createdAt: w.createdAt, updatedAt: w.updatedAt,
  };
}

/** Scrap from the production entries made in a month, against what the BOM expects, with each work order's material balance. */
function scrapReport(db: WithProduction, orders: DbWo[], month: string): ScrapReport {
  const rows = orders.flatMap((w) => {
    const entries = w.outputs.filter((e) => e.status === 'APPROVED' && e.at.slice(0, 7) === month);
    if (!entries.length || !w.scrapProductId) return [];
    const pieces = entries.reduce((a, e) => a + e.good + e.rejected, 0);
    const actual = entries.reduce((a, e) => a + e.scrap, 0);
    const expected = w.scrapPerPiece ? times(w.scrapPerPiece, pieces) : 0;
    const b = balanceOf(db, w);
    return [{
      workOrder: { id: w.id, number: w.number, status: w.status }, product: productRef(db, w.productId), unit: productRef(db, w.scrapProductId).unit,
      pieces: F(pieces), expected: F(expected), actual: F(actual), difference: F(actual - expected),
      balance: publicBalance(b),
    }];
  }).sort((a, b) => a.workOrder.number.localeCompare(b.workOrder.number));
  const sum = (k: 'expected' | 'actual') => F(rows.reduce((a, r) => a + M(r[k]), 0));
  return {
    month, rows,
    totals: { expected: sum('expected'), actual: sum('actual'), difference: F(rows.reduce((a, r) => a + M(r.difference), 0)) },
    flagged: rows.filter((r) => r.balance.state === 'OVER_TOLERANCE' || r.balance.state === 'OVER_ISSUED').length,
  };
}
