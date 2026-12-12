/**
 * Posting engine. Every business action is a function that takes a (cloned) tenant
 * state, validates, and mutates it: documents, stock ledger and double-entry journals
 * move together, so the books always reconcile with operations.
 */
import { addDays, round2 } from './format';
import type {
  Approval, Bill, CustomEntity, CustomValues, Invoice, Journal, JournalLine, Line, ModuleKey, NumberKey,
  Party, Payment, PurchaseOrder, Role, SalesOrder, TaxTotals, TenantState,
} from './types';

export class ErpError extends Error {}

/** Overridable clock so seeded history gets realistic timestamps. */
export const clock = { now: () => new Date().toISOString() };

let idCounter = 0;
export const uid = (p = 'id') => `${p}_${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------------------------------------------------------------- chart of accounts

export type AccountType = 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense';
export const ACCOUNTS: { name: string; type: AccountType }[] = [
  { name: 'Bank', type: 'Asset' },
  { name: 'Cash', type: 'Asset' },
  { name: 'Accounts Receivable', type: 'Asset' },
  { name: 'Inventory', type: 'Asset' },
  { name: 'Input CGST', type: 'Asset' },
  { name: 'Input SGST', type: 'Asset' },
  { name: 'Input IGST', type: 'Asset' },
  { name: 'Accounts Payable', type: 'Liability' },
  { name: 'Goods Received Not Billed', type: 'Liability' },
  { name: 'Output CGST', type: 'Liability' },
  { name: 'Output SGST', type: 'Liability' },
  { name: 'Output IGST', type: 'Liability' },
  { name: "Owners' Capital", type: 'Equity' },
  { name: 'Sales', type: 'Income' },
  { name: 'Purchase Price Variance', type: 'Expense' },
  { name: 'Cost of Goods Sold', type: 'Expense' },
  { name: 'Stock Adjustment', type: 'Expense' },
  { name: 'Operating Expenses', type: 'Expense' },
];
export const accountType = (name: string) => ACCOUNTS.find((a) => a.name === name)?.type ?? 'Expense';

// ---------------------------------------------------------------- GST

export const INDIAN_STATES: Record<string, string> = {
  '07': 'Delhi', '24': 'Gujarat', '27': 'Maharashtra', '29': 'Karnataka', '33': 'Tamil Nadu',
  '09': 'Uttar Pradesh', '08': 'Rajasthan', '36': 'Telangana', '19': 'West Bengal', '06': 'Haryana',
};
export const STATE_NAMES = Object.values(INDIAN_STATES).sort();
export const stateCode = (state: string) => Object.entries(INDIAN_STATES).find(([, n]) => n === state)?.[0] ?? '';

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export function validateGstin(gstin: string, state?: string): string | null {
  if (!gstin) return null; // unregistered party allowed
  if (!GSTIN_RE.test(gstin)) return 'GSTIN must be 15 characters, e.g. 27AABCS1234F1Z5';
  if (state && stateCode(state) && gstin.slice(0, 2) !== stateCode(state))
    return `GSTIN state code ${gstin.slice(0, 2)} does not match ${state} (${stateCode(state)})`;
  return null;
}

/** Intra-state supply splits into CGST+SGST; inter-state is IGST. */
export function taxTotals(lines: Line[], sameState: boolean): TaxTotals {
  let taxable = 0, tax = 0;
  for (const l of lines) {
    const t = round2(l.qty * l.rate);
    taxable += t;
    tax += round2((t * l.gstRate) / 100);
  }
  taxable = round2(taxable);
  tax = round2(tax);
  const half = round2(tax / 2);
  return sameState
    ? { taxable, cgst: half, sgst: round2(tax - half), igst: 0, total: round2(taxable + tax) }
    : { taxable, cgst: 0, sgst: 0, igst: tax, total: round2(taxable + tax) };
}

export const party = (s: TenantState, id: string) => s.parties.find((p) => p.id === id);
export const item = (s: TenantState, id: string) => s.items.find((i) => i.id === id);
export const isIntraState = (s: TenantState, p?: Party) => !p || p.state === s.company.state;
export const docTotals = (s: TenantState, partyId: string, lines: Line[]) => taxTotals(lines, isIntraState(s, party(s, partyId)));

// ---------------------------------------------------------------- permissions

export const ALL_MODULES: ModuleKey[] = ['dashboard', 'masters', 'sales', 'purchase', 'inventory', 'accounting', 'approvals', 'customise', 'import', 'settings', 'audit'];
export const ROLE_MODULES: Record<Role, ModuleKey[]> = {
  Owner: ALL_MODULES,
  Accountant: ['dashboard', 'masters', 'sales', 'purchase', 'inventory', 'accounting', 'approvals', 'import', 'audit'],
  Sales: ['dashboard', 'masters', 'sales', 'inventory', 'approvals'],
  Store: ['dashboard', 'masters', 'purchase', 'inventory', 'approvals'],
};

export type Action =
  | 'master.edit' | 'sales.create' | 'sales.deliver' | 'sales.invoice' | 'sales.receipt'
  | 'purchase.create' | 'purchase.receive' | 'purchase.bill' | 'purchase.pay'
  | 'stock.adjust' | 'accounts.journal' | 'accounts.lock' | 'config.edit' | 'data.import';

export const ROLE_ACTIONS: Record<Role, Action[]> = {
  Owner: ['master.edit', 'sales.create', 'sales.deliver', 'sales.invoice', 'sales.receipt', 'purchase.create', 'purchase.receive', 'purchase.bill', 'purchase.pay', 'stock.adjust', 'accounts.journal', 'accounts.lock', 'config.edit', 'data.import'],
  Accountant: ['master.edit', 'sales.invoice', 'sales.receipt', 'purchase.bill', 'purchase.pay', 'accounts.journal', 'accounts.lock', 'data.import'],
  Sales: ['sales.create', 'sales.deliver', 'sales.invoice'],
  Store: ['purchase.create', 'purchase.receive', 'sales.deliver', 'stock.adjust'],
};

export const PLAN_LIMITS: Record<string, { users: number; warehouses: number; approvalRules: number; customFields: number; price: number }> = {
  Starter: { users: 3, warehouses: 1, approvalRules: 1, customFields: 5, price: 4999 },
  Business: { users: 10, warehouses: 5, approvalRules: 5, customFields: 25, price: 9999 },
  Pro: { users: 50, warehouses: 20, approvalRules: 20, customFields: 100, price: 19999 },
};

export const currentUser = (s: TenantState) => s.users.find((u) => u.id === s.currentUserId) ?? s.users[0];
export const can = (s: TenantState, a: Action) => ROLE_ACTIONS[currentUser(s).role].includes(a);

function require(s: TenantState, a: Action) {
  if (!can(s, a)) throw new ErpError(`Your role (${currentUser(s).role}) is not allowed to do this.`);
}

// ---------------------------------------------------------------- helpers

function audit(s: TenantState, action: string, ref: string) {
  const u = currentUser(s);
  s.audit.unshift({ id: uid('au'), ts: clock.now(), user: u.name, role: u.role, action, ref });
  if (s.audit.length > 1000) s.audit.length = 1000;
}

function nextNo(s: TenantState, key: NumberKey) {
  const n = s.numbering[key];
  const no = `${n.prefix}${String(n.next).padStart(4, '0')}`;
  n.next += 1;
  return no;
}

function checkPeriod(s: TenantState, date: string) {
  if (s.company.lockDate && date <= s.company.lockDate)
    throw new ErpError(`Period is locked up to ${s.company.lockDate}. Choose a later date or ask the owner to unlock.`);
}

export function postJournal(s: TenantState, date: string, ref: string, narration: string, raw: JournalLine[]): Journal {
  checkPeriod(s, date);
  const lines = raw.filter((l) => l.dr || l.cr).map((l) => ({ ...l, dr: round2(l.dr), cr: round2(l.cr) }));
  const dr = round2(lines.reduce((a, l) => a + l.dr, 0));
  const cr = round2(lines.reduce((a, l) => a + l.cr, 0));
  if (dr !== cr) throw new ErpError(`Journal for ${ref} is not balanced (Dr ${dr} ≠ Cr ${cr}).`);
  if (!lines.length) throw new ErpError('Journal has no lines.');
  const j: Journal = { id: uid('jv'), date, ref, narration, lines };
  s.journals.push(j);
  return j;
}

function validateCustom(s: TenantState, entity: CustomEntity, values: CustomValues) {
  for (const f of s.customFields.filter((f) => f.entity === entity)) {
    const v = (values[f.key] ?? '').trim();
    if (f.required && !v) throw new ErpError(`${f.label} is required.`);
    if (v && f.type === 'number' && isNaN(Number(v))) throw new ErpError(`${f.label} must be a number.`);
    if (v && f.type === 'select' && !f.options.includes(v)) throw new ErpError(`${f.label} must be one of ${f.options.join(', ')}.`);
  }
}

function validateLines(s: TenantState, lines: Line[]) {
  if (!lines.length) throw new ErpError('Add at least one line.');
  for (const l of lines) {
    if (!item(s, l.itemId)) throw new ErpError('Select an item on every line.');
    if (!(l.qty > 0)) throw new ErpError('Quantity must be greater than zero.');
    if (!(l.rate >= 0)) throw new ErpError('Rate cannot be negative.');
  }
}

// ---------------------------------------------------------------- stock

export function onHand(s: TenantState, itemId: string, warehouseId?: string) {
  let q = 0;
  for (const m of s.stock) if (m.itemId === itemId && (!warehouseId || m.warehouseId === warehouseId)) q += m.qty;
  return round2(q);
}

/** Weighted-average cost over all receipts (opening, GRN, positive adjustments). */
export function avgCost(s: TenantState, itemId: string) {
  let q = 0, v = 0;
  for (const m of s.stock) {
    if (m.itemId !== itemId || m.qty <= 0 || m.kind === 'Transfer in') continue;
    q += m.qty;
    v += m.qty * m.rate;
  }
  return q ? round2(v / q) : item(s, itemId)?.purchasePrice ?? 0;
}

export const stockValue = (s: TenantState) =>
  round2(s.items.reduce((a, i) => a + onHand(s, i.id) * avgCost(s, i.id), 0));

// ---------------------------------------------------------------- approvals

function ruleFor(s: TenantState, doc: 'sales' | 'purchase', amount: number) {
  return s.approvalRules
    .filter((r) => r.doc === doc && amount >= r.minAmount)
    .sort((a, b) => b.minAmount - a.minAmount)[0];
}

function requestApproval(s: TenantState, doc: 'sales' | 'purchase', docId: string, docNo: string, amount: number): boolean {
  const rule = ruleFor(s, doc, amount);
  if (!rule) return false;
  const a: Approval = {
    id: uid('ap'), doc, docId, docNo, amount, ruleId: rule.id, approverRole: rule.approverRole,
    requestedBy: currentUser(s).name, requestedAt: clock.now(), status: 'Pending',
  };
  s.approvals.unshift(a);
  audit(s, `Approval requested (${rule.approverRole}) for ₹${amount.toLocaleString('en-IN')}`, docNo);
  return true;
}

export function canDecide(s: TenantState, a: Approval) {
  const role = currentUser(s).role;
  return a.status === 'Pending' && (role === a.approverRole || role === 'Owner');
}

export function decideApproval(s: TenantState, approvalId: string, approve: boolean, comment = '') {
  const a = s.approvals.find((x) => x.id === approvalId);
  if (!a) throw new ErpError('Approval not found.');
  if (!canDecide(s, a)) throw new ErpError(`Only ${a.approverRole} or Owner can decide this approval.`);
  a.status = approve ? 'Approved' : 'Rejected';
  a.decidedBy = currentUser(s).name;
  a.decidedAt = clock.now();
  a.comment = comment;
  if (a.doc === 'sales') {
    const so = s.salesOrders.find((o) => o.id === a.docId)!;
    so.status = approve ? 'Confirmed' : 'Rejected';
  } else {
    const po = s.purchaseOrders.find((o) => o.id === a.docId)!;
    po.status = approve ? 'Approved' : 'Rejected';
  }
  audit(s, approve ? 'Approved' : `Rejected${comment ? ': ' + comment : ''}`, a.docNo);
}

// ---------------------------------------------------------------- masters

export function saveParty(s: TenantState, p: Party) {
  require(s, 'master.edit');
  if (!p.name.trim()) throw new ErpError('Name is required.');
  const err = validateGstin(p.gstin, p.state);
  if (err) throw new ErpError(err);
  validateCustom(s, p.kind, p.custom);
  const i = s.parties.findIndex((x) => x.id === p.id);
  if (i >= 0) s.parties[i] = p; else s.parties.push(p);
  audit(s, `${i >= 0 ? 'Updated' : 'Created'} ${p.kind}`, p.name);
}

export function saveItem(s: TenantState, it: TenantState['items'][number]) {
  require(s, 'master.edit');
  if (!it.code.trim() || !it.name.trim()) throw new ErpError('Code and name are required.');
  if (s.items.some((x) => x.code === it.code && x.id !== it.id)) throw new ErpError(`Item code ${it.code} already exists.`);
  if (![0, 5, 12, 18, 28].includes(it.gstRate)) throw new ErpError('GST rate must be 0, 5, 12, 18 or 28.');
  validateCustom(s, 'item', it.custom);
  const i = s.items.findIndex((x) => x.id === it.id);
  if (i >= 0) s.items[i] = it; else s.items.push(it);
  audit(s, `${i >= 0 ? 'Updated' : 'Created'} item`, it.code);
}

export function saveWarehouse(s: TenantState, name: string, city: string) {
  require(s, 'master.edit');
  const limit = PLAN_LIMITS[s.company.plan].warehouses;
  if (s.warehouses.length >= limit) throw new ErpError(`${s.company.plan} plan allows ${limit} warehouse(s). Upgrade to add more.`);
  if (!name.trim()) throw new ErpError('Name is required.');
  s.warehouses.push({ id: uid('wh'), name, city });
  audit(s, 'Created warehouse', name);
}

// ---------------------------------------------------------------- sales

export function createSalesOrder(
  s: TenantState,
  d: { date: string; customerId: string; warehouseId: string; lines: Line[]; notes: string; custom: CustomValues },
  asQuotation: boolean,
): SalesOrder {
  require(s, 'sales.create');
  if (!party(s, d.customerId)) throw new ErpError('Select a customer.');
  validateLines(s, d.lines);
  validateCustom(s, 'salesOrder', d.custom);
  const so: SalesOrder = { id: uid('so'), no: nextNo(s, 'salesOrder'), status: 'Quotation', ...d };
  s.salesOrders.unshift(so);
  audit(s, asQuotation ? 'Created quotation' : 'Created sales order', so.no);
  if (!asQuotation) confirmSalesOrder(s, so.id);
  return so;
}

export function confirmSalesOrder(s: TenantState, id: string) {
  const so = s.salesOrders.find((o) => o.id === id)!;
  if (so.status !== 'Quotation') throw new ErpError('Only quotations can be confirmed.');
  const total = docTotals(s, so.customerId, so.lines).total;
  so.status = requestApproval(s, 'sales', so.id, so.no, total) ? 'Pending approval' : 'Confirmed';
  if (so.status === 'Confirmed') audit(s, 'Confirmed order', so.no);
}

export function deliverSalesOrder(s: TenantState, id: string, date: string) {
  require(s, 'sales.deliver');
  const so = s.salesOrders.find((o) => o.id === id)!;
  if (so.status !== 'Confirmed') throw new ErpError('Only confirmed orders can be delivered.');
  checkPeriod(s, date);
  for (const l of so.lines) {
    const have = onHand(s, l.itemId, so.warehouseId);
    if (have < l.qty) throw new ErpError(`Not enough stock of ${item(s, l.itemId)?.name}: need ${l.qty}, have ${have}.`);
  }
  let cogs = 0;
  for (const l of so.lines) {
    const rate = avgCost(s, l.itemId);
    cogs += l.qty * rate;
    s.stock.push({ id: uid('sm'), date, itemId: l.itemId, warehouseId: so.warehouseId, qty: -l.qty, rate, kind: 'Delivery', ref: so.no });
  }
  postJournal(s, date, so.no, 'Goods delivered', [
    { account: 'Cost of Goods Sold', dr: cogs, cr: 0 },
    { account: 'Inventory', dr: 0, cr: cogs },
  ]);
  so.status = 'Delivered';
  audit(s, 'Delivered goods', so.no);
}

export function invoiceSalesOrder(s: TenantState, id: string, date: string): Invoice {
  require(s, 'sales.invoice');
  const so = s.salesOrders.find((o) => o.id === id)!;
  if (so.status !== 'Delivered') throw new ErpError('Deliver the order before invoicing.');
  const cust = party(s, so.customerId)!;
  const t = docTotals(s, so.customerId, so.lines);
  const inv: Invoice = {
    id: uid('inv'), no: nextNo(s, 'invoice'), date, dueDate: addDays(date, cust.creditDays), orderId: so.id,
    customerId: so.customerId, lines: so.lines, placeOfSupply: cust.state, paid: 0, ...t,
  };
  postJournal(s, date, inv.no, `Sales to ${cust.name}`, [
    { account: 'Accounts Receivable', dr: t.total, cr: 0 },
    { account: 'Sales', dr: 0, cr: t.taxable },
    { account: 'Output CGST', dr: 0, cr: t.cgst },
    { account: 'Output SGST', dr: 0, cr: t.sgst },
    { account: 'Output IGST', dr: 0, cr: t.igst },
  ]);
  s.invoices.unshift(inv);
  so.status = 'Invoiced';
  so.invoiceId = inv.id;
  audit(s, `GST invoice issued ₹${t.total.toLocaleString('en-IN')}`, inv.no);
  return inv;
}

export function recordReceipt(s: TenantState, invoiceId: string, amount: number, mode: Payment['mode'], date: string) {
  require(s, 'sales.receipt');
  const inv = s.invoices.find((i) => i.id === invoiceId)!;
  const due = round2(inv.total - inv.paid);
  if (!(amount > 0) || amount > due + 0.001) throw new ErpError(`Amount must be between 0 and ${due}.`);
  postJournal(s, date, inv.no, `Receipt via ${mode}`, [
    { account: mode === 'Cash' ? 'Cash' : 'Bank', dr: amount, cr: 0 },
    { account: 'Accounts Receivable', dr: 0, cr: amount },
  ]);
  inv.paid = round2(inv.paid + amount);
  const p: Payment = { id: uid('rc'), no: nextNo(s, 'receipt'), date, kind: 'receipt', partyId: inv.customerId, againstId: inv.id, amount, mode };
  s.payments.unshift(p);
  audit(s, `Receipt ₹${amount.toLocaleString('en-IN')} against ${inv.no}`, p.no);
}

// ---------------------------------------------------------------- purchase

export function createPurchaseOrder(
  s: TenantState,
  d: { date: string; vendorId: string; warehouseId: string; lines: Line[]; notes: string; custom: CustomValues },
  asRequisition: boolean,
): PurchaseOrder {
  require(s, 'purchase.create');
  if (!party(s, d.vendorId)) throw new ErpError('Select a vendor.');
  validateLines(s, d.lines);
  validateCustom(s, 'purchaseOrder', d.custom);
  const po: PurchaseOrder = { id: uid('po'), no: nextNo(s, 'purchaseOrder'), status: 'Requisition', ...d };
  s.purchaseOrders.unshift(po);
  audit(s, asRequisition ? 'Raised requisition' : 'Created purchase order', po.no);
  if (!asRequisition) submitPurchaseOrder(s, po.id);
  return po;
}

export function submitPurchaseOrder(s: TenantState, id: string) {
  const po = s.purchaseOrders.find((o) => o.id === id)!;
  if (po.status !== 'Requisition') throw new ErpError('Only requisitions can be submitted.');
  const total = docTotals(s, po.vendorId, po.lines).total;
  po.status = requestApproval(s, 'purchase', po.id, po.no, total) ? 'Pending approval' : 'Approved';
  if (po.status === 'Approved') audit(s, 'Purchase order approved (within limit)', po.no);
}

export function receivePurchaseOrder(s: TenantState, id: string, date: string, batch: string) {
  require(s, 'purchase.receive');
  const po = s.purchaseOrders.find((o) => o.id === id)!;
  if (po.status !== 'Approved') throw new ErpError('Only approved orders can be received.');
  checkPeriod(s, date);
  let value = 0;
  for (const l of po.lines) {
    value += l.qty * l.rate;
    s.stock.push({ id: uid('sm'), date, itemId: l.itemId, warehouseId: po.warehouseId, qty: l.qty, rate: l.rate, kind: 'GRN', ref: po.no, batch });
  }
  postJournal(s, date, po.no, `Goods received, batch ${batch}`, [
    { account: 'Inventory', dr: value, cr: 0 },
    { account: 'Goods Received Not Billed', dr: 0, cr: value },
  ]);
  po.status = 'Received';
  po.batch = batch;
  audit(s, `Goods receipt, batch ${batch}`, po.no);
}

/** Bill matching: compares the vendor's bill to the PO/GRN value; a difference posts to price variance. */
export function billPurchaseOrder(s: TenantState, id: string, vendorBillNo: string, billTaxable: number, date: string): Bill {
  require(s, 'purchase.bill');
  const po = s.purchaseOrders.find((o) => o.id === id)!;
  if (po.status !== 'Received') throw new ErpError('Receive goods before booking the bill.');
  if (!vendorBillNo.trim()) throw new ErpError('Vendor bill number is required.');
  const vendor = party(s, po.vendorId)!;
  const grn = docTotals(s, po.vendorId, po.lines);
  const ratio = grn.taxable ? billTaxable / grn.taxable : 1;
  const scaled = po.lines.map((l) => ({ ...l, rate: round2(l.rate * ratio) }));
  const t = docTotals(s, po.vendorId, scaled);
  const variance = round2(t.taxable - grn.taxable);
  const matched = Math.abs(variance) < 1;
  const bill: Bill = {
    id: uid('bill'), no: nextNo(s, 'bill'), vendorBillNo, date, dueDate: addDays(date, vendor.creditDays), poId: po.id,
    vendorId: po.vendorId, paid: 0, matched, variance, ...t,
  };
  postJournal(s, date, bill.no, `Bill ${vendorBillNo} from ${vendor.name}`, [
    { account: 'Goods Received Not Billed', dr: grn.taxable, cr: 0 },
    { account: 'Purchase Price Variance', dr: Math.max(variance, 0), cr: Math.max(-variance, 0) },
    { account: 'Input CGST', dr: t.cgst, cr: 0 },
    { account: 'Input SGST', dr: t.sgst, cr: 0 },
    { account: 'Input IGST', dr: t.igst, cr: 0 },
    { account: 'Accounts Payable', dr: 0, cr: t.total },
  ]);
  s.bills.unshift(bill);
  po.status = 'Billed';
  po.billId = bill.id;
  audit(s, matched ? 'Bill booked, 3-way match OK' : `Bill booked with variance ₹${variance}`, bill.no);
  return bill;
}

export function payBill(s: TenantState, billId: string, amount: number, mode: Payment['mode'], date: string) {
  require(s, 'purchase.pay');
  const b = s.bills.find((x) => x.id === billId)!;
  const due = round2(b.total - b.paid);
  if (!(amount > 0) || amount > due + 0.001) throw new ErpError(`Amount must be between 0 and ${due}.`);
  postJournal(s, date, b.no, `Payment via ${mode}`, [
    { account: 'Accounts Payable', dr: amount, cr: 0 },
    { account: mode === 'Cash' ? 'Cash' : 'Bank', dr: 0, cr: amount },
  ]);
  b.paid = round2(b.paid + amount);
  const p: Payment = { id: uid('py'), no: nextNo(s, 'payment'), date, kind: 'payment', partyId: b.vendorId, againstId: b.id, amount, mode };
  s.payments.unshift(p);
  audit(s, `Payment ₹${amount.toLocaleString('en-IN')} against ${b.no}`, p.no);
}

// ---------------------------------------------------------------- inventory

export function transferStock(s: TenantState, itemId: string, from: string, to: string, q: number, date: string) {
  require(s, 'stock.adjust');
  if (from === to) throw new ErpError('Choose two different warehouses.');
  if (!(q > 0)) throw new ErpError('Quantity must be greater than zero.');
  checkPeriod(s, date);
  if (onHand(s, itemId, from) < q) throw new ErpError(`Only ${onHand(s, itemId, from)} available in source warehouse.`);
  const rate = avgCost(s, itemId);
  const ref = `TR-${Date.now().toString(36).toUpperCase()}`;
  s.stock.push({ id: uid('sm'), date, itemId, warehouseId: from, qty: -q, rate, kind: 'Transfer out', ref });
  s.stock.push({ id: uid('sm'), date, itemId, warehouseId: to, qty: q, rate, kind: 'Transfer in', ref });
  audit(s, `Transferred ${q} ${item(s, itemId)?.uom}`, ref);
}

export function adjustStock(s: TenantState, itemId: string, warehouseId: string, delta: number, reason: string, date: string) {
  require(s, 'stock.adjust');
  if (!delta) throw new ErpError('Enter a non-zero quantity.');
  if (!reason.trim()) throw new ErpError('A reason is required for adjustments.');
  if (onHand(s, itemId, warehouseId) + delta < 0) throw new ErpError('Adjustment would make stock negative.');
  const rate = avgCost(s, itemId);
  const ref = `ADJ-${Date.now().toString(36).toUpperCase()}`;
  const value = round2(Math.abs(delta) * rate);
  postJournal(s, date, ref, `Stock adjustment: ${reason}`, delta > 0
    ? [{ account: 'Inventory', dr: value, cr: 0 }, { account: 'Stock Adjustment', dr: 0, cr: value }]
    : [{ account: 'Stock Adjustment', dr: value, cr: 0 }, { account: 'Inventory', dr: 0, cr: value }]);
  s.stock.push({ id: uid('sm'), date, itemId, warehouseId, qty: delta, rate, kind: 'Adjustment', ref });
  audit(s, `Stock adjusted by ${delta}: ${reason}`, ref);
}

export function manualJournal(s: TenantState, date: string, narration: string, lines: JournalLine[]) {
  require(s, 'accounts.journal');
  const j = postJournal(s, date, `JV-${String(s.journals.length + 1).padStart(4, '0')}`, narration, lines);
  audit(s, 'Manual journal', j.ref);
}

export function setLockDate(s: TenantState, date: string) {
  require(s, 'accounts.lock');
  s.company.lockDate = date;
  audit(s, date ? `Period locked up to ${date}` : 'Period lock removed', 'Books');
}

export function updateConfig(s: TenantState, what: string, fn: (s: TenantState) => void) {
  require(s, 'config.edit');
  fn(s);
  audit(s, what, 'Configuration');
}

export function importRows(s: TenantState, label: string, apply: (s: TenantState) => number) {
  require(s, 'data.import');
  const n = apply(s);
  audit(s, `Imported ${n} ${label}`, 'Import wizard');
  return n;
}

// ---------------------------------------------------------------- reports

export function balances(s: TenantState, upto?: string, from?: string) {
  const b: Record<string, number> = {};
  for (const a of ACCOUNTS) b[a.name] = 0;
  for (const j of s.journals) {
    if (upto && j.date > upto) continue;
    if (from && j.date < from) continue;
    for (const l of j.lines) b[l.account] = round2((b[l.account] ?? 0) + l.dr - l.cr);
  }
  return b; // debit-positive
}

export function profitAndLoss(s: TenantState, from: string, to: string) {
  const b = balances(s, to, from);
  const income = -b['Sales'];
  const expenseAccounts = ACCOUNTS.filter((a) => a.type === 'Expense').map((a) => ({ name: a.name, amount: b[a.name] }));
  const expenses = round2(expenseAccounts.reduce((a, e) => a + e.amount, 0));
  return { income: round2(income), expenseAccounts, expenses, profit: round2(income - expenses) };
}

export const outstanding = (docs: { total: number; paid: number }[]) => round2(docs.reduce((a, d) => a + d.total - d.paid, 0));

export function aging(docs: { total: number; paid: number; dueDate: string }[], asOf: string) {
  const buckets = [
    { label: 'Not due', amount: 0 }, { label: '1–30 days', amount: 0 }, { label: '31–60 days', amount: 0 },
    { label: '61–90 days', amount: 0 }, { label: '90+ days', amount: 0 },
  ];
  for (const d of docs) {
    const due = round2(d.total - d.paid);
    if (due <= 0) continue;
    const late = Math.round((new Date(asOf).getTime() - new Date(d.dueDate).getTime()) / 86400000);
    const i = late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4;
    buckets[i].amount = round2(buckets[i].amount + due);
  }
  return buckets;
}

export function gstSummary(s: TenantState, month: string) {
  const inv = s.invoices.filter((i) => i.date.startsWith(month));
  const bills = s.bills.filter((b) => b.date.startsWith(month));
  const sum = (xs: TaxTotals[], k: keyof TaxTotals) => round2(xs.reduce((a, x) => a + x[k], 0));
  const out = { taxable: sum(inv, 'taxable'), cgst: sum(inv, 'cgst'), sgst: sum(inv, 'sgst'), igst: sum(inv, 'igst') };
  const inp = { taxable: sum(bills, 'taxable'), cgst: sum(bills, 'cgst'), sgst: sum(bills, 'sgst'), igst: sum(bills, 'igst') };
  const b2b = inv.filter((i) => party(s, i.customerId)?.gstin);
  const b2c = inv.filter((i) => !party(s, i.customerId)?.gstin);
  const hsn: Record<string, { hsn: string; qty: number; taxable: number; tax: number }> = {};
  for (const i of inv) {
    for (const l of i.lines) {
      const it = item(s, l.itemId);
      const k = it?.hsn ?? '—';
      hsn[k] ??= { hsn: k, qty: 0, taxable: 0, tax: 0 };
      const t = round2(l.qty * l.rate);
      hsn[k].qty += l.qty;
      hsn[k].taxable = round2(hsn[k].taxable + t);
      hsn[k].tax = round2(hsn[k].tax + (t * l.gstRate) / 100);
    }
  }
  const outTax = round2(out.cgst + out.sgst + out.igst);
  const inTax = round2(inp.cgst + inp.sgst + inp.igst);
  return { inv, bills, out, inp, b2b, b2c, hsn: Object.values(hsn), outTax, inTax, payable: round2(outTax - inTax) };
}
