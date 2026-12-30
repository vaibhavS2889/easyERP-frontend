import type { ApiClient } from './client';
import type {
  Company, CompanyInput, CompanySettings, Me, NewCompanyInput, LowStockRow, Movement, MovementType, NewMovement, NewUserInput, Page, Product, ProductDetail, ProductInput,
  Role, StockRow, User, UserUpdate, Warehouse, WarehouseInput, Order, OrderInput, OrderStatus, Party, PartyInput, TradeKind, TradeSettings, TallyLedgerSettings,
  Bom, BomInput, ProductionSettings, ScrapReport, WorkOrder, WorkOrderInput, WorkOrderStatus,
  Unit, UnitInput, UnitList, UnitStockRow, UnitTransfer, UnitTransferInput, UnitTransferStatus,
} from './types';

type Paging = { page?: number; pageSize?: number };
const bool = (v: boolean | undefined) => (v === undefined ? undefined : String(v));

/** Typed wrappers for every easyERP-backend route the app uses. */
export const endpoints = (c: ApiClient) => ({
  me: () => c.get<Me>('/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) => c.post<void>('/auth/change-password', { currentPassword, newPassword }),

  // Platform owner: client companies
  companies: (q: Paging & { search?: string; isActive?: boolean } = {}) =>
    c.get<Page<Company>>('/companies', { ...q, isActive: bool(q.isActive) }),
  company: (id: string) => c.get<Company>(`/companies/${id}`),
  createCompany: (b: NewCompanyInput) => c.post<Company & { admin: User }>('/companies', b),
  updateCompany: (id: string, b: Partial<CompanyInput>) => c.patch<Company>(`/companies/${id}`, b),

  // The signed-in user's own company
  ownCompany: () => c.get<Company>('/company'),
  updateOwnCompany: (b: { name?: string; settings?: Partial<CompanySettings> }) => c.patch<Company>('/company', b),

  users: (q: Paging & { search?: string; role?: Role; isActive?: boolean; companyId?: string } = {}) =>
    c.get<Page<User>>('/users', { ...q, isActive: bool(q.isActive) }),
  createUser: (b: NewUserInput) => c.post<User>('/users', b),
  updateUser: (id: string, b: UserUpdate) => c.patch<User>(`/users/${id}`, b),
  updateMe: (b: { firstName?: string; lastName?: string }) => c.patch<User>('/users/me', b),
  resetPassword: (id: string, password: string) => c.post<void>(`/users/${id}/reset-password`, { password }),
  deactivateUser: (id: string) => c.del<User>(`/users/${id}`),

  products: (q: Paging & { search?: string; category?: string; isActive?: boolean } = {}) =>
    c.get<Page<Product>>('/inventory/products', { ...q, isActive: bool(q.isActive) }),
  product: (id: string) => c.get<ProductDetail>(`/inventory/products/${id}`),
  createProduct: (b: ProductInput) => c.post<Product>('/inventory/products', b),
  updateProduct: (id: string, b: Partial<ProductInput>) => c.patch<Product>(`/inventory/products/${id}`, b),
  deactivateProduct: (id: string) => c.del<Product>(`/inventory/products/${id}`),

  warehouses: (q: Paging & { search?: string; isActive?: boolean } = {}) =>
    c.get<Page<Warehouse>>('/inventory/warehouses', { ...q, isActive: bool(q.isActive) }),
  createWarehouse: (b: WarehouseInput) => c.post<Warehouse>('/inventory/warehouses', b),
  updateWarehouse: (id: string, b: Partial<WarehouseInput>) => c.patch<Warehouse>(`/inventory/warehouses/${id}`, b),
  deactivateWarehouse: (id: string) => c.del<Warehouse>(`/inventory/warehouses/${id}`),

  stock: (q: Paging & { productId?: string; warehouseId?: string; search?: string; includeZero?: boolean } = {}) =>
    c.get<Page<StockRow>>('/inventory/stock', { ...q, includeZero: bool(q.includeZero) }),
  // Plants and units (in-browser demo only for now)
  units: () => c.get<UnitList>('/inventory/units'),
  setUnitsEnabled: (enabled: boolean) => c.patch<UnitList>('/inventory/units/settings', { enabled }),
  createUnit: (b: UnitInput) => c.post<Unit>('/inventory/units', b),
  updateUnit: (id: string, b: Partial<UnitInput>) => c.patch<Unit>(`/inventory/units/${id}`, b),
  stockByUnit: (q: Paging & { search?: string } = {}) => c.get<Page<UnitStockRow>>('/inventory/stock/by-unit', q),
  unitTransfers: (q: Paging & { status?: UnitTransferStatus; unitId?: string } = {}) => c.get<Page<UnitTransfer>>('/inventory/unit-transfers', q),
  unitTransfer: (id: string) => c.get<UnitTransfer>(`/inventory/unit-transfers/${id}`),
  createUnitTransfer: (b: UnitTransferInput) => c.post<UnitTransfer>('/inventory/unit-transfers', b),
  receiveUnitTransfer: (id: string, b: { lines: { productId: string; received: string }[]; note?: string | null }) => c.post<UnitTransfer>(`/inventory/unit-transfers/${id}/receive`, b),
  cancelUnitTransfer: (id: string, note: string) => c.post<UnitTransfer>(`/inventory/unit-transfers/${id}/cancel`, { note }),
  lowStock: () => c.get<{ items: LowStockRow[] }>('/inventory/stock/low'),

  movements: (q: Paging & { productId?: string; warehouseId?: string; type?: MovementType; from?: string; to?: string } = {}) =>
    c.get<Page<Movement>>('/inventory/movements', q),
  movement: (id: string) => c.get<Movement>(`/inventory/movements/${id}`),
  createMovement: (b: NewMovement) => c.post<Movement>('/inventory/movements', b),

  // Purchase and sales (in-browser demo only for now)
  tradeSettings: () => c.get<TradeSettings>('/trade/settings'),
  updateTradeSettings: (b: Partial<TradeSettings>) => c.patch<TradeSettings>('/trade/settings', b),
  tallyLedgers: () => c.get<TallyLedgerSettings>('/trade/tally-ledgers'),
  updateTallyLedgers: (b: Partial<Omit<TallyLedgerSettings, 'updatedAt' | 'updatedBy'>>) => c.patch<TallyLedgerSettings>('/trade/tally-ledgers', b),
  parties: (k: TradeKind, q: Paging & { search?: string; isActive?: boolean } = {}) =>
    c.get<Page<Party>>(partyPath(k), { ...q, isActive: bool(q.isActive) }),
  createParty: (k: TradeKind, b: PartyInput) => c.post<Party>(partyPath(k), b),
  updateParty: (k: TradeKind, id: string, b: Partial<PartyInput>) => c.patch<Party>(`${partyPath(k)}/${id}`, b),
  orders: (k: TradeKind, q: Paging & { status?: OrderStatus; partyId?: string; productId?: string; search?: string } = {}) =>
    c.get<Page<Order>>(orderPath(k), q).then((p) => ({ ...p, items: p.items.map(fillOrder) })),
  order: (k: TradeKind, id: string) => c.get<Order>(`${orderPath(k)}/${id}`).then(fillOrder),
  createOrder: (k: TradeKind, b: OrderInput) => c.post<Order>(orderPath(k), b).then(fillOrder),
  updateOrder: (k: TradeKind, id: string, b: Partial<OrderInput>) => c.patch<Order>(`${orderPath(k)}/${id}`, b).then(fillOrder),
  /** submit, approve, reject, confirm, receive, deliver, bill, invoice, payments, cancel or change. */
  orderAction: (k: TradeKind, id: string, action: string, b: object = {}) => c.post<Order>(`${orderPath(k)}/${id}/${action}`, b).then(fillOrder),

  // Production (in-browser demo only for now)
  productionSettings: () => c.get<ProductionSettings>('/production/settings'),
  updateProductionSettings: (b: Partial<ProductionSettings>) => c.patch<ProductionSettings>('/production/settings', b),
  boms: (q: Paging & { search?: string; productId?: string; isActive?: boolean } = {}) =>
    c.get<Page<Bom>>('/production/boms', { ...q, isActive: bool(q.isActive) }),
  createBom: (b: BomInput) => c.post<Bom>('/production/boms', b),
  updateBom: (id: string, b: Partial<BomInput>) => c.patch<Bom>(`/production/boms/${id}`, b),
  workOrders: (q: Paging & { status?: WorkOrderStatus; search?: string; salesOrderId?: string; productId?: string; parentWorkOrderId?: string } = {}) =>
    c.get<Page<WorkOrder>>('/production/work-orders', q),
  workOrder: (id: string) => c.get<WorkOrder>(`/production/work-orders/${id}`),
  createWorkOrder: (b: WorkOrderInput) => c.post<WorkOrder>('/production/work-orders', b),
  workOrdersFromSales: (salesOrderId: string) =>
    c.post<{ created: WorkOrder[]; skipped: { sku: string; reason: string }[] }>('/production/work-orders/from-sales', { salesOrderId }),
  /** release, issue, send, log, output, return, close or cancel. */
  scrapReport: (month: string) => c.get<ScrapReport>('/production/scrap-report', { month }),
  workOrderAction: (id: string, action: string, b: object = {}) => c.post<WorkOrder>(`/production/work-orders/${id}/${action}`, b),
  decideOutput: (id: string, entryId: string, decision: 'approve' | 'reject', note?: string) =>
    c.post<WorkOrder>(`/production/work-orders/${id}/outputs/${entryId}/${decision}`, { note: note || null }),
});

/**
 * Fields the backend may not send yet get safe defaults, so a page never breaks on an older server:
 * where goods moved (sources), a pending change, payments and history.
 */
function fillOrder(o: Order): Order {
  return {
    ...o,
    lines: (o.lines ?? []).map((l) => ({ ...l, done: l.done ?? '0', sources: l.sources ?? [] })),
    changePending: o.changePending ?? false,
    needsApproval: o.needsApproval ?? false,
    document: o.document ?? null,
    payments: o.payments ?? [],
    paid: o.paid ?? '0.00',
    history: o.history ?? [],
  };
}

const partyPath = (k: TradeKind) => (k === 'PURCHASE' ? '/purchase/vendors' : '/sales/customers');
const orderPath = (k: TradeKind) => (k === 'PURCHASE' ? '/purchase/orders' : '/sales/orders');

export type Api = ReturnType<typeof endpoints>;

/** Fetch every page of a list (pageSize 100, the API maximum), up to `maxPages`. */
export async function all<T>(fetchPage: (p: { page: number; pageSize: number }) => Promise<Page<T>>, maxPages = 20): Promise<T[]> {
  const first = await fetchPage({ page: 1, pageSize: 100 });
  const out = [...first.items];
  for (let page = 2; page <= Math.min(first.totalPages, maxPages); page++) out.push(...(await fetchPage({ page, pageSize: 100 })).items);
  return out;
}
