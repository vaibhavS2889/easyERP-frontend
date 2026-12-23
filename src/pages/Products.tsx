import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { all } from '../api/endpoints';
import type { Product, ProductInput } from '../api/types';
import { ActiveBadge, ApiTable, Badge, Card, ErrorNote, Field, Locked, Modal, PageHeader, Stat, useSubmit } from '../components/ui';
import { fmtDateTime, money, qty } from '../lib/format';
import { useDebounced, useLoad, useSession } from '../session';
import { MovementBadge, MovementEffect, userName } from './shared';
import { MovementForm } from './Movements';

export default function Products() {
  const { can } = useSession();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const creating = params.get('new') === '1';

  const list = useLoad((api) => api.products({
    search: q || undefined, category: category || undefined, isActive: status === 'all' ? undefined : status === 'active', page, pageSize: 20,
  }), [q, category, status, page]);
  // There is no categories endpoint, so collect them from the catalogue.
  const cats = useLoad(async (api) => [...new Set((await all<Product>((p) => api.products(p))).map((p) => p.category).filter(Boolean) as string[])].sort(), []);

  return (
    <>
      <PageHeader title="Items" sub="Everything you buy, sell or keep, with its code (SKU), unit and prices. Stock levels change only by recording goods in, out, moves and counts.">
        {can.manageInventory ? <button className="btn primary" onClick={() => setParams({ new: '1' })}>+ New item</button> : <Locked what="Managers and admins add items" />}
      </PageHeader>
      <ApiTable
        page={list.data} loading={list.loading} error={list.error} rowKey={(p) => p.id} onPage={setPage}
        onRow={(p) => nav(`/products/${p.id}`)} empty={search ? 'No items match.' : <span className="empty-cta"><strong>No items yet</strong>Add the things you buy and sell to start tracking their stock.</span>}
        tools={<>
          <input className="search" placeholder="Search SKU or name…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search products" />
          <select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} aria-label="Category">
            <option value="">All categories</option>
            {cats.data?.map((c) => <option key={c}>{c}</option>)}
          </select>
          <select value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }} aria-label="Status">
            <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option>
          </select>
        </>}
        columns={[
          { key: 'sku', label: 'SKU', render: (p) => <span className="mono">{p.sku}</span> },
          { key: 'name', label: 'Name', render: (p) => <>{p.name}{p.description && <div className="muted small">{p.description}</div>}</> },
          { key: 'cat', label: 'Category', render: (p) => p.category ?? '—' },
          { key: 'unit', label: 'Unit', render: (p) => p.unit },
          { key: 'cost', label: 'Cost', align: 'right', render: (p) => money(p.costPrice) },
          { key: 'sale', label: 'Sale price', align: 'right', render: (p) => money(p.salePrice) },
          { key: 'reorder', label: 'Reorder at', align: 'right', render: (p) => qty(p.reorderLevel) },
          { key: 'status', label: 'Status', render: (p) => <ActiveBadge active={p.isActive} /> },
        ]}
      />
      {creating && <ProductForm onClose={() => setParams({})} onSaved={(p) => { setParams({}); nav(`/products/${p.id}`); }} />}
    </>
  );
}

const blank: ProductInput = { sku: '', name: '', description: '', category: '', unit: 'pcs', costPrice: '', salePrice: '', reorderLevel: '0' };

