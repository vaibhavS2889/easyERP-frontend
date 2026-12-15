/**
 * Shapes returned by easyERP-backend (`/api/v1`). Decimals (quantities, prices)
 * come back as strings so no precision is lost; convert with Number() only for display.
 */

export type Role = 'ADMIN' | 'MANAGER' | 'EMPLOYEE';
export const ROLES: Role[] = ['ADMIN', 'MANAGER', 'EMPLOYEE'];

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
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: string;
}

export interface LoginResult extends Tokens {
  user: User;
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
}

export interface UserUpdate {
  email?: string;
  firstName?: string;
  lastName?: string;
  role?: Role;
  isActive?: boolean;
}

/** Error body: `{ error: { code, message, details? } }`. */
export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}
