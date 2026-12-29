import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Fragment } from 'react';
import { ApiTable, Badge, ErrorNote, PageHeader, Tabs } from '../components/ui';
import { fmtDateTime, qty } from '../lib/format';
import { useDebounced, useLoad, useSession } from '../session';
import { ProductLink, useCatalog, useUnits, whLabel } from './shared';

export default function Stock() {
  const [params, setParams] = useSearchParams();
  const { can } = useSession();
  const units = useUnits();
  const tab = params.get('tab') === 'low' ? 'low' : params.get('tab') === 'units' && units.enabled ? 'units' : 'onhand';
  const low = useLoad((api) => api.lowStock(), []);

  return (
    <>
      <PageHeader title="Stock" sub="On-hand quantity per product and warehouse, kept by the movement ledger.">
        <Link className="btn primary" to="/movements?new=RECEIPT">Record goods in</Link>
        <Link className="btn" to="/movements?new=TRANSFER">Transfer</Link>
        {units.enabled && <Link className="btn" to="/transfers?new=1">Send to another unit</Link>}
      </PageHeader>
      <Tabs value={tab} onChange={(t) => setParams(t === 'onhand' ? {} : { tab: t })}
        tabs={[
          ...(units.enabled ? [{ key: 'units' as const, label: 'By unit' }] : []),
          { key: 'onhand', label: units.enabled ? 'By warehouse' : 'On hand' }, { key: 'low', label: 'Low stock', count: low.data?.items.length },
        ]} />
      {tab === 'units' ? <ByUnit /> : tab === 'onhand' ? <OnHand /> : (
        <>
          <ErrorNote error={low.error} />
          <ApiTable
            page={low.data ? { items: low.data.items, page: 1, pageSize: low.data.items.length, total: low.data.items.length, totalPages: 1 } : null}
            loading={low.loading} rowKey={(r) => r.id} empty="Every active product is above its reorder level."
            columns={[
              { key: 'p', label: 'Product', render: (r) => <ProductLink p={r} /> },
              { key: 'q', label: 'On hand, all warehouses', align: 'right', render: (r) => <>{qty(r.totalQuantity)} {r.unit}</> },
              { key: 'r', label: 'Reorder level', align: 'right', render: (r) => <>{qty(r.reorderLevel)} {r.unit}</> },
              { key: 's', label: 'Status', render: (r) => (Number(r.totalQuantity) === 0 ? <Badge tone="bad">Out of stock</Badge> : <Badge tone="warn">Low</Badge>) },
              { key: 'a', label: '', render: (r) => (
                <div className="row gap">
                  {can.module.purchase && <Link className="btn sm primary" to={`/purchase?new=1&productId=${r.id}`}>Order more</Link>}
                  <Link className="btn sm" to={`/movements?new=RECEIPT&productId=${r.id}`}>Receive</Link>
                </div>
              ) },
            ]}
          />
        </>
      )}
    </>
  );
}

function OnHand() {
  const { data: cat } = useCatalog();
  const units = useUnits();
  const [search, setSearch] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [includeZero, setIncludeZero] = useState(false);
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const list = useLoad((api) => api.stock({ search: q || undefined, warehouseId: warehouseId || undefined, includeZero, page, pageSize: 25 }), [q, warehouseId, includeZero, page]);

  return (
    <ApiTable
      page={list.data} loading={list.loading} error={list.error} rowKey={(r) => `${r.product.id}:${r.warehouse.id}`} onPage={setPage}
      empty="No stock matches."
      tools={<>
        <input className="search" placeholder="Search SKU or name…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search stock" />
        <select value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setPage(1); }} aria-label="Warehouse">
          <option value="">All warehouses</option>
          {cat?.warehouses.map((w) => <option key={w.id} value={w.id}>{whLabel(w, units)}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={includeZero} onChange={(e) => { setIncludeZero(e.target.checked); setPage(1); }} /> Show zero rows</label>
      </>}
      columns={[
        { key: 'p', label: 'Product', render: (r) => <ProductLink p={r.product} /> },
        { key: 'w', label: 'Warehouse', render: (r) => <><strong>{r.warehouse.code}</strong> <span className="muted small">{r.warehouse.name}</span></> },
        { key: 'q', label: 'On hand', align: 'right', render: (r) => <span className={Number(r.quantity) === 0 ? 'muted' : ''}>{qty(r.quantity)} {r.product.unit}</span> },
        { key: 'u', label: 'Last change', render: (r) => fmtDateTime(r.updatedAt) },
        { key: 'a', label: '', render: (r) => <Link className="link small" to={`/movements?productId=${r.product.id}&warehouseId=${r.warehouse.id}`}>History</Link> },
      ]}
    />
  );
}

