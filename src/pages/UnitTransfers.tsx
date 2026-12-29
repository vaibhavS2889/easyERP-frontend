/**
 * Unit transfers: stock sent from one plant or unit to another with a challan. It leaves the sending
 * warehouse at once and is in transit until the receiving unit confirms what arrived.
 */
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { all } from '../api/endpoints';
import type { UnitTransfer, UnitTransferStatus } from '../api/types';
import { ApiTable, Badge, Card, ErrorNote, Field, Modal, PageHeader, useSubmit, type Tone } from '../components/ui';
import { fmtDateTime, qty } from '../lib/format';
import { useLoad, useSession } from '../session';
import { useCatalog, useUnits, whLabel } from './shared';

const STATUS: Record<UnitTransferStatus, [string, Tone]> = {
  IN_TRANSIT: ['In transit', 'warn'], RECEIVED: ['Received', 'good'], RECEIVED_SHORT: ['Received short', 'bad'], CANCELLED: ['Cancelled', 'neutral'],
};
const TransferBadge = ({ s }: { s: UnitTransferStatus }) => <Badge tone={STATUS[s][1]}>{STATUS[s][0]}</Badge>;

export default function UnitTransfers() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const units = useUnits();
  const [status, setStatus] = useState<UnitTransferStatus | ''>((params.get('status') as UnitTransferStatus | null) ?? '');
  const [unitId, setUnitId] = useState('');
  const [page, setPage] = useState(1);
  const list = useLoad((a) => a.unitTransfers({ status: status || undefined, unitId: unitId || undefined, page, pageSize: 20 }), [status, unitId, page]);
  return (
    <>
      <PageHeader title="Unit transfers" sub="Stock sent between your plants and units with a challan. It is in transit until the receiving unit confirms what arrived.">
        <button className="btn primary" onClick={() => setParams({ new: '1' })}>+ New challan</button>
      </PageHeader>
      <ApiTable
        page={list.data} loading={list.loading} error={list.error} rowKey={(t) => t.id} onPage={setPage}
        onRow={(t) => navigate(`/transfers/${t.id}`)} empty="No unit transfers yet."
        tools={<>
          <select value={status} onChange={(e) => { setStatus(e.target.value as UnitTransferStatus | ''); setPage(1); }} aria-label="Status">
            <option value="">Any status</option>
            {(Object.keys(STATUS) as UnitTransferStatus[]).map((s) => <option key={s} value={s}>{STATUS[s][0]}</option>)}
          </select>
          <select value={unitId} onChange={(e) => { setUnitId(e.target.value); setPage(1); }} aria-label="Unit">
            <option value="">All units</option>
            {units.items.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}
          </select>
        </>}
        columns={[
          { key: 'n', label: 'Challan', render: (t) => <Link className="link mono" to={`/transfers/${t.id}`} onClick={(e) => e.stopPropagation()}>{t.number}</Link> },
          { key: 'r', label: 'Route', render: (t) => <span><strong>{t.fromUnit.code}</strong> {t.fromWarehouse.code} → <strong>{t.toUnit.code}</strong> {t.toWarehouse.code}</span> },
          { key: 'i', label: 'Items', render: (t) => t.lines.map((l) => <div key={l.product.id} className="small"><span className="mono">{l.product.sku}</span> {qty(l.quantity)} {l.product.unit}</div>) },
          { key: 'v', label: 'Vehicle', render: (t) => t.vehicle ?? <span className="muted">—</span> },
          { key: 'd', label: 'Sent', render: (t) => <span className="small">{fmtDateTime(t.createdAt)}<div className="muted">{t.createdBy}</div></span> },
          { key: 's', label: 'Status', render: (t) => <TransferBadge s={t.status} /> },
        ]}
      />
      {params.get('new') === '1' && <TransferForm onClose={() => setParams({})} onSaved={(t) => navigate(`/transfers/${t.id}`)} />}
    </>
  );
}