export function ProductForm({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved: (p: Product) => void }) {
  const { api, notify } = useSession();
  const [f, setF] = useState<ProductInput>(product ? {
    sku: product.sku, name: product.name, description: product.description ?? '', category: product.category ?? '', unit: product.unit,
    costPrice: product.costPrice ?? '', salePrice: product.salePrice ?? '', reorderLevel: product.reorderLevel,
  } : blank);
  const set = (k: keyof ProductInput) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const orNull = (v: string | null | undefined) => (v?.trim() ? v.trim() : null);

  const { busy, submit, fieldErrors: fe, general } = useSubmit(() => {
    const body: ProductInput = {
      sku: f.sku.trim(), name: f.name.trim(), unit: f.unit.trim(), reorderLevel: f.reorderLevel || '0',
      description: orNull(f.description), category: orNull(f.category), costPrice: orNull(f.costPrice), salePrice: orNull(f.salePrice),
    };
    return product ? api.updateProduct(product.id, body) : api.createProduct(body);
  }, (p) => { notify(product ? `Saved ${p.sku}` : `Created ${p.sku}`); onSaved(p); });

  return (
    <Modal title={product ? `Edit ${product.sku}` : 'New item'} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="grid-2">
          <Field label="SKU *" hint="Letters, digits, . _ -; stored in upper case" error={fe.sku}><input value={f.sku} onChange={set('sku')} required autoFocus /></Field>
          <Field label="Unit *" hint="pcs, m, kg, can…" error={fe.unit}><input value={f.unit} onChange={set('unit')} required /></Field>
        </div>
        <Field label="Name *" error={fe.name}><input value={f.name} onChange={set('name')} required /></Field>
        <Field label="Description" error={fe.description}><textarea rows={2} value={f.description ?? ''} onChange={set('description')} /></Field>
        <div className="grid-2">
          <Field label="Category" error={fe.category}><input value={f.category ?? ''} onChange={set('category')} /></Field>
          <Field label="Reorder level" hint="Low-stock alert at or below this total" error={fe.reorderLevel}><input inputMode="decimal" value={f.reorderLevel} onChange={set('reorderLevel')} /></Field>
          <Field label="Cost price (₹)" error={fe.costPrice}><input inputMode="decimal" value={f.costPrice ?? ''} onChange={set('costPrice')} /></Field>
          <Field label="Sale price (₹)" error={fe.salePrice}><input inputMode="decimal" value={f.salePrice ?? ''} onChange={set('salePrice')} /></Field>
        </div>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : product ? 'Save changes' : 'Create item'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function ProductDetail() {
  const { id = '' } = useParams();
  const { api, can, notify, fail } = useSession();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [page, setPage] = useState(1);
  const prod = useLoad((a) => a.product(id), [id]);
  const moves = useLoad((a) => a.movements({ productId: id, page, pageSize: 10 }), [id, page]);
  const reload = () => { prod.reload(); moves.reload(); };

  const p = prod.data;
  if (!p) return <>{prod.loading ? <div className="card muted">Loading…</div> : <ErrorNote error={prod.error} />}<Link className="link" to="/products">← All items</Link></>;

  const total = Number(p.totalQuantity);
  const low = Number(p.reorderLevel) > 0 && total <= Number(p.reorderLevel);
  const toggle = async () => {
    try {
      await (p.isActive ? api.deactivateProduct(p.id) : api.updateProduct(p.id, { isActive: true }));
      notify(p.isActive ? `${p.sku} deactivated: it can no longer be moved` : `${p.sku} reactivated`);
      reload();
    } catch (e) { fail(e); }
  };

  return (
    <>
      <Link className="link small" to="/products">← All items</Link>
      <PageHeader title={p.name} sub={<><span className="mono">{p.sku}</span> · {p.category ?? 'No category'} · per {p.unit} · <ActiveBadge active={p.isActive} /></>}>
        {p.isActive && <button className="btn primary" onClick={() => setMoving(true)}>Record stock</button>}
        {can.manageInventory && <button className="btn" onClick={() => setEditing(true)}>Edit</button>}
        {can.manageInventory && <button className={p.isActive ? 'btn danger' : 'btn'} onClick={toggle}>{p.isActive ? 'Deactivate' : 'Reactivate'}</button>}
      </PageHeader>
      {p.description && <p>{p.description}</p>}

      <div className="stats">
        <Stat label="On hand, all warehouses" value={`${qty(total)} ${p.unit}`} tone={low ? 'bad' : undefined} sub={low ? <Badge tone="bad">At or below reorder level</Badge> : `reorder at ${qty(p.reorderLevel)}`} />
        <Stat label="Value at cost" value={money(total * Number(p.costPrice ?? 0))} sub={`cost ${money(p.costPrice)} per ${p.unit}`} />
        <Stat label="Sale price" value={money(p.salePrice)} sub={p.costPrice && p.salePrice ? `margin ${(((Number(p.salePrice) - Number(p.costPrice)) / Number(p.salePrice)) * 100).toFixed(1)}%` : undefined} />
      </div>

      <div className="grid-2-1">
        <Card title="History" action={<Link className="link small" to={`/movements?productId=${p.id}`}>Open in Stock in &amp; out</Link>}>
          <ApiTable page={moves.data} loading={moves.loading} error={moves.error} rowKey={(m) => m.id} onPage={setPage} empty="Nothing recorded for this item yet."
            columns={[
              { key: 'when', label: 'When', render: (m) => fmtDateTime(m.createdAt) },
              { key: 'type', label: 'Type', render: (m) => <MovementBadge type={m.type} /> },
              { key: 'eff', label: 'Effect', render: (m) => <MovementEffect m={m} /> },
              { key: 'ref', label: 'Reference / note', render: (m) => <>{m.reference ?? ''}{m.note && <div className="muted small">{m.note}</div>}</> },
              { key: 'by', label: 'By', render: (m) => userName(m.createdBy) },
            ]} />
        </Card>
        <Card title="Stock by warehouse">
          <table className="compact">
            <tbody>
              {p.stock.map((s) => (
                <tr key={s.warehouse.id}><td><strong>{s.warehouse.code}</strong> <span className="muted small">{s.warehouse.name}</span></td><td className="num">{qty(s.quantity)} {p.unit}</td></tr>
              ))}
              {!p.stock.length && <tr><td className="muted">Never stocked.</td></tr>}
              <tr className="total-row"><td>Total</td><td className="num">{qty(p.totalQuantity)} {p.unit}</td></tr>
            </tbody>
          </table>
        </Card>
      </div>

      {editing && <ProductForm product={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      {moving && <MovementForm initial={{ productId: p.id }} onClose={() => setMoving(false)} onSaved={() => { setMoving(false); reload(); }} />}
    </>
  );
}
