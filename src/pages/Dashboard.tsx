import { Link } from 'react-router-dom';
import { all } from '../api/endpoints';
import type { Movement, Product, StockRow, Warehouse } from '../api/types';
import { GroupedBars, RankBars } from '../components/charts';
import { Card, ErrorNote, PageHeader, Stat } from '../components/ui';
import { compact, count, fmtDateTime, localDay, money, qty } from '../lib/format';
import { useLoad, useSession } from '../session';
import { MovementBadge, MovementEffect, ProductLink, userName } from './shared';

const BLUE = '#257de0';
const ORANGE = '#f47230';
const DAYS = 14;

export default function Dashboard() {
  const { user, can } = useSession();
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  since.setDate(since.getDate() - (DAYS - 1));
  const sinceIso = since.toISOString();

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

  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const header = <PageHeader title={`${greet}, ${user?.firstName}`} sub="Live from the inventory API: stock on hand, value at cost, low stock and recent movements." />;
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
  for (let i = 0; i < DAYS; i++) { const d = new Date(since); d.setDate(d.getDate() + i); days.push(localDay(d)); }
  const inV = days.map(() => 0);
  const outV = days.map(() => 0);
  for (const m of data.movements) {
    if (m.type === 'TRANSFER') continue;
    const i = days.indexOf(localDay(new Date(m.createdAt)));
    if (i < 0) continue;
    if (m.toWarehouse) inV[i] += valueOf(m.productId, m.quantity); else outV[i] += valueOf(m.productId, m.quantity);
  }
  const dayLabel = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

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
          sub={`${week.filter((m) => m.type === 'RECEIPT').length} receipts · ${week.filter((m) => m.type === 'ISSUE').length} issues · ${week.filter((m) => m.type === 'TRANSFER').length} transfers`} />
      </div>

      <div className="grid-dash">
        <Card title={`Stock in vs out, last ${DAYS} days (at cost)`} className="span-2">
          <GroupedBars label="Stock received and issued per day, valued at cost" categories={days.map(dayLabel)}
            series={[{ name: 'Stock in', color: BLUE, values: inV }, { name: 'Stock out', color: ORANGE, values: outV }]} />
          <p className="muted small">Receipts and upward adjustments count as in; issues and downward adjustments as out. Transfers are internal and left out.</p>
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
                <div className="muted small">{fmtDateTime(m.createdAt)} · {userName(m.createdBy)}{m.reference ? ` · ${m.reference}` : ''}</div>
              </li>
            ))}
            {!data.movements.length && <li className="muted">No movements in the last {DAYS} days.</li>}
          </ul>
        </Card>
      </div>

      <Card title="Quick actions">
        <div className="row gap wrap">
          <Link className="btn primary" to="/movements?new=RECEIPT">Record receipt</Link>
          <Link className="btn" to="/movements?new=ISSUE">Issue stock</Link>
          <Link className="btn" to="/movements?new=TRANSFER">Transfer</Link>
          {can.adjustStock && <Link className="btn" to="/movements?new=ADJUSTMENT">Stock count</Link>}
          {can.manageInventory && <Link className="btn" to="/products?new=1">New product</Link>}
          {can.manageUsers && <Link className="btn" to="/users?new=1">New user</Link>}
        </div>
      </Card>
    </>
  );
}
