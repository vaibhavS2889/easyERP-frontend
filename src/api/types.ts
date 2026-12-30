/**
 * Shapes returned by easyERP-backend (`/api/v1`). Decimals (quantities, prices)
 * come back as strings so no precision is lost; convert with Number() only for display.
 */

/** SUPER_ADMIN is the platform owner: manages client companies and belongs to none. */
export type Role = 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'EMPLOYEE';
export type CompanyRole = Exclude<Role, 'SUPER_ADMIN'>;
export const COMPANY_ROLES: CompanyRole[] = ['ADMIN', 'MANAGER', 'EMPLOYEE'];

/** Modules a company can be given. Users, profile and company settings are always available. */
export type ModuleName = 'inventory' | 'purchase' | 'sales' | 'production';
/**
 * `requires`: switching this on needs that module too. `demoOnly`: only the in-browser demo serves it
 * so far, so the platform owner is offered it only there.
 */
export const MODULES: { key: ModuleName; label: string; help: string; requires?: ModuleName; demoOnly?: boolean }[] = [
  { key: 'inventory', label: 'Inventory', help: 'Products, warehouses, stock and movements' },
  { key: 'purchase', label: 'Purchase', help: 'Vendors, purchase orders, approvals, goods receipt, bills and payments', requires: 'inventory' },
  { key: 'sales', label: 'Sales', help: 'Customers, quotes, orders, delivery, GST invoices and payments', requires: 'inventory' },
  { key: 'production', label: 'Production', help: 'Bills of materials, routings, work orders, material issue, operations, job work, output, rejects and scrap', requires: 'inventory' },
];

export type DateFormat = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
export const DATE_FORMATS: DateFormat[] = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'];

/** Per-company preferences; the API always returns every key, with defaults filled in. */
export interface CompanySettings {
  currency: string;
  timezone: string;
  dateFormat: DateFormat;
}
export const DEFAULT_SETTINGS: CompanySettings = { currency: 'INR', timezone: 'Asia/Kolkata', dateFormat: 'DD/MM/YYYY' };

export interface CompanyRef {
  id: string;
  code: string;
  name: string;
}

export interface Company extends CompanyRef {
  isActive: boolean;
  enabledModules: ModuleName[];
  settings: CompanySettings;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Null only for the platform owner. */
  companyId: string | null;
  company: CompanyRef | null;
}

/** `/auth/me`: the user with their full company (settings and modules), or null for the platform owner. */
export type Me = Omit<User, 'company'> & { company: Company | null };

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: string;
}

