import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { LowStockRow } from '../api/types';
import { ApiTable, Badge, ErrorNote, PageHeader, Tabs } from '../components/ui';
import { fmtDateTime, qty } from '../lib/format';
import { useDebounced, useLoad } from '../session';
import { ProductLink, useCatalog } from './shared';

export default function Stock() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'low' ? 'low' : 'onhand';
  const low = useLoad((api) => api.lowStock(), []);

  return (
    <>
      <PageHeader title="Stock on hand" sub="How much of each item is in each warehouse right now. It changes only when you record goods in, goods out, a move or a count.">
        <Link className="btn" to="/movements?new=TRANSFER">Move stock</Link>
        <Link className="btn primary" to="/movements?new=RECEIPT">+ Record goods in</Link>
      </PageHeader>
      <Tabs value={tab} onChange={(t) => setParams(t === 'low' ? { tab: 'low' } : {})}
        tabs={[{ key: 'onhand', label: 'Everything' }, { key: 'low', label: 'Needs reordering', count: low.data?.items.length }]} />
      {tab === 'onhand' ? <OnHand low={new Map(low.data?.items.map((l) => [l.id, l]) ?? [])} /> : (
        <>
          <ErrorNote error={low.error} />
          <ApiTable
            page={low.data ? { items: low.data.items, page: 1, pageSize: low.data.items.length, total: low.data.items.length, totalPages: 1 } : null}
            loading={low.loading} rowKey={(r) => r.id} empty="Nothing to reorder: every item is above its reorder level."
            columns={[
              { key: 'p', label: 'Item', render: (r) => <ProductLink p={r} /> },
              { key: 'q', label: 'Total in all warehouses', align: 'right', render: (r) => <strong>{qty(r.totalQuantity)} {r.unit}</strong> },
              { key: 'r', label: 'Reorder at', align: 'right', render: (r) => <>{qty(r.reorderLevel)} {r.unit}</> },
              { key: 's', label: 'Status', render: (r) => (Number(r.totalQuantity) === 0 ? <Badge tone="bad">Out of stock</Badge> : <Badge tone="warn">Low</Badge>) },
              { key: 'a', label: '', align: 'right', render: (r) => <Link className="btn sm soft" to={`/movements?new=RECEIPT&productId=${r.id}`}>Restock</Link> },
            ]}
          />
        </>
      )}
    </>
  );
}

function OnHand({ low }: { low: Map<string, LowStockRow> }) {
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
      empty={search || warehouseId ? 'Nothing matches.' : (
        <span className="empty-cta"><strong>Nothing in stock yet</strong>Record goods in to tell easyERP what's on your shelves.
          <Link className="btn primary" to="/movements?new=RECEIPT">Record goods in</Link></span>
      )}
      tools={<>
        <input className="search" placeholder="Search item or SKU…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search stock" />
        <select value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setPage(1); }} aria-label="Warehouse">
          <option value="">All warehouses</option>
          {cat?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
        </select>
        <label className="row gap small"><input type="checkbox" checked={includeZero} onChange={(e) => { setIncludeZero(e.target.checked); setPage(1); }} /> Show empty places</label>
      </>}
      columns={[
        { key: 'p', label: 'Item', render: (r) => <ProductLink p={r.product} /> },
        { key: 'w', label: 'Warehouse', render: (r) => <>{r.warehouse.name} <span className="muted small">{r.warehouse.code}</span></> },
        { key: 'q', label: 'Here', align: 'right', render: (r) => <strong className={Number(r.quantity) === 0 ? 'muted' : ''}>{qty(r.quantity)} {r.product.unit}</strong> },
        { key: 's', label: 'Status', render: (r) => {
          const l = low.get(r.product.id);
          if (!l) return <Badge tone="good">Healthy</Badge>;
          return <>{Number(l.totalQuantity) === 0 ? <Badge tone="bad">Out of stock</Badge> : <Badge tone="warn">Low</Badge>}
            <div className="status-line">{qty(l.totalQuantity)} in total · reorder at {qty(l.reorderLevel)}</div></>;
        } },
        { key: 'u', label: 'Last change', render: (r) => <span className="muted">{fmtDateTime(r.updatedAt)}</span> },
        { key: 'a', label: '', render: (r) => <Link className="link small" to={`/movements?productId=${r.product.id}&warehouseId=${r.warehouse.id}`}>History</Link> },
      ]}
    />
  );
}
