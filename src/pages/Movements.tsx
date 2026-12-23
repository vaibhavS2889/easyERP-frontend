import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MOVEMENT_TYPES, type Movement, type MovementType, type NewMovement } from '../api/types';
import { ApiTable, ErrorNote, Field, Modal, PageHeader, useSubmit } from '../components/ui';
import { dayEnd, dayStart, fmtDateTime, qty } from '../lib/format';
import { useLoad, useSession } from '../session';
import { MOVEMENT_LABEL, MovementBadge, MovementEffect, MovementReason, ProductLink, useCatalog, userName } from './shared';

export default function Movements() {
  const [params, setParams] = useSearchParams();
  const { data: cat } = useCatalog();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Movement | null>(null);
  const filter = {
    type: (params.get('type') as MovementType) || undefined,
    productId: params.get('productId') || undefined,
    warehouseId: params.get('warehouseId') || undefined,
    from: params.get('from') || undefined,
    to: params.get('to') || undefined,
  };
  const newType = params.get('new') as MovementType | null;

  const list = useLoad((api) => api.movements({
    ...filter,
    // Whole days in the company's timezone: from midnight to the last millisecond of the "to" day.
    from: filter.from ? dayStart(filter.from) : undefined,
    to: filter.to ? dayEnd(filter.to) : undefined,
    page, pageSize: 20,
  }), [filter.type, filter.productId, filter.warehouseId, filter.from, filter.to, page]);

  const setFilter = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    next.delete('new');
    setParams(next);
    setPage(1);
  };
  const openNew = (t: MovementType) => { const next = new URLSearchParams(params); next.set('new', t); setParams(next); };
  const closeNew = () => { const next = new URLSearchParams(params); next.delete('new'); setParams(next); };
  const filtered = Object.values(filter).some(Boolean);

  return (
    <>
      <PageHeader title="Stock movements" sub="Append-only ledger. A mistake is corrected with another movement, never edited.">
        <button className="btn primary" onClick={() => openNew('RECEIPT')}>+ New movement</button>
      </PageHeader>
      <ApiTable
        page={list.data} loading={list.loading} error={list.error} rowKey={(m) => m.id} onPage={setPage} onRow={setSelected}
        empty={filtered ? 'No movements match these filters.' : 'No movements yet.'}
        tools={<div className="row gap wrap">
          <select value={filter.type ?? ''} onChange={(e) => setFilter('type', e.target.value)} aria-label="Type">
            <option value="">All types</option>
            {MOVEMENT_TYPES.map((t) => <option key={t} value={t}>{MOVEMENT_LABEL[t]}</option>)}
          </select>
          <select value={filter.productId ?? ''} onChange={(e) => setFilter('productId', e.target.value)} aria-label="Product">
            <option value="">All products</option>
            {cat?.products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
          </select>
          <select value={filter.warehouseId ?? ''} onChange={(e) => setFilter('warehouseId', e.target.value)} aria-label="Warehouse">
            <option value="">All warehouses</option>
            {cat?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
          </select>
          <label className="row gap small">From <input type="date" value={filter.from ?? ''} onChange={(e) => setFilter('from', e.target.value)} /></label>
          <label className="row gap small">To <input type="date" value={filter.to ?? ''} onChange={(e) => setFilter('to', e.target.value)} /></label>
          {filtered && <button type="button" className="link small" onClick={() => { setParams({}); setPage(1); }}>Clear</button>}
        </div>}
        columns={[
          { key: 'when', label: 'When', render: (m) => fmtDateTime(m.createdAt) },
          { key: 'type', label: 'Type', render: (m) => <MovementBadge type={m.type} /> },
          { key: 'product', label: 'Product', render: (m) => <ProductLink p={m.product} /> },
          { key: 'eff', label: 'Effect', render: (m) => <MovementEffect m={m} /> },
          { key: 'ref', label: 'Why', render: (m) => <span className="small"><MovementReason m={m} /></span> },
          { key: 'by', label: 'By', render: (m) => userName(m.createdBy) },
        ]}
      />
      {newType && (
        <MovementForm
          initial={{ type: newType, productId: params.get('productId') ?? undefined, warehouseId: params.get('warehouseId') ?? undefined }}
          onClose={closeNew} onSaved={() => { closeNew(); list.reload(); }} />
      )}
      {selected && <MovementDetail id={selected.id} onClose={() => setSelected(null)} />}
    </>
  );
}

function MovementDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: m, error } = useLoad((api) => api.movement(id), [id]);
  return (
    <Modal title="Stock movement" onClose={onClose}>
      <ErrorNote error={error} />
      {m && (
        <dl className="kv-grid">
          <dt>Type</dt><dd><MovementBadge type={m.type} /></dd>
          <dt>Product</dt><dd><ProductLink p={m.product} /></dd>
          <dt>Effect</dt><dd><MovementEffect m={m} /></dd>
          {m.fromWarehouse && <><dt>From</dt><dd>{m.fromWarehouse.code} · {m.fromWarehouse.name}</dd></>}
          {m.toWarehouse && <><dt>To</dt><dd>{m.toWarehouse.code} · {m.toWarehouse.name}</dd></>}
          <dt>Reference</dt><dd>{m.reference ? <MovementReason m={{ reference: m.reference, note: null }} /> : '—'}</dd>
          <dt>Note</dt><dd>{m.note ?? '—'}</dd>
          <dt>Recorded</dt><dd>{fmtDateTime(m.createdAt)} by {userName(m.createdBy)}</dd>
          <dt>ID</dt><dd className="mono">{m.id}</dd>
        </dl>
      )}
      <p className="muted small">Movements cannot be edited or deleted. To correct this one, record another movement.</p>
    </Modal>
  );
}