function TransferForm({ onClose, onSaved }: { onClose: () => void; onSaved: (t: UnitTransfer) => void }) {
  const { api, notify } = useSession();
  const cat = useCatalog();
  const units = useUnits();
  const stock = useLoad((a) => all((p) => a.stock(p)), []);
  const warehouses = (cat.data?.warehouses ?? []).filter((w) => w.isActive);
  const products = (cat.data?.products ?? []).filter((p) => p.isActive);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [lines, setLines] = useState([{ productId: '', quantity: '' }]);
  const [vehicle, setVehicle] = useState('');
  const [note, setNote] = useState('');
  const from = warehouses.find((w) => w.id === fromId);
  const have = (pid: string) => Number(stock.data?.find((s) => s.product.id === pid && s.warehouse.id === fromId)?.quantity ?? 0);
  const inFrom = products.filter((p) => have(p.id) > 0);
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.createUnitTransfer({ fromWarehouseId: fromId, toWarehouseId: toId, lines: lines.filter((l) => l.productId || l.quantity), vehicle: vehicle.trim() || null, note: note.trim() || null }),
    (t) => { notify(`${t.number} sent: in transit to ${t.toUnit.name}`); onSaved(t); },
  );
  const setLine = (i: number, patch: Partial<{ productId: string; quantity: string }>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <Modal title="New unit transfer challan" onClose={onClose} wide>
      <form onSubmit={submit}>
        <ErrorNote error={cat.error} />
        <div className="grid-2">
          <Field label="From *" error={fe.fromWarehouseId}>
            <select value={fromId} onChange={(e) => { setFromId(e.target.value); setLines([{ productId: '', quantity: '' }]); }} required autoFocus>
              <option value="">Select a warehouse…</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{whLabel(w, units)}</option>)}
            </select>
          </Field>
          <Field label="To (another unit) *" error={fe.toWarehouseId}>
            <select value={toId} onChange={(e) => setToId(e.target.value)} required>
              <option value="">Select a warehouse…</option>
              {warehouses.filter((w) => !from || w.unitId !== from.unitId).map((w) => <option key={w.id} value={w.id}>{whLabel(w, units)}</option>)}
            </select>
          </Field>
        </div>
        <div className="lines">
          <table>
            <thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">In {from?.code ?? 'store'}</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => {
                const p = products.find((x) => x.id === l.productId);
                const over = p && Number(l.quantity) > have(p.id);
                return (
                  <tr key={i}>
                    <td><select value={l.productId} onChange={(e) => setLine(i, { productId: e.target.value })} aria-label={`Item ${i + 1}`} disabled={!fromId}>
                      <option value="">{fromId ? 'Select an item…' : 'Pick “From” first'}</option>
                      {inFrom.map((x) => <option key={x.id} value={x.id}>{x.sku} · {x.name}</option>)}
                    </select></td>
                    <td className="num"><input type="number" min="0" step="any" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} aria-label={`Quantity ${i + 1}`} /> <span className="muted small">{p?.unit}</span></td>
                    <td className={`num ${over ? 'text-bad' : 'muted'}`}>{p ? qty(String(have(p.id))) : ''}</td>
                    <td>{lines.length > 1 && <button type="button" className="icon-btn" aria-label={`Remove item ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="lines-foot"><button type="button" className="btn sm" onClick={() => setLines([...lines, { productId: '', quantity: '' }])}>+ Add item</button></div>
        </div>
        {(fe.lines || Object.keys(fe).some((k) => k.startsWith('lines.'))) && <div className="note bad">{Object.entries(fe).filter(([k]) => k.startsWith('lines')).map(([k, m]) => <div key={k}>{m[0]}</div>)}</div>}
        <div className="grid-2">
          <Field label="Vehicle number" error={fe.vehicle}><input value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="e.g. MH12 AB 4521" /></Field>
          <Field label="Note" error={fe.note}><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <p className="muted small">Stock leaves {from?.name ?? 'the sending warehouse'} now, as Goods out with the challan number. The receiving unit confirms what arrived.</p>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function UnitTransferDetail() {
  const { id } = useParams();
  const { can } = useSession();
  const t = useLoad((a) => a.unitTransfer(id!), [id]);
  const [open, setOpen] = useState<'' | 'receive' | 'cancel'>('');
  const back = <Link className="link small" to="/transfers">← All unit transfers</Link>;
  if (t.error && !t.data) return <>{back}<ErrorNote error={t.error} /></>;
  if (!t.data) return <p className="muted">Loading…</p>;
  const x = t.data;
  const done = () => { setOpen(''); t.reload(); };
  return (
    <>
      {back}
      <PageHeader title={`Unit transfer ${x.number}`} sub={`${x.fromUnit.name} → ${x.toUnit.name}`}>
        <TransferBadge s={x.status} />
        {x.status === 'IN_TRANSIT' && can.manageInventory && <button type="button" className="btn" onClick={() => setOpen('cancel')}>Cancel</button>}
      </PageHeader>
      {x.status === 'IN_TRANSIT' && <div className="note next-step">On the road to {x.toUnit.name}. When it arrives, count it and confirm. <button type="button" className="btn primary" onClick={() => setOpen('receive')}>Receive</button></div>}
      <div className="grid-2-1">
        <Card title="Items">
          <div className="table-scroll">
            <table>
              <thead><tr><th>Item</th><th className="num">Sent</th><th className="num">Received</th><th className="num">Short</th></tr></thead>
              <tbody>
                {x.lines.map((l) => {
                  const short = Number(l.quantity) - Number(l.received);
                  const recd = x.status === 'RECEIVED' || x.status === 'RECEIVED_SHORT';
                  return (
                    <tr key={l.product.id}>
                      <td><span className="mono">{l.product.sku}</span> <span className="muted small">{l.product.name}</span></td>
                      <td className="num">{qty(l.quantity)} {l.product.unit}</td>
                      <td className="num">{recd ? `${qty(l.received)} ${l.product.unit}` : <span className="muted">—</span>}</td>
                      <td className={`num ${recd && short > 0 ? 'text-bad' : 'muted'}`}>{recd && short > 0 ? qty(String(Math.round(short * 1000) / 1000)) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="Challan">
          <dl className="kv-grid">
            <dt>From</dt><dd><strong>{x.fromUnit.code}</strong> · {x.fromWarehouse.code} {x.fromWarehouse.name}</dd>
            <dt>To</dt><dd><strong>{x.toUnit.code}</strong> · {x.toWarehouse.code} {x.toWarehouse.name}</dd>
            <dt>Vehicle</dt><dd>{x.vehicle ?? '—'}</dd>
            <dt>Sent</dt><dd className="small">{fmtDateTime(x.createdAt)} by {x.createdBy}</dd>
            {x.decidedAt && <><dt>{x.status === 'CANCELLED' ? 'Cancelled' : 'Received'}</dt><dd className="small">{fmtDateTime(x.decidedAt)} by {x.decidedBy}</dd></>}
            {x.note && <><dt>Note</dt><dd>{x.note}</dd></>}
            {x.decisionNote && <><dt>{x.status === 'CANCELLED' ? 'Why' : 'On arrival'}</dt><dd>{x.decisionNote}</dd></>}
          </dl>
          <Link className="link small" to={`/movements?productId=${x.lines[0]?.product.id ?? ''}`}>See the stock entries</Link>
        </Card>
      </div>
      {open === 'receive' && <ReceiveForm t={x} onClose={() => setOpen('')} onSaved={done} />}
      {open === 'cancel' && <CancelForm t={x} onClose={() => setOpen('')} onSaved={done} />}
    </>
  );
}

function ReceiveForm({ t, onClose, onSaved }: { t: UnitTransfer; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [got, setGot] = useState(t.lines.map((l) => l.quantity));
  const [note, setNote] = useState('');
  const short = got.some((g, i) => Number(g || 0) < Number(t.lines[i].quantity));
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.receiveUnitTransfer(t.id, { lines: t.lines.map((l, i) => ({ productId: l.product.id, received: got[i] || '0' })), note: note.trim() || null }),
    (x) => { notify(`${x.number} received into ${x.toWarehouse.name}`); onSaved(); },
  );
  return (
    <Modal title={`Receive ${t.number}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">Count what arrived. It goes into {t.toWarehouse.name} as Goods in.</p>
        <table>
          <thead><tr><th>Item</th><th className="num">Sent</th><th className="num">Arrived</th></tr></thead>
          <tbody>
            {t.lines.map((l, i) => (
              <tr key={l.product.id}>
                <td className="mono">{l.product.sku}</td>
                <td className="num">{qty(l.quantity)} {l.product.unit}</td>
                <td className="num"><input type="number" min="0" step="any" max={l.quantity} value={got[i]} onChange={(e) => setGot(got.map((g, j) => (j === i ? e.target.value : g)))} aria-label={`Arrived ${l.product.sku}`} />
                  {fe[`lines.${i}.received`] && <div className="text-bad small">{fe[`lines.${i}.received`][0]}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Field label={short ? 'What happened? *' : 'Note (optional)'} error={fe.note}><input value={note} onChange={(e) => setNote(e.target.value)} required={short} /></Field>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Back</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Confirm receipt'}</button>
        </div>
      </form>
    </Modal>
  );
}

function CancelForm({ t, onClose, onSaved }: { t: UnitTransfer; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [note, setNote] = useState('');
  const { busy, submit, fieldErrors: fe, general } = useSubmit(() => api.cancelUnitTransfer(t.id, note.trim()), (x) => { notify(`${x.number} cancelled: stock back in ${x.fromWarehouse.code}`); onSaved(); });
  return (
    <Modal title={`Cancel ${t.number}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p>The stock goes back into {t.fromWarehouse.name}.</p>
        <Field label="Why? *" error={fe.note}><input value={note} onChange={(e) => setNote(e.target.value)} required autoFocus /></Field>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Back</button>
          <button className="btn danger" disabled={busy}>{busy ? 'Saving…' : 'Cancel challan'}</button>
        </div>
      </form>
    </Modal>
  );
}
