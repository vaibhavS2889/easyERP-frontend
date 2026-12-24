/**
 * Shapes returned by easyERP-backend (`/api/v1`). Decimals (quantities, prices)
 * come back as strings so no precision is lost; convert with Number() only for display.
 */

/** SUPER_ADMIN is the platform owner: manages client companies and belongs to none. */
export type Role = 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'EMPLOYEE';
export type CompanyRole = Exclude<Role, 'SUPER_ADMIN'>;
export const COMPANY_ROLES: CompanyRole[] = ['ADMIN', 'MANAGER', 'EMPLOYEE'];

/** Modules a company can be given. Users, profile and company settings are always available. */
export type ModuleName = 'inventory' | 'purchase' | 'sales';
/**
 * `requires`: switching this on needs that module too. `demoOnly`: only the in-browser demo serves it
 * so far, so the platform owner is offered it only there.
 */
export const MODULES: { key: ModuleName; label: string; help: string; requires?: ModuleName; demoOnly?: boolean }[] = [
  { key: 'inventory', label: 'Inventory', help: 'Products, warehouses, stock and movements' },
  { key: 'purchase', label: 'Purchase', help: 'Vendors, purchase orders, approvals, goods receipt, bills and payments', requires: 'inventory', demoOnly: true },
  { key: 'sales', label: 'Sales', help: 'Customers, quotes, orders, delivery, GST invoices and payments', requires: 'inventory', demoOnly: true },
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

export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh',
  'Uttarakhand', 'West Bengal', 'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Lakshadweep',
] as const;
