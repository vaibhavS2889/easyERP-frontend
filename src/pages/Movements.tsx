import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MOVEMENT_TYPES, type Movement, type MovementType, type NewMovement } from '../api/types';
import { ApiTable, ErrorNote, Field, Modal, PageHeader, useSubmit } from '../components/ui';
import { dayEnd, dayStart, fmtDateTime, qty } from '../lib/format';
import { useLoad, useSession } from '../session';
import { MOVEMENT_ACTION, MOVEMENT_HINT, MOVEMENT_SAVE, MOVEMENT_LABEL, MOVEMENT_TERM, MovementBadge, MovementEffect, MovementIcon, ProductLink, useCatalog, userName } from './shared';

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
      <PageHeader title="Stock in & out" sub="Every change to stock, with who made it and when. Entries can't be edited: to fix a mistake, record another one.">
        <button className="btn" onClick={() => openNew('TRANSFER')}>Move stock</button>
        <button className="btn primary" onClick={() => openNew('RECEIPT')}>+ Record stock</button>
      </PageHeader>
      <ApiTable
        page={list.data} loading={list.loading} error={list.error} rowKey={(m) => m.id} onPage={setPage} onRow={setSelected}
        empty={filtered ? 'Nothing matches these filters.' : (
          <span className="empty-cta"><strong>Nothing recorded yet</strong>Start by recording the goods you have today.
            <button type="button" className="btn primary" onClick={() => openNew('RECEIPT')}>Record goods in</button></span>
        )}
        tools={<div className="row gap wrap">
          <select value={filter.type ?? ''} onChange={(e) => setFilter('type', e.target.value)} aria-label="Type">
            <option value="">All types</option>
            {MOVEMENT_TYPES.map((t) => <option key={t} value={t}>{MOVEMENT_LABEL[t]}</option>)}
          </select>
          <select value={filter.productId ?? ''} onChange={(e) => setFilter('productId', e.target.value)} aria-label="Product">
            <option value="">All items</option>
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
          { key: 'product', label: 'Item', render: (m) => <ProductLink p={m.product} /> },
          { key: 'eff', label: 'What changed', render: (m) => <MovementEffect m={m} /> },
          { key: 'ref', label: 'Reference', render: (m) => m.reference ?? '' },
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
    <Modal title="Stock entry" onClose={onClose}>
      <ErrorNote error={error} />
      {m && (
        <dl className="kv-grid">
          <dt>Type</dt><dd><MovementBadge type={m.type} /></dd>
          <dt>Item</dt><dd><ProductLink p={m.product} /></dd>
          <dt>What changed</dt><dd><MovementEffect m={m} /></dd>
          {m.fromWarehouse && <><dt>From</dt><dd>{m.fromWarehouse.code} · {m.fromWarehouse.name}</dd></>}
          {m.toWarehouse && <><dt>To</dt><dd>{m.toWarehouse.code} · {m.toWarehouse.name}</dd></>}
          <dt>Reference</dt><dd>{m.reference ?? '—'}</dd>
          <dt>Note</dt><dd>{m.note ?? '—'}</dd>
          <dt>Recorded</dt><dd>{fmtDateTime(m.createdAt)} by {userName(m.createdBy)}</dd>
          <dt>ID</dt><dd className="mono">{m.id}</dd>
        </dl>
      )}
      <p className="muted small">Entries can't be edited or deleted. To correct this one, record another entry.</p>
    </Modal>
  );
}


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
  }, (m) => { notify(`${MOVEMENT_ACTION[m.type]} saved: ${m.product.sku} ${qty(m.quantity)} ${m.product.unit}`); onSaved(m); });

  const unit = product?.unit ?? '';

  return (
    <Modal title="Record stock" onClose={onClose} wide>
      <form onSubmit={submit}>
        <p className="muted" style={{ margin: '0 0 14px' }}>Every change to stock is written down here, with who did it and when.</p>
        <fieldset className="type-cards" role="radiogroup" aria-label="What happened?">
          <legend>What happened?</legend>
          {MOVEMENT_TYPES.map((t) => {
            const locked = t === 'ADJUSTMENT' && !can.adjustStock;
            return (
              <button key={t} type="button" role="radio" aria-checked={type === t} className={type === t ? 'type-card on' : 'type-card'} disabled={locked}
                title={locked ? 'Only admins and managers can count stock' : `${MOVEMENT_TERM[t]} in accounting terms`} onClick={() => setType(t)}>
                <MovementIcon type={t} small />
                <strong>{MOVEMENT_ACTION[t]}</strong>
                <span className="muted">{locked ? 'Managers and admins only' : MOVEMENT_HINT[t]}</span>
              </button>
            );
          })}
        </fieldset>
        <ErrorNote error={catError} />

        <Field label="Item *" error={fe.productId}>
          <select value={productId} onChange={(e) => setProductId(e.target.value)} required>
            <option value="">Select an item…</option>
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
              hint={type === 'ADJUSTMENT' ? 'What you counted on the shelf' : 'Up to 3 decimals, e.g. 12.5'}>
              <input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
            </Field>
          )}
        </div>
        {type === 'TRANSFER' && (
          <Field label={`Quantity *${unit ? ` (${unit})` : ''}`} error={fe.quantity} hint="Up to 3 decimals, e.g. 12.5">
            <input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
          </Field>
        )}
        <div className="grid-2">
          <Field label="Reference (optional)" hint="PO, invoice, challan or job number" error={fe.reference}><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} /></Field>
          <Field label={type === 'ADJUSTMENT' ? 'Reason *' : 'Note (optional)'} hint={type === 'ADJUSTMENT' ? 'e.g. "2 damaged"' : undefined} error={fe.note}>
            <input value={note} onChange={(e) => setNote(e.target.value)} required={type === 'ADJUSTMENT'} maxLength={1000} />
          </Field>
        </div>
        <AfterSave type={type} unit={unit} quantity={quantity}
          from={warehouseId ? { name: warehouses.find((w) => w.id === warehouseId)?.name ?? '', onHand: at(warehouseId) } : null}
          to={type === 'TRANSFER' && toWarehouseId ? { name: warehouses.find((w) => w.id === toWarehouseId)?.name ?? '', onHand: at(toWarehouseId) } : null} />
        <ErrorNote error={general} />
        <div className="form-actions">
          {product && <Link className="link small" to={`/products/${product.id}`} onClick={onClose}>View item</Link>}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : MOVEMENT_SAVE[type]}</button>
        </div>
      </form>
    </Modal>
  );
}