/** Total stock per item with each unit's share; click a row for the warehouses inside each unit. */
function ByUnit() {
  const units = useUnits();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const q = useDebounced(search);
  const list = useLoad((api) => api.stockByUnit({ search: q || undefined, page, pageSize: 25 }), [q, page]);
  const cols = units.items.filter((u) => u.isActive);
  const rows = list.data?.items ?? [];
  return (
    <div className="table-wrap">
      <div className="table-tools">
        <input className="search" placeholder="Search SKU or name…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search stock" />
        <span className="muted small">Click an item for the warehouses in each unit.</span>
      </div>
      <ErrorNote error={list.error} />
      <div className="table-scroll">
        <table>
          <thead><tr><th>Item</th><th className="num">Total</th>{cols.map((u) => <th key={u.id} className="num" title={u.name}>{u.code}</th>)}<th className="num">In transit</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const isOpen = open === r.product.id;
              return (
                <Fragment key={r.product.id}>
                  <tr className="clickable" onClick={() => setOpen(isOpen ? null : r.product.id)} aria-expanded={isOpen}>
                    <td><span className="muted small">{isOpen ? '▾' : '▸'}</span> <ProductLink p={r.product} /></td>
                    <td className="num"><strong>{qty(r.total)}</strong> {r.product.unit}</td>
                    {cols.map((u) => { const x = r.units.find((y) => y.unit.id === u.id); return <td key={u.id} className={`num ${!x || Number(x.quantity) === 0 ? 'muted' : ''}`}>{qty(x?.quantity ?? '0')}</td>; })}
                    <td className={`num ${Number(r.inTransit) ? 'text-warn' : 'muted'}`}>{Number(r.inTransit) ? <Link className="link" to="/transfers?status=IN_TRANSIT" onClick={(e) => e.stopPropagation()}>{qty(r.inTransit)}</Link> : '0'}</td>
                  </tr>
                  {isOpen && (
                    <tr className="sub-row">
                      <td colSpan={cols.length + 3}>
                        <div className="row gap wrap">
                          {r.units.filter((x) => x.warehouses.length).map((x) => (
                            <div key={x.unit.id} className="card" style={{ padding: '8px 12px', minWidth: 200 }}>
                              <strong>{x.unit.code}</strong> <span className="muted small">{x.unit.name}</span> · {qty(x.quantity)} {r.product.unit}
                              <ul className="plain small">{x.warehouses.map((w) => <li key={w.warehouse.id}>{w.warehouse.code} {w.warehouse.name}: {qty(w.quantity)}</li>)}</ul>
                            </div>
                          ))}
                          {Number(r.inTransit) > 0 && <div className="muted small">{qty(r.inTransit)} {r.product.unit} on the road between units</div>}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!list.loading && !rows.length && <tr><td colSpan={cols.length + 3} className="empty">No stock matches.</td></tr>}
          </tbody>
        </table>
      </div>
      {list.data && list.data.totalPages > 1 && (
        <div className="pager">
          <button type="button" className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</button>
          <span className="muted small">Page {page} of {list.data.totalPages}</span>
          <button type="button" className="btn sm" disabled={page >= list.data.totalPages} onClick={() => setPage(page + 1)}>Next →</button>
        </div>
      )}
    </div>
  );
}
