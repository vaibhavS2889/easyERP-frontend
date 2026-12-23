import { Link } from 'react-router-dom';
import { all } from '../api/endpoints';
import type { Movement, Order, Product, StockRow, Warehouse } from '../api/types';
import { GroupedBars, RankBars } from '../components/charts';
import { Card, ErrorNote, PageHeader, Stat } from '../components/ui';
import { addDays, compact, count, dayOf, dayStart, fmtDateTime, fmtDayMonth, hourNow, money, qty } from '../lib/format';
import { useLoad, useSession } from '../session';
import { MovementBadge, MovementEffect, MovementReason, ProductLink, userName } from './shared';

const BLUE = '#257de0';
const ORANGE = '#f47230';
const DAYS = 14;

export default function Dashboard() {
  const { user, company, can } = useSession();
  // Days are counted in the company's timezone.
  const firstDay = addDays(dayOf(new Date()), -(DAYS - 1));
  const sinceIso = dayStart(firstDay);

  const { data, error, loading } = useLoad(async (api) => {
    const [products, stock, warehouses, low, movements] = await Promise.all([
      all<Product>((p) => api.products(p)),
      all<StockRow>((p) => api.stock(p)),
      all<Warehouse>((p) => api.warehouses(p)),
      api.lowStock(),
      all<Movement>((p) => api.movements({ ...p, from: sinceIso }), 5),
    ]);
    return { products, stock, warehouses, low: low.items, movements };
  }, []);

  const hour = hourNow();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const header = <PageHeader title={`${greet}, ${user?.firstName}`} sub={`${company?.name ?? 'Your company'}: stock on hand, value at cost, low stock and recent movements.`} />;
  if (!data) return <>{header}{loading ? <div className="card muted">Loading…</div> : <ErrorNote error={error} />}</>;

  const cost = new Map(data.products.map((p) => [p.id, Number(p.costPrice ?? 0)]));
  const category = new Map(data.products.map((p) => [p.id, p.category || 'Uncategorised']));
  const valueOf = (productId: string, q: string | number) => Number(q) * (cost.get(productId) ?? 0);
  const stockValue = data.stock.reduce((a, s) => a + valueOf(s.product.id, s.quantity), 0);
  const unpriced = new Set(data.stock.filter((s) => !cost.get(s.product.id)).map((s) => s.product.id)).size;

  const byKey = (key: (s: StockRow) => string) => {
    const m = new Map<string, number>();
    for (const s of data.stock) m.set(key(s), (m.get(key(s)) ?? 0) + valueOf(s.product.id, s.quantity));
    return [...m].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  };
  const byWarehouse = byKey((s) => `${s.warehouse.code} · ${s.warehouse.name}`);
  const byCategory = byKey((s) => category.get(s.product.id)!);

  // Stock in vs out per day, valued at cost. Transfers move stock between warehouses, so they are neither.
  const days: string[] = [];
  for (let i = 0; i < DAYS; i++) days.push(addDays(firstDay, i));
  const inV = days.map(() => 0);
  const outV = days.map(() => 0);
  for (const m of data.movements) {
    if (m.type === 'TRANSFER') continue;
    const i = days.indexOf(dayOf(m.createdAt));
    if (i < 0) continue;
    if (m.toWarehouse) inV[i] += valueOf(m.productId, m.quantity); else outV[i] += valueOf(m.productId, m.quantity);
  }
  const dayLabel = fmtDayMonth;

  const weekAgo = Date.now() - 7 * 86400000;
  const week = data.movements.filter((m) => Date.parse(m.createdAt) >= weekAgo);
  const activeProducts = data.products.filter((p) => p.isActive).length;
  const activeWarehouses = data.warehouses.filter((w) => w.isActive).length;

  return (
    <>
      {header}
      <div className="stats">
        <Stat label="Stock value at cost" value={money(stockValue)} sub={unpriced ? `${unpriced} product${unpriced > 1 ? 's' : ''} without a cost price` : `across ${activeWarehouses} active warehouses`} />
        <Stat label="Active products" value={count(activeProducts)} sub={`${data.products.length - activeProducts} inactive`} />
        <Stat label="Low or out of stock" value={count(data.low.length)} tone={data.low.length ? 'bad' : undefined} sub="at or below reorder level" />
        <Stat label="Movements, last 7 days" value={count(week.length)}
          sub={`${week.filter((m) => m.type === 'RECEIPT').length} goods in · ${week.filter((m) => m.type === 'ISSUE').length} goods out · ${week.filter((m) => m.type === 'TRANSFER').length} transfers`} />
      </div>

      <div className="grid-dash">
        <Card title={`Stock in vs out, last ${DAYS} days (at cost)`} className="span-2">
          <GroupedBars label="Stock received and issued per day, valued at cost" categories={days.map(dayLabel)}
            series={[{ name: 'Stock in', color: BLUE, values: inV }, { name: 'Stock out', color: ORANGE, values: outV }]} />
          <p className="muted small">Goods in and upward adjustments count as in; goods out and downward adjustments as out. Transfers are internal and left out.</p>
        </Card>
        <Card title="Low stock" action={<Link className="link small" to="/stock?tab=low">View all</Link>}>
          {data.low.length ? (
            <ul className="plain">
              {data.low.slice(0, 6).map((l) => (
                <li key={l.id} className="low-row">
                  <div>
                    <ProductLink p={l} />
                    <div className="muted small">{qty(l.totalQuantity)} {l.unit} on hand · reorder at {qty(l.reorderLevel)}</div>
                  </div>
                  <Link className="btn sm" to={`/movements?new=RECEIPT&productId=${l.id}`}>Receive</Link>
                </li>
              ))}
            </ul>
          ) : <p className="muted">Everything is above its reorder level.</p>}
        </Card>
        <Card title="Stock value by warehouse">
          <RankBars rows={byWarehouse} color={BLUE} format={compact} />
        </Card>
        <Card title="Stock value by category">
          <RankBars rows={byCategory} color={BLUE} format={compact} />
        </Card>
        <Card title="Recent movements" action={<Link className="link small" to="/movements">Ledger</Link>}>
          <ul className="activity">
            {data.movements.slice(0, 6).map((m) => (
              <li key={m.id}>
                <MovementBadge type={m.type} /> <Link className="link" to={`/products/${m.productId}`}>{m.product.sku}</Link> <MovementEffect m={m} />
                {(m.note || m.reference) && <div className="small"><MovementReason m={m} /></div>}
                <div className="muted small">{fmtDateTime(m.createdAt)} · {userName(m.createdBy)}</div>
              </li>
            ))}
            {!data.movements.length && <li className="muted">No movements in the last {DAYS} days.</li>}
          </ul>
        </Card>
      </div>

      {can.trade && <TradeTodo />}

      <Card title="Quick actions">
        <div className="row gap wrap">
          <Link className="btn primary" to="/movements?new=RECEIPT">Record goods in</Link>
          <Link className="btn" to="/movements?new=ISSUE">Record goods out</Link>
          <Link className="btn" to="/movements?new=TRANSFER">Transfer</Link>
          {can.adjustStock && <Link className="btn" to="/movements?new=ADJUSTMENT">Stock count</Link>}
          {can.module.purchase && <Link className="btn" to="/purchase?new=1">New purchase order</Link>}
          {can.module.sales && <Link className="btn" to="/sales?new=1">New quote</Link>}
          {can.manageInventory && <Link className="btn" to="/products?new=1">New product</Link>}
          {can.manageUsers && <Link className="btn" to="/users?new=1">New user</Link>}
        </div>
      </Card>
    </>
  );
}