/** What the stock will be once this entry is saved, worked out before posting. */
function AfterSave({ type, unit, quantity, from, to }: {
  type: MovementType; unit: string; quantity: string;
  from: { name: string; onHand: string | null } | null; to: { name: string; onHand: string | null } | null;
}) {
  const n = Number(quantity);
  if (!from || !quantity || Number.isNaN(n) || n < 0 || from.onHand === null || (to && to.onHand === null)) return null;
  const before = Number(from.onHand);
  const u = unit ? ` ${unit}` : '';
  const line = (where: string, b: number, a: number, cls: string) => (
    <div><span className="where">{where}</span>{qty(b)} → <strong className={cls}>{qty(a)}{u}</strong></div>
  );
  const short = (type === 'ISSUE' || type === 'TRANSFER') && n > before;
  let cols: React.ReactNode, note: string;
  if (type === 'RECEIPT') { cols = line(from.name, before, before + n, 'text-good'); note = `Adds ${qty(n)}${u}.`; }
  else if (type === 'ISSUE') { cols = line(from.name, before, before - n, 'text-warn'); note = short ? `Only ${qty(before)}${u} available: this will be refused.` : `Takes out ${qty(n)}${u}.`; }
  else if (type === 'TRANSFER') {
    if (!to) return null;
    const tb = Number(to.onHand);
    cols = <>{line(from.name, before, before - n, 'text-warn')}{line(to.name, tb, tb + n, 'text-good')}</>;
    note = short ? `Only ${qty(before)}${u} available in ${from.name}: this will be refused.` : 'Your total stays the same: the goods only change place.';
  } else {
    const d = n - before;
    cols = line(from.name, before, n, 'text-count');
    note = d === 0 ? 'Matches what the system has: nothing to change.' : `Records ${d > 0 ? '+' : '−'}${qty(Math.abs(d))}${u} so the system matches your count.`;
  }
  return (
    <div className={short ? 'after-save bad' : 'after-save'} aria-live="polite">
      <h4>After you save</h4>
      {!short && <div className="cols">{cols}</div>}
      <p>{note}</p>
    </div>
  );
}
