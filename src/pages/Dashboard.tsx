import { useState } from 'react';
import { Link } from 'react-router-dom';
import { all } from '../api/endpoints';
import { MOVEMENT_TYPES, type Movement, type Product, type StockRow, type Warehouse } from '../api/types';
import { GroupedBars, RankBars } from '../components/charts';
import { Card, ErrorNote, PageHeader, Stat } from '../components/ui';
import type { Capabilities } from '../session';
import { addDays, compact, count, dayOf, dayStart, fmtDateTime, fmtDayMonth, hourNow, money, qty } from '../lib/format';
import { useLoad, useSession } from '../session';
import { MOVEMENT_ACTION, MOVEMENT_HINT, MovementBadge, MovementEffect, MovementIcon, ProductLink, userName } from './shared';

const BLUE = '#2f5bea';
const GREEN = '#16a34a';
const ORANGE = '#ea580c';
const DAYS = 14;

export default function Dashboard() {
  const { user, company, can } = useSession();
  // Days are counted in the company's timezone.
  const firstDay = addDays(dayOf(new Date()), -(DAYS - 1));
  const sinceIso = dayStart(firstDay);

  const { data, error, loading } = useLoad(async (api) => {
    const [products, stock, warehouses, low, movements, team] = await Promise.all([
      all<Product>((p) => api.products(p)),
      all<StockRow>((p) => api.stock(p)),
      all<Warehouse>((p) => api.warehouses(p)),
      api.lowStock(),
      all<Movement>((p) => api.movements({ ...p, from: sinceIso }), 5),
      can.viewUsers ? api.users({ pageSize: 1 }).then((r) => r.total) : Promise.resolve(null),
    ]);
    return { products, stock, warehouses, low: low.items, movements, team };
  }, []);

  const hour = hourNow();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const header = <PageHeader title={`${greet}, ${user?.firstName}`} sub={`Here's what's happening in ${company?.name ?? 'your company'} today.`} />;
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

  const steps = [
    { done: activeWarehouses > 0, title: 'Add a warehouse', what: 'Where you keep goods: a godown, shop or branch.', to: '/warehouses?new=1', cta: 'Add warehouse', show: true },
    { done: activeProducts > 0, title: 'Add your items', what: 'What you buy and sell, with a code (SKU) and a price.', to: '/products?new=1', cta: 'Add item', show: true },
    { done: data.stock.some((s) => Number(s.quantity) > 0), title: 'Record your first goods in', what: "Tell easyERP what's on your shelves today.", to: '/movements?new=RECEIPT', cta: 'Record goods in', show: true },
    { done: (data.team ?? 0) > 1, title: 'Invite your team', what: 'Give managers and staff their own sign-in.', to: '/users?new=1', cta: 'Add a user', show: can.manageUsers },
  ].filter((x) => x.show);

  return (
    <>
      {header}
      {can.manageInventory && <SetupGuide companyId={company?.id ?? ''} steps={steps} />}

      <h2 className="section-title">What do you want to do?</h2>
      <QuickActions can={can} />

      <div className="stats">
        <Stat label="Stock value" help="Quantity × cost price, across all warehouses" value={money(stockValue)}
          sub={unpriced ? `${unpriced} item${unpriced > 1 ? 's' : ''} without a cost price` : `at cost, in ${activeWarehouses} warehouse${activeWarehouses === 1 ? '' : 's'}`} />
        <Stat label="Items" value={count(activeProducts)} sub={!data.products.length ? 'none added yet' : data.products.length - activeProducts ? `${data.products.length - activeProducts} inactive` : 'all active'} />
        {data.low.length
          ? <Link className="stat warn" to="/stock?tab=low"><div className="stat-label">Needs reordering</div><div className="stat-value text-warn">{count(data.low.length)} item{data.low.length === 1 ? '' : 's'}</div><div className="stat-sub">View and restock →</div></Link>
          : <Stat label="Needs reordering" value="Nothing" sub="Everything is above its reorder level" />}
        <Stat label="Last 7 days" value={`${count(week.length)} entr${week.length === 1 ? 'y' : 'ies'}`}
          sub={<><span className="text-good">{week.filter((m) => m.type === 'RECEIPT').length} in</span> · <span className="text-warn">{week.filter((m) => m.type === 'ISSUE').length} out</span> · {week.filter((m) => m.type === 'TRANSFER').length} moved</>} />
      </div>

      <Card title="Recent activity" action={<Link className="link small" to="/movements">See all</Link>}>
        <ul className="activity">
          {data.movements.slice(0, 5).map((m) => (
            <li key={m.id} className="row gap wrap">
              <MovementBadge type={m.type} />
              <span className="grow"><Link className="link" to={`/products/${m.productId}`}>{m.product.name}</Link> · <MovementEffect m={m} />{m.reference ? <span className="muted"> · {m.reference}</span> : null}</span>
              <span className="muted small">{userName(m.createdBy)} · {fmtDateTime(m.createdAt)}</span>
            </li>
          ))}
          {!data.movements.length && <li className="muted">Nothing recorded in the last {DAYS} days.</li>}
        </ul>
      </Card>

      <div className="grid-dash">
        <Card title={`Goods in vs out, last ${DAYS} days (at cost)`} className="span-2">
          <GroupedBars label="Stock received and issued per day, valued at cost" categories={days.map(dayLabel)}
            series={[{ name: 'Goods in', color: GREEN, values: inV }, { name: 'Goods out', color: ORANGE, values: outV }]} />
          <p className="muted small">Goods in and upward counts are in; goods out and downward counts are out. Moves between your warehouses are left out.</p>
        </Card>
        <Card title="Needs reordering" action={<Link className="link small" to="/stock?tab=low">View all</Link>}>
          {data.low.length ? (
            <ul className="plain">
              {data.low.slice(0, 6).map((l) => (
                <li key={l.id} className="low-row">
                  <div>
                    <ProductLink p={l} />
                    <div className="muted small">{qty(l.totalQuantity)} {l.unit} on hand · reorder at {qty(l.reorderLevel)}</div>
                  </div>
                  <Link className="btn sm soft" to={`/movements?new=RECEIPT&productId=${l.id}`}>Restock</Link>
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
      </div>

    </>
  );
}

type Step = { done: boolean; title: string; what: string; to: string; cta: string };

/** "Get set up" checklist; hides itself when done, or when dismissed (remembered per company in this browser). */
function SetupGuide({ companyId, steps }: { companyId: string; steps: Step[] }) {
  const key = `easyerp:setup-hidden:${companyId}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(key) === '1');
  const done = steps.filter((x) => x.done).length;
  if (hidden || done === steps.length) return null;
  const next = steps.findIndex((x) => !x.done);
  return (
    <Card className="setup">
      <div className="setup-head">
        <div>
          <h2>Get set up in {steps.length} steps</h2>
          <p>Each step takes about a minute.</p>
        </div>
        <div className="row gap">
          <div className="progress">
            <div className="progress-track" aria-hidden><div className="progress-fill" style={{ width: `${(done / steps.length) * 100}%` }} /></div>
            {done} of {steps.length} done
          </div>
          <button type="button" className="link small" onClick={() => { localStorage.setItem(key, '1'); setHidden(true); }}>Hide</button>
        </div>
      </div>
      <ol className="setup-steps plain" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {steps.map((x, i) => (
          <li key={x.title} className={x.done ? 'setup-step done' : i === next ? 'setup-step next' : 'setup-step'}>
            <span className="state">{x.done ? '✓ Done' : i === next ? 'Next' : 'Later'}</span>
            <strong>{i + 1}. {x.title}</strong>
            <span className="what">{x.what}</span>
            {!x.done && i === next && <Link className="btn primary sm" to={x.to}>{x.cta}</Link>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function QuickActions({ can }: { can: Capabilities }) {
  return (
    <div className="action-tiles">
      {MOVEMENT_TYPES.filter((t) => t !== 'ADJUSTMENT' || can.adjustStock).map((t) => (
        <Link key={t} className="action-tile" to={`/movements?new=${t}`}>
          <MovementIcon type={t} />
          <span><strong>{MOVEMENT_ACTION[t]}</strong><span className="muted">{MOVEMENT_HINT[t]}</span></span>
        </Link>
      ))}
    </div>
  );
}