const HELP: Record<MovementType, string> = {
  RECEIPT: 'Goods in: stock arriving into a warehouse, e.g. from a vendor.',
  ISSUE: 'Goods out: stock leaving a warehouse, e.g. to a customer or to production.',
  TRANSFER: 'Move goods between two warehouses. Total stock is unchanged.',
  ADJUSTMENT: 'Enter the physically counted quantity; the difference is recorded. A reason is required.',
};

export function MovementForm({ initial, onClose, onSaved }: {
  initial: { type?: MovementType; productId?: string; warehouseId?: string }; onClose: () => void; onSaved: (m: Movement) => void;
}) {
  const { api, can, notify } = useSession();
  const { data: cat, error: catError } = useCatalog();
  const [type, setType] = useState<MovementType>(initial.type === 'ADJUSTMENT' && !can.adjustStock ? 'RECEIPT' : initial.type ?? 'RECEIPT');
  const [productId, setProductId] = useState(initial.productId ?? '');
  const [warehouseId, setWarehouseId] = useState(initial.warehouseId ?? '');
  const [toWarehouseId, setToWarehouseId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');

  const products = cat?.products.filter((p) => p.isActive) ?? [];
  const warehouses = cat?.warehouses.filter((w) => w.isActive) ?? [];
  const product = cat?.products.find((p) => p.id === productId);
  // Live stock for the chosen product, so the user sees what is available before posting.
  const onHand = useLoad(async (a) => (productId ? (await a.product(productId)).stock : []), [productId]);
  // null until this product's stock has loaded: never show 0, or the last product's figure, in the meantime.
  const stockKnown = !onHand.loading && !onHand.error && onHand.data !== null;
  const at = (w: string) => (stockKnown ? onHand.data!.find((s) => s.warehouse.id === w)?.quantity ?? '0' : null);
  const onHandHint = (w: string) => {
    const q = at(w);
    if (q !== null) return `On hand: ${qty(q)} ${unit}`;
    return onHand.error ? 'On hand: couldn\'t load' : 'On hand: loading…';
  };

  const { busy, submit, fieldErrors: fe, general } = useSubmit(() => {
    const common = { productId, ...(reference.trim() ? { reference: reference.trim() } : {}) };
    const n = note.trim();
    let body: NewMovement;
    if (type === 'TRANSFER') body = { type, ...common, fromWarehouseId: warehouseId, toWarehouseId, quantity, ...(n ? { note: n } : {}) };
    else if (type === 'ADJUSTMENT') body = { type, ...common, warehouseId, countedQuantity: quantity, note: n };
    else body = { type, ...common, warehouseId, quantity, ...(n ? { note: n } : {}) };
    return api.createMovement(body);
  }, (m) => { notify(`${MOVEMENT_LABEL[m.type]} recorded: ${m.product.sku} ${qty(m.quantity)} ${m.product.unit}`); onSaved(m); });

  const unit = product?.unit ?? '';
  const delta = type === 'ADJUSTMENT' && warehouseId && quantity && !Number.isNaN(Number(quantity)) && at(warehouseId) !== null ? Number(quantity) - Number(at(warehouseId)) : null;

  return (
    <Modal title="Record stock movement" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="segmented" role="radiogroup" aria-label="Movement type">
          {MOVEMENT_TYPES.map((t) => {
            const locked = t === 'ADJUSTMENT' && !can.adjustStock;
            return (
              <button key={t} type="button" role="radio" aria-checked={type === t} className={type === t ? 'on' : ''} disabled={locked}
                title={locked ? 'Only admins and managers can adjust stock' : undefined} onClick={() => setType(t)}>
                {locked && '🔒 '}{MOVEMENT_LABEL[t]}
              </button>
            );
          })}
        </div>
        <p className="muted small">{HELP[type]}</p>
        <ErrorNote error={catError} />

        <Field label="Product *" error={fe.productId}>
          <select value={productId} onChange={(e) => setProductId(e.target.value)} required>
            <option value="">Select product…</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
          </select>
        </Field>
        <div className="grid-2">
          <Field label={type === 'TRANSFER' ? 'From warehouse *' : 'Warehouse *'} error={fe.warehouseId ?? fe.fromWarehouseId}
            hint={productId && warehouseId ? onHandHint(warehouseId) : undefined}>
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required>
              <option value="">Select…</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </select>
          </Field>
          {type === 'TRANSFER' ? (
            <Field label="To warehouse *" error={fe.toWarehouseId} hint={productId && toWarehouseId ? onHandHint(toWarehouseId) : undefined}>
              <select value={toWarehouseId} onChange={(e) => setToWarehouseId(e.target.value)} required>
                <option value="">Select…</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
              </select>
            </Field>
          ) : (
            <Field label={type === 'ADJUSTMENT' ? `Counted quantity *${unit ? ` (${unit})` : ''}` : `Quantity *${unit ? ` (${unit})` : ''}`}
              error={fe.quantity ?? fe.countedQuantity}
              hint={delta !== null ? (delta === 0 ? 'Matches stock on hand: nothing to adjust' : `Records ${delta > 0 ? '+' : '−'}${qty(Math.abs(delta))} ${unit}`) : 'Up to 3 decimals'}>
              <input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
            </Field>
          )}
        </div>
        {type === 'TRANSFER' && (
          <Field label={`Quantity *${unit ? ` (${unit})` : ''}`} error={fe.quantity} hint="Up to 3 decimals">
            <input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
          </Field>
        )}
        <div className="grid-2">
          <Field label="Reference" hint="PO, job or document number" error={fe.reference}><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} /></Field>
          <Field label={type === 'ADJUSTMENT' ? 'Reason *' : 'Note'} error={fe.note}>
            <input value={note} onChange={(e) => setNote(e.target.value)} required={type === 'ADJUSTMENT'} maxLength={1000} />
          </Field>
        </div>
        <ErrorNote error={general} />
        <div className="form-actions">
          {product && <Link className="link small" to={`/products/${product.id}`} onClick={onClose}>View product</Link>}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Recording…' : `Record ${MOVEMENT_LABEL[type].toLowerCase()}`}</button>
        </div>
      </form>
    </Modal>
  );
}