export interface LoginResult extends Tokens {
  user: User;
  company: Company | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: string;
  costPrice: string | null;
  salePrice: string | null;
  reorderLevel: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WarehouseRef {
  id: string;
  code: string;
  name: string;
}

export interface ProductRef {
  id: string;
  sku: string;
  name: string;
  unit: string;
}

export interface ProductDetail extends Product {
  totalQuantity: string;
  stock: { warehouse: WarehouseRef; quantity: string; updatedAt: string }[];
}

export interface Warehouse extends WarehouseRef {
  address: string | null;
  isActive: boolean;
  /** The plant or unit it belongs to. Absent when the server doesn't know about units. */
  unitId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StockRow {
  product: ProductRef;
  warehouse: WarehouseRef;
  quantity: string;
  updatedAt: string;
}

export interface LowStockRow extends ProductRef {
  reorderLevel: string;
  totalQuantity: string;
}

export type MovementType = 'RECEIPT' | 'ISSUE' | 'TRANSFER' | 'ADJUSTMENT';
export const MOVEMENT_TYPES: MovementType[] = ['RECEIPT', 'ISSUE', 'TRANSFER', 'ADJUSTMENT'];

export interface Movement {
  id: string;
  type: MovementType;
  productId: string;
  fromWarehouseId: string | null;
  toWarehouseId: string | null;
  quantity: string;
  reference: string | null;
  note: string | null;
  createdById: string;
  createdAt: string;
  product: ProductRef;
  fromWarehouse: WarehouseRef | null;
  toWarehouse: WarehouseRef | null;
  createdBy: { id: string; firstName: string; lastName: string };
}

type Common = { productId: string; reference?: string; note?: string };
export type NewMovement =
  | ({ type: 'RECEIPT' | 'ISSUE'; warehouseId: string; quantity: string } & Common)
  | ({ type: 'TRANSFER'; fromWarehouseId: string; toWarehouseId: string; quantity: string } & Common)
  | ({ type: 'ADJUSTMENT'; warehouseId: string; countedQuantity: string; note: string } & Common);

export interface ProductInput {
  sku: string;
  name: string;
  description?: string | null;
  category?: string | null;
  unit: string;
  costPrice?: string | null;
  salePrice?: string | null;
  reorderLevel: string;
  isActive?: boolean;
}

export interface WarehouseInput {
  code: string;
  name: string;
  address?: string | null;
  unitId?: string;
  isActive?: boolean;
}

export interface NewUserInput {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role: Role;
  /** Platform owner only: the company to add a company user to. */
  companyId?: string;
}

export interface UserUpdate {
  email?: string;
  firstName?: string;
  lastName?: string;
  role?: CompanyRole;
  isActive?: boolean;
}

export interface CompanyInput {
  code: string;
  name: string;
  isActive?: boolean;
  enabledModules?: ModuleName[];
  settings?: Partial<CompanySettings>;
}

export interface NewCompanyInput extends CompanyInput {
  /** The company's first admin, created together with it. */
  admin: { email: string; password: string; firstName: string; lastName: string };
}

/** Error body: `{ error: { code, message, details? } }`. */
export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

// ─── Purchase and sales (served by the in-browser demo only, until the backend adds them) ───

export type TradeKind = 'PURCHASE' | 'SALE';
export type PartyKind = 'VENDOR' | 'CUSTOMER';

/** A vendor (purchase) or customer (sales). `state` decides CGST+SGST or IGST. */
export interface Party {
  id: string;
  kind: PartyKind;
  name: string;
  gstin: string | null;
  state: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface PartyInput {
  name: string;
  gstin?: string | null;
  state: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  isActive?: boolean;
}
export type PartyRef = Pick<Party, 'id' | 'name' | 'state' | 'gstin'>;

/**
 * Purchase: DRAFT → (submit) APPROVED, or PENDING_APPROVAL over the approval limit → APPROVED | REJECTED
 *   → PARTIALLY_RECEIVED → RECEIVED. Sales: QUOTE → (confirm) CONFIRMED → PARTIALLY_DELIVERED → DELIVERED.
 * Billing or invoicing closes the goods side (CLOSED). Either can be CANCELLED before any goods move.
 */
export type OrderStatus =
  | 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'PARTIALLY_RECEIVED' | 'RECEIVED'
  | 'QUOTE' | 'CONFIRMED' | 'PARTIALLY_DELIVERED' | 'DELIVERED'
  | 'CLOSED' | 'CANCELLED';
export const GST_RATES = ['0', '5', '12', '18', '28'] as const;

export interface OrderLine {
  id: string;
  product: ProductRef;
  quantity: string;
  unitPrice: string;
  taxRate: string;
  /** Received (purchase) or delivered (sales) so far. */
  done: string;
  amount: string;
  tax: string;
  /** Where the goods actually came in to (purchase) or went out from (sales), from the order's stock movements. */
  sources: { warehouse: WarehouseRef; quantity: string }[];
}

/** The vendor's bill (purchase) or our tax invoice (sales). It covers the goods received or delivered. */
export interface OrderDocument {
  number: string;
  date: string;
  subtotal: string;
  tax: string;
  total: string;
}

export interface Payment { id: string; amount: string; date: string; reference: string | null; createdAt: string }

export interface OrderEvent { at: string; by: string; action: string; note: string | null }

export interface Order {
  id: string;
  kind: TradeKind;
  number: string;
  status: OrderStatus;
  party: PartyRef;
  warehouse: WarehouseRef;
  orderDate: string;
  notes: string | null;
  lines: OrderLine[];
  subtotal: string;
  tax: string;
  total: string;
  /** INTRA: CGST + SGST (same state as the company); INTER: IGST. */
  taxSplit: 'INTRA' | 'INTER';
  needsApproval: boolean;
  /** A change to an approved purchase order is waiting for a manager's or admin's approval. */
  changePending: boolean;
  document: OrderDocument | null;
  payments: Payment[];
  paid: string;
  /** Null until billed or invoiced. */
  paymentStatus: 'UNPAID' | 'PARTLY_PAID' | 'PAID' | null;
  history: OrderEvent[];
  createdBy: { id: string; firstName: string; lastName: string };
  createdAt: string;
  updatedAt: string;
}

export interface OrderLineInput { productId: string; quantity: string; unitPrice: string; taxRate: string }
export interface OrderInput { partyId: string; warehouseId: string; orderDate: string; notes?: string | null; lines: OrderLineInput[] }

export interface TradeSettings {
  /** Purchase orders above this total (with tax) need a manager's or admin's approval. */
  approvalLimit: string;
  /** The company's GST state: same-state parties pay CGST + SGST, others IGST. */
  gstState: string;
}

/** How this company's Tally names its ledgers, for the Tally export. `updatedAt` is null until someone saves them. */
export interface TallyLedgerSettings {
  /** The company's name in Tally; empty imports into whichever company is open. */
  company: string;
  sales: string;
  purchase: string;
  outCgst: string;
  outSgst: string;
  outIgst: string;
  inCgst: string;
  inSgst: string;
  inIgst: string;
  bank: string;
  roundOff: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh',
  'Uttarakhand', 'West Bengal', 'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Lakshadweep',
] as const;

// ─── Production (served by the in-browser demo only, until the backend adds it) ───

/** One step of the routing: OP10, OP20, … An outside step is job work done by another firm. */
export interface BomOperation {
  id: string;
  code: string;
  name: string;
  workstation: string | null;
  /** Minutes per piece, for planning. */
  minutes: string | null;
  outside: boolean;
  /** The job worker, for an outside step. */
  jobWorker: string | null;
}

/** The recipe for one part: what goes in per piece, the steps, and which stores it uses. */
export interface Bom {
  id: string;
  code: string;
  product: ProductRef;
  /** Raw material per one piece of the part. */
  materials: { product: ProductRef; quantity: string }[];
  /** Expected scrap per piece (e.g. kg of steel offcut), optional. */
  scrap: { product: ProductRef; quantity: string } | null;
  operations: BomOperation[];
  rmWarehouse: WarehouseRef;
  fgWarehouse: WarehouseRef;
  rejectWarehouse: WarehouseRef;
  /** Weight of one finished piece, in the scrap item's unit; turns on the material balance. Absent when the server doesn't support it. */
  netWeight?: string | null;
  /** Allowed gap in the material balance, in %; null uses the company's. */
  tolerance?: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface BomInput {
  productId: string;
  materials: { productId: string; quantity: string }[];
  scrapProductId?: string | null;
  scrapQuantity?: string | null;
  netWeight?: string | null;
  tolerance?: string | null;
  operations: { name: string; workstation?: string | null; minutes?: string | null; outside?: boolean; jobWorker?: string | null }[];
  rmWarehouseId: string;
  fgWarehouseId: string;
  rejectWarehouseId: string;
  notes?: string | null;
  isActive?: boolean;
}

/**
 * DRAFT → (release) RELEASED → (issue material) IN_PROGRESS → COMPLETED when every piece is
 * accounted for as good or rejected → CLOSED. CANCELLED before any material is issued.
 */
export type WorkOrderStatus = 'DRAFT' | 'RELEASED' | 'IN_PROGRESS' | 'COMPLETED' | 'CLOSED' | 'CANCELLED';
export const WORK_ORDER_STATUSES: WorkOrderStatus[] = ['DRAFT', 'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED'];

/**
 * Where a step stands. AWAITING_MATERIAL: nothing issued for it yet. BLOCKED: the step before
 * hasn't passed any pieces on yet. AT_VENDOR: pieces are out with the job worker.
 */
export type StepStatus = 'AWAITING_MATERIAL' | 'BLOCKED' | 'READY' | 'AT_VENDOR' | 'DONE';

export interface WorkOrderOperation extends BomOperation {
  /** Pieces that reached this step. */
  input: string;
  good: string;
  rejected: string;
  /** Outside steps: pieces sent to the job worker so far. */
  sent: string;
  /** Pieces that can be logged now (for an outside step: received back from the job worker). */
  canLog: string;
  /** Outside steps: pieces that can be sent out now. */
  canSend: string;
  status: StepStatus;
}

export interface WorkOrderMaterial {
  product: ProductRef;
  perPiece: string;
  required: string;
  issued: string;
  /** In the raw-material store right now. */
  available: string;
  /** Still needed for the pieces not issued yet, beyond what's in the store. */
  short: string;
}

/** A production entry: good parts into the finished-goods store, rejects and scrap into the reject store. */
export interface OutputEntry {
  id: string;
  number: string;
  good: string;
  rejected: string;
  scrap: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  note: string | null;
  by: string;
  at: string;
  decidedBy: string | null;
  decisionNote: string | null;
}

export interface WorkOrder {
  id: string;
  number: string;
  status: WorkOrderStatus;
  product: ProductRef;
  bom: { id: string; code: string };
  quantity: string;
  dueDate: string | null;
  salesOrder: { id: string; number: string; customer: string } | null;
  notes: string | null;
  /** The work order this one makes parts for. Absent when the server doesn't link work orders. */
  parentWorkOrder?: { id: string; number: string; product: { sku: string } } | null;
  /** Work orders made for this one's in-house parts (direct children). */
  children?: { id: string; number: string; status: WorkOrderStatus; product: { sku: string }; quantity: string }[];
  rmWarehouse: WarehouseRef;
  fgWarehouse: WarehouseRef;
  rejectWarehouse: WarehouseRef;
  /** Pieces material has been issued for (after returns). */
  issued: string;
  /** Pieces that can still be issued. */
  toIssue: string;
  /** Pieces whose unused material can go back to the store. */
  returnable: string;
  materials: WorkOrderMaterial[];
  scrapProduct: ProductRef | null;
  netWeight?: string | null;
  /** Absent when the server doesn't support the material balance. */
  balance?: MaterialBalance;
  operations: WorkOrderOperation[];
  /** Good pieces in the finished-goods store. */
  produced: string;
  /** Rejected pieces posted to the reject store. */
  rejected: string;
  /** Good pieces ready for a production entry. */
  outputLeft: string;
  /** Rejected pieces (from the steps) not posted yet. */
  rejectsLeft: string;
  pending: { good: string; rejected: string };
  outputs: OutputEntry[];
  history: OrderEvent[];
  createdBy: { id: string; firstName: string; lastName: string };
  createdAt: string;
  updatedAt: string;
}
export interface WorkOrderInput { productId: string; quantity: string; dueDate?: string | null; salesOrderId?: string | null; notes?: string | null; parentWorkOrderId?: string | null }

export interface ProductionSettings {
  /** Production entries wait for a manager or admin before stock moves. */
  approveOutput: boolean;
  /** Allowed gap in the material balance, in %, for BOMs without their own. Absent when the server doesn't support it. */
  scrapTolerance?: string;
}

/**
 * Material balance of a work order, all in the scrap item's unit (e.g. kg). For the pieces in
 * production entries so far: used = material for those pieces; parts = pieces × finished weight;
 * unaccounted = used − parts − scrap.
 * NOT_CHECKED: no scrap item or finished weight, or the material is in another unit (see reason).
 * NOTHING_YET: no production entry yet. OVER_ISSUED: parts and scrap weigh more than all the material
 * issued (the server refuses such an entry). OVER_TOLERANCE: unaccounted is above the tolerance;
 * closing then needs a note.
 */
export type BalanceState = 'NOT_CHECKED' | 'NOTHING_YET' | 'OK' | 'OVER_TOLERANCE' | 'OVER_ISSUED';
export interface MaterialBalance {
  state: BalanceState;
  reason: string | null;
  unit: string;
  /** Material issued to the work order, after returns. */
  issued: string;
  /** Issued for pieces not in a production entry yet. */
  inProcess: string;
  used: string;
  /** Pieces (good + rejected) in production entries, waiting ones included. */
  pieces: string;
  parts: string;
  scrap: string;
  unaccounted: string;
  unaccountedPct: string;
  tolerance: string;
}

export interface ScrapReportRow {
  workOrder: { id: string; number: string; status: WorkOrderStatus };
  product: ProductRef;
  unit: string;
  /** Good + rejected pieces in the month's approved production entries. */
  pieces: string;
  /** Pieces × expected scrap per piece from the BOM. */
  expected: string;
  actual: string;
  difference: string;
  /** For the whole work order, not just the month. */
  balance: MaterialBalance;
}
export interface ScrapReport {
  month: string;
  rows: ScrapReportRow[];
  totals: { expected: string; actual: string; difference: string };
  /** Rows whose material balance is over the tolerance or over what was issued. */
  flagged: number;
}

// ─── Plants and units (served by the in-browser demo only, until the backend adds it) ───

/** A plant or unit: a group of warehouses at one site, with its own GSTIN for billing. Every company has a default one. */
export interface Unit {
  id: string;
  code: string;
  name: string;
  address: string | null;
  gstin: string | null;
  isActive: boolean;
  isDefault: boolean;
  warehouseCount: number;
  createdAt: string;
  updatedAt: string;
}
export type UnitRef = Pick<Unit, 'id' | 'code' | 'name'>;
export interface UnitInput { code: string; name: string; address?: string | null; gstin?: string | null; isActive?: boolean }
/** enabled: the company works with more than one unit, so screens show them and stock moves between units by challan. */
export interface UnitList { enabled: boolean; items: Unit[] }

export interface UnitStockRow {
  product: ProductRef;
  total: string;
  /** On unit transfers not received yet: left one unit, not in the other. */
  inTransit: string;
  units: { unit: UnitRef; quantity: string; warehouses: { warehouse: WarehouseRef; quantity: string }[] }[];
}

/** IN_TRANSIT: sent, stock out of the sending warehouse. RECEIVED_SHORT: less arrived than was sent. */
export type UnitTransferStatus = 'IN_TRANSIT' | 'RECEIVED' | 'RECEIVED_SHORT' | 'CANCELLED';
export interface UnitTransfer {
  id: string;
  number: string;
  status: UnitTransferStatus;
  fromUnit: UnitRef;
  toUnit: UnitRef;
  fromWarehouse: WarehouseRef;
  toWarehouse: WarehouseRef;
  lines: { product: ProductRef; quantity: string; received: string }[];
  vehicle: string | null;
  note: string | null;
  createdBy: string;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}
export interface UnitTransferInput {
  fromWarehouseId: string;
  toWarehouseId: string;
  lines: { productId: string; quantity: string }[];
  vehicle?: string | null;
  note?: string | null;
}