/** Purchase and sales work that is waiting, with a link to each list. */
function TradeTodo() {
  const { can } = useSession();
  const t = useLoad(async (api) => {
    const none = Promise.resolve([] as Order[]);
    const [po, so] = await Promise.all([can.module.purchase ? all<Order>((p) => api.orders('PURCHASE', p)) : none, can.module.sales ? all<Order>((p) => api.orders('SALE', p)) : none]);
    return { po, so };
  }, []);
  if (!t.data) return null;
  const { po, so } = t.data;
  const n = (list: Order[], ...s: Order['status'][]) => list.filter((o) => s.includes(o.status)).length;
  const due = (list: Order[]) => list.filter((o) => o.status === 'CLOSED' && o.paymentStatus !== 'PAID')
    .reduce((a, o) => a + Number(o.document!.total) - Number(o.paid), 0);
  type Row = [string, string, number | string, boolean];
  const P = can.module.purchase, S = can.module.sales;
  const rows: Row[] = [
    ...(P && can.manageTrade ? [['Purchase orders to approve', '/purchase?status=PENDING_APPROVAL', n(po, 'PENDING_APPROVAL'), n(po, 'PENDING_APPROVAL') > 0] as Row] : []),
    ...(P ? [['Purchase orders to receive', '/purchase', n(po, 'APPROVED', 'PARTIALLY_RECEIVED'), n(po, 'APPROVED', 'PARTIALLY_RECEIVED') > 0] as Row] : []),
    ...(S ? [['Sales orders to deliver', '/sales', n(so, 'CONFIRMED', 'PARTIALLY_DELIVERED'), n(so, 'CONFIRMED', 'PARTIALLY_DELIVERED') > 0] as Row,
      ['Quotes waiting for the customer', '/sales', n(so, 'QUOTE'), false] as Row] : []),
    ...(P ? [['Owed to vendors', '/purchase', money(due(po)), due(po) > 0] as Row] : []),
    ...(S ? [['Owed by customers', '/sales', money(due(so)), due(so) > 0] as Row] : []),
  ];
  return (
    <Card title="Buy and sell: waiting on you">
      <ul className="todo">
        {rows.map(([label, to, value, hot]) => (
          <li key={label}><Link to={to}>{label}<span className={hot ? 'count' : 'count zero'}>{value}</span></Link></li>
        ))}
      </ul>
    </Card>
  );
}
