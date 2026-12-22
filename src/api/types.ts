/**
 * Shapes returned by easyERP-backend (`/api/v1`). Decimals (quantities, prices)
 * come back as strings so no precision is lost; convert with Number() only for display.
 */

/** SUPER_ADMIN is the platform owner: manages client companies and belongs to none. */
export type Role = 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'EMPLOYEE';
export type CompanyRole = Exclude<Role, 'SUPER_ADMIN'>;
export const COMPANY_ROLES: CompanyRole[] = ['ADMIN', 'MANAGER', 'EMPLOYEE'];

/** Modules a company can be given. Users, profile and company settings are always available. */
export type ModuleName = 'inventory';
export const MODULES: { key: ModuleName; label: string; help: string }[] = [
  { key: 'inventory', label: 'Inventory', help: 'Products, warehouses, stock and movements' },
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
