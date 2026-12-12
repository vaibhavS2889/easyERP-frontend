export type Role = 'Owner' | 'Accountant' | 'Sales' | 'Store';

export type ModuleKey =
  | 'dashboard'
  | 'masters'
  | 'sales'
  | 'purchase'
  | 'inventory'
  | 'accounting'
  | 'approvals'
  | 'customise'
  | 'import'
  | 'settings'
  | 'audit';

export type Plan = 'Starter' | 'Business' | 'Pro';

export type CustomValues = Record<string, string>;

export interface Item {
  id: string;
  code: string;
  name: string;
  hsn: string;
  uom: string;
  gstRate: number;
  salePrice: number;
  purchasePrice: number;
  reorderLevel: number;
  custom: CustomValues;
}

export interface Party {
  id: string;
  kind: 'customer' | 'vendor';
  name: string;
  gstin: string;
  state: string;
  phone: string;
  email: string;
  creditDays: number;
  custom: CustomValues;
}

export interface Warehouse {
  id: string;
  name: string;
  city: string;
}

export interface Line {
  itemId: string;
  qty: number;
  rate: number;
  gstRate: number;
}

export type SalesStatus = 'Quotation' | 'Pending approval' | 'Confirmed' | 'Delivered' | 'Invoiced' | 'Rejected';

export interface SalesOrder {
  id: string;
  no: string;
  date: string;
  customerId: string;
  warehouseId: string;
  lines: Line[];
  status: SalesStatus;
  invoiceId?: string;
  notes: string;
  custom: CustomValues;
}

export interface TaxTotals {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
}

export interface Invoice extends TaxTotals {
  id: string;
  no: string;
  date: string;
  dueDate: string;
  orderId: string;
  customerId: string;
  lines: Line[];
  placeOfSupply: string;
  paid: number;
}

export type PurchaseStatus = 'Requisition' | 'Pending approval' | 'Approved' | 'Received' | 'Billed' | 'Rejected';

export interface PurchaseOrder {
  id: string;
  no: string;
  date: string;
  vendorId: string;
  warehouseId: string;
  lines: Line[];
  status: PurchaseStatus;
  batch?: string;
  billId?: string;
  notes: string;
  custom: CustomValues;
}

export interface Bill extends TaxTotals {
  id: string;
  no: string;
  vendorBillNo: string;
  date: string;
  dueDate: string;
  poId: string;
  vendorId: string;
  paid: number;
  /** Three-way match: PO = GRN = bill amount. */
  matched: boolean;
  variance: number;
}

export interface Payment {
  id: string;
  no: string;
  date: string;
  kind: 'receipt' | 'payment';
  partyId: string;
  againstId: string;
  amount: number;
  mode: 'Bank' | 'UPI' | 'Cash' | 'Cheque';
}

export type MoveKind = 'Opening' | 'GRN' | 'Delivery' | 'Transfer in' | 'Transfer out' | 'Adjustment';

export interface StockMove {
  id: string;
  date: string;
  itemId: string;
  warehouseId: string;
  qty: number;
  rate: number;
  kind: MoveKind;
  ref: string;
  batch?: string;
}

export interface JournalLine {
  account: string;
  dr: number;
  cr: number;
}

export interface Journal {
  id: string;
  date: string;
  ref: string;
  narration: string;
  lines: JournalLine[];
}

export type CustomEntity = 'item' | 'customer' | 'vendor' | 'salesOrder' | 'purchaseOrder';

export interface CustomField {
  id: string;
  entity: CustomEntity;
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'select';
  options: string[];
  required: boolean;
}

export interface ApprovalRule {
  id: string;
  doc: 'sales' | 'purchase';
  minAmount: number;
  approverRole: Role;
}

export interface Approval {
  id: string;
  doc: 'sales' | 'purchase';
  docId: string;
  docNo: string;
  amount: number;
  ruleId: string;
  approverRole: Role;
  requestedBy: string;
  requestedAt: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  decidedBy?: string;
  decidedAt?: string;
  comment?: string;
}

export interface AuditEntry {
  id: string;
  ts: string;
  user: string;
  role: Role;
  action: string;
  ref: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface Company {
  name: string;
  gstin: string;
  state: string;
  address: string;
  phone: string;
  email: string;
  plan: Plan;
  /** Postings on or before this date are refused. Empty = no lock. */
  lockDate: string;
  industry: string;
}

export interface PrintTemplate {
  accent: string;
  terms: string;
  footer: string;
  showHsn: boolean;
  bank: string;
}

export type NumberKey = 'salesOrder' | 'invoice' | 'purchaseOrder' | 'bill' | 'receipt' | 'payment';

export interface TenantState {
  schema: number;
  tenantId: string;
  company: Company;
  users: User[];
  currentUserId: string;
  items: Item[];
  parties: Party[];
  warehouses: Warehouse[];
  salesOrders: SalesOrder[];
  invoices: Invoice[];
  purchaseOrders: PurchaseOrder[];
  bills: Bill[];
  payments: Payment[];
  stock: StockMove[];
  journals: Journal[];
  customFields: CustomField[];
  approvalRules: ApprovalRule[];
  approvals: Approval[];
  audit: AuditEntry[];
  print: PrintTemplate;
  numbering: Record<NumberKey, { prefix: string; next: number }>;
}
