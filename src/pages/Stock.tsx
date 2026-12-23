import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiTable, Badge, ErrorNote, PageHeader, Tabs } from '../components/ui';
import { fmtDateTime, qty } from '../lib/format';
import { useDebounced, useLoad, useSession } from '../session';
import { ProductLink, useCatalog } from './shared';

export default function Stock() {
  const [params, setParams] = useSearchParams();
  const { can } = useSession();
  const tab = params.get('tab') === 'low' ? 'low' : 'onhand';
  const low = useLoad((api) => api.lowStock(), []);

  return (
    <>
      <PageHeader title="Stock" sub="On-hand quantity per product and warehouse, kept by the movement ledger.">
        <Link className="btn primary" to="/movements?new=RECEIPT">Record goods in</Link>
        <Link className="btn" to="/movements?new=TRANSFER">Transfer</Link>
      </PageHeader>
      <Tabs value={tab} onChange={(t) => setParams(t === 'low' ? { tab: 'low' } : {})}
        tabs={[{ key: 'onhand', label: 'On hand' }, { key: 'low', label: 'Low stock', count: low.data?.items.length }]} />
      {tab === 'onhand' ? <OnHand /> : (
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
          {cat?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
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
