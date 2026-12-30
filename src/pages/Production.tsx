/**
 * Production: bills of materials (what one piece needs and its steps), work orders (make N pieces),
 * material issue, step-by-step logging with job work, and production entries that put good parts,
 * rejects and scrap into stock, after approval if the company wants that.
 */
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { all } from '../api/endpoints';
import {
  WORK_ORDER_STATUSES, type BalanceState, type Bom, type BomInput, type MaterialBalance, type Order, type StepStatus, type WorkOrder, type WorkOrderOperation, type WorkOrderStatus,
} from '../api/types';
import { ApiTable, Badge, Card, ErrorNote, Field, Locked, Modal, PageHeader, Tabs, useSubmit, type Tone } from '../components/ui';
import { fmtDate, fmtDateTime, qty } from '../lib/format';
import { useDebounced, useLoad, useSession } from '../session';
import { ProductLink, WarehouseOptions, useCatalog } from './shared';
import { BomView, LevelsBadge, ParentLink, RevBadge, SubPartsCard, useAllBoms } from './ProductionBom';
import { findLoop, indexBoms, revisions } from '../lib/bom';

// ─── Words and colours ───

const WO_STAGE: Record<WorkOrderStatus, [string, Tone]> = {
  DRAFT: ['Draft', 'neutral'], RELEASED: ['Released', 'info'], IN_PROGRESS: ['In production', 'info'],
  COMPLETED: ['Completed', 'good'], CLOSED: ['Closed', 'neutral'], CANCELLED: ['Cancelled', 'neutral'],
};
export const WorkOrderBadge = ({ status }: { status: WorkOrderStatus }) => <Badge tone={WO_STAGE[status][1]}>{WO_STAGE[status][0]}</Badge>;

function StepBadge({ op, prev }: { op: WorkOrderOperation; prev?: WorkOrderOperation }) {
  const map: Record<StepStatus, [string, Tone, string?]> = {
    AWAITING_MATERIAL: ['Awaiting material', 'warn'],
    BLOCKED: [prev ? `Waiting for ${prev.code}` : 'Waiting', 'neutral', '⏸'],
    READY: ['Ready', 'info', '▶'],
    AT_VENDOR: ['At job worker', 'info', '⇢'],
    DONE: ['Done', 'good'],
  };
  const [label, tone, icon] = map[op.status];
  return <Badge tone={tone} icon={icon}>{label}</Badge>;
}

const n = (s: string | number) => Number(s);
const pcs = (s: string | number) => `${qty(s)} pcs`;
const round3 = (x: number) => String(Math.round(x * 1000) / 1000);

function Meter({ value, max, pending = 0 }: { value: number; max: number; pending?: number }) {
  const pct = (x: number) => `${Math.min(100, max > 0 ? (x / max) * 100 : 0)}%`;
  return (
    <div className="meter" role="img" aria-label={`${qty(value)} of ${qty(max)}`}>
      <span style={{ width: pct(value) }} />
      {pending > 0 && <span className="pending" style={{ width: pct(pending) }} />}
    </div>
  );
}

/** The material balance and scrap report need a server that knows about them: its settings carry a tolerance. */
function useBalanceSupport() {
  const s = useLoad((a) => a.productionSettings(), []);
  return { supported: s.data ? s.data.scrapTolerance !== undefined : false, tolerance: s.data?.scrapTolerance ?? '5' };
}

const BALANCE: Record<BalanceState, [string, Tone]> = {
  NOT_CHECKED: ['Not checked', 'neutral'], NOTHING_YET: ['Nothing to check yet', 'neutral'], OK: ['Within limit', 'good'],
  OVER_TOLERANCE: ['Over the limit', 'warn'], OVER_ISSUED: ['More than issued', 'bad'],
};
const BalanceBadge = ({ b }: { b: MaterialBalance }) => <Badge tone={BALANCE[b.state][1]}>{BALANCE[b.state][0]}</Badge>;

/** Shown only on the in-browser demo: on the live API, production is stored by the backend. */
function DemoOnlyNote() {
  const { backend } = useSession();
  if (backend.mode !== 'demo') return null;
  return <p className="note small">Demo data: production entries here are kept in this browser only.</p>;
}

// ─── Main page: work orders, bills of materials, settings ───

export default function ProductionPage() {
  const { can, user } = useSession();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const balance = useBalanceSupport();
  const tab = (['orders', 'boms', 'scrap', 'settings'] as const).find((t) => t === params.get('tab')) ?? 'orders';
  return (
    <>
      <PageHeader title="Production" sub="Make parts from raw material: a bill of materials says what one piece needs and its steps; a work order makes the pieces, step by step, into stock.">
        {tab === 'orders' && (can.manageProduction ? <button className="btn primary" onClick={() => setParams({ new: '1' })}>+ New work order</button> : <Locked what="Managers and admins create work orders" />)}
        {tab === 'boms' && (can.manageProduction ? <button className="btn primary" onClick={() => setParams({ tab: 'boms', new: '1' })}>+ New bill of materials</button> : <Locked what="Managers and admins edit these" />)}
      </PageHeader>
      <DemoOnlyNote />
      <Tabs value={tab} onChange={(t) => setParams(t === 'orders' ? {} : { tab: t })}
        tabs={[
          { key: 'orders', label: 'Work orders' }, { key: 'boms', label: 'Bills of materials' },
          ...(balance.supported ? [{ key: 'scrap' as const, label: 'Scrap report' }] : []),
          ...(user?.role === 'ADMIN' ? [{ key: 'settings' as const, label: 'Settings' }] : []),
        ]} />
      {tab === 'orders' && <WorkOrderList />}
      {tab === 'boms' && <BomList />}
      {tab === 'scrap' && balance.supported && <ScrapReportTab />}
      {tab === 'settings' && <SettingsCard />}
      {tab === 'orders' && params.get('new') === '1' && <WorkOrderForm onClose={() => setParams({})} onSaved={(w) => navigate(`/production/${w.id}`)} />}
    </>
  );
}

function WorkOrderList() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [status, setStatus] = useState<WorkOrderStatus | ''>('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const list = useLoad((a) => a.workOrders({ search: q || undefined, status: status || undefined, page, pageSize: 20 }), [q, status, page]);
  return (
    <ApiTable
      page={list.data} loading={list.loading} error={list.error} rowKey={(w) => w.id} onPage={setPage}
      onRow={(w) => navigate(`/production/${w.id}`)} empty={q || status ? 'Nothing matches.' : 'No work orders yet.'}
      tools={<>
        <input className="search" placeholder="Search number, part or buyer…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search" />
        <select value={status} onChange={(e) => { setStatus(e.target.value as WorkOrderStatus | ''); setPage(1); }} aria-label="Status">
          <option value="">Any status</option>
          {WORK_ORDER_STATUSES.map((s) => <option key={s} value={s}>{WO_STAGE[s][0]}</option>)}
        </select>
      </>}
      columns={[
        { key: 'n', label: 'Number', render: (w) => <Link className="link mono" to={`/production/${w.id}`} onClick={(e) => e.stopPropagation()}>{w.number}</Link> },
        { key: 'p', label: 'Part', render: (w) => <><span className="mono">{w.product.sku}</span> <span className="muted small">{w.product.name}</span></> },
        { key: 'q', label: 'Quantity', align: 'right', render: (w) => pcs(w.quantity) },
        { key: 'm', label: 'Made', render: (w) => <div style={{ minWidth: 120 }}><Meter value={n(w.produced)} max={n(w.quantity)} pending={n(w.pending.good)} /><span className="muted small">{qty(w.produced)} good{n(w.rejected) ? ` · ${qty(w.rejected)} rejected` : ''}</span></div> },
        { key: 'd', label: 'Due', render: (w) => <span className={w.dueDate && w.dueDate < new Date().toISOString().slice(0, 10) && !['COMPLETED', 'CLOSED', 'CANCELLED'].includes(w.status) ? 'text-bad' : ''}>{fmtDate(w.dueDate)}</span> },
        { key: 'o', label: 'For', render: (w) => (w.salesOrder ? <span>{w.salesOrder.number} <span className="muted small">{w.salesOrder.customer}</span></span> : <span className="muted">Stock</span>) },
        { key: 's', label: 'Status', render: (w) => <WorkOrderBadge status={w.status} /> },
      ]}
    />
  );
}

function WorkOrderForm({ onClose, onSaved }: { onClose: () => void; onSaved: (w: WorkOrder) => void }) {
  const { api, notify } = useSession();
  const boms = useLoad((a) => all<Bom>((p) => a.boms({ ...p, isActive: true })), []);
  const stock = useLoad((a) => all((p) => a.stock(p)), []);
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const bom = boms.data?.find((b) => b.product.id === productId);
  const inStore = (pid: string, wid: string) => n(stock.data?.find((s) => s.product.id === pid && s.warehouse.id === wid)?.quantity ?? 0);
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.createWorkOrder({ productId, quantity, dueDate: dueDate || null, notes: notes.trim() || null }),
    (w) => { notify(`Created ${w.number}`); onSaved(w); },
  );
  return (
    <Modal title="New work order" onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorNote error={boms.error} />
        <Field label="Part to make *" error={fe.productId} hint="Only parts with an active bill of materials">
          <select value={productId} onChange={(e) => setProductId(e.target.value)} required autoFocus>
            <option value="">Select a part…</option>
            {boms.data?.map((b) => <option key={b.id} value={b.product.id}>{b.product.sku} · {b.product.name}</option>)}
          </select>
        </Field>
        <div className="grid-2">
          <Field label="Quantity (pcs) *" error={fe.quantity}><input type="number" min="0" step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} required /></Field>
          <Field label="Due date" error={fe.dueDate}><input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
        </div>
        {bom && (
          <div className="note small">
            <strong>{bom.code}</strong>: {bom.operations.length ? bom.operations.map((o) => o.code + ' ' + o.name).join(' → ') : 'no steps'}.
            {n(quantity) > 0 && <ul className="plain">
              {bom.materials.map((m) => {
                const need = n(m.quantity) * n(quantity);
                const have = inStore(m.product.id, bom.rmWarehouse.id);
                return <li key={m.product.id} className={need > have ? 'text-bad' : ''}>Needs {qty(round3(need))} {m.product.unit} {m.product.sku}; {qty(have)} in {bom.rmWarehouse.code}{need > have ? `: short by ${qty(round3(need - have))}` : ''}</li>;
              })}
            </ul>}
          </div>
        )}
        <Field label="Notes (optional)" error={fe.notes}><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Create draft'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Bills of materials ───

function BomList() {
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [old, setOld] = useState(false);
  const [viewing, setViewing] = useState<Bom | null>(null);
  const [editing, setEditing] = useState<{ bom: Bom; mode: 'edit' | 'revise' } | null>(null);
  const q = useDebounced(search);
  const list = useLoad((a) => a.boms({ search: q || undefined, isActive: old ? undefined : true, pageSize: 100 }), [q, old]);
  const allBoms = useAllBoms();
  const boms = allBoms.data ?? [];
  const close = () => { setEditing(null); if (params.get('new')) setParams({ tab: 'boms' }); };
  return (
    <>
      <ApiTable
        page={list.data} loading={list.loading} error={list.error} rowKey={(b) => b.id}
        onRow={setViewing} empty={q ? 'Nothing matches.' : 'No bills of materials yet.'}
        tools={<>
          <input className="search" placeholder="Search part or code…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
          <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={old} onChange={(e) => setOld(e.target.checked)} /> Show old revisions</label>
        </>}
        columns={[
          { key: 'c', label: 'Code', render: (b) => <span className="mono" style={{ whiteSpace: 'nowrap' }}>{b.code}<RevBadge bom={b} boms={boms} /></span> },
          { key: 'p', label: 'Part', render: (b) => <><ProductLink p={b.product} /> <LevelsBadge bom={b} boms={boms} />{b.notes && <div className="muted small">{b.notes}</div>}</> },
          { key: 'm', label: 'Per piece', render: (b) => { const idx = indexBoms(boms); return <>{b.materials.map((m) => <div key={m.product.id} style={{ whiteSpace: 'nowrap' }}>{qty(m.quantity)} {m.product.unit} <span className="mono">{m.product.sku}</span>{idx.has(m.product.id) && <span className="muted small"> · made</span>}</div>)}{b.scrap && <div className="muted small">scrap {qty(b.scrap.quantity)} {b.scrap.product.unit}</div>}{b.netWeight && <div className="muted small">finished {qty(b.netWeight)} {b.scrap?.product.unit ?? ''}</div>}</>; } },
          { key: 'o', label: 'Steps', render: (b) => <div className="op-chain">{b.operations.map((o) => <span key={o.id} className={o.outside ? 'op outside' : 'op'} title={o.outside ? `Job work: ${o.jobWorker}` : o.workstation ?? ''}>{o.code} {o.name}</span>)}{!b.operations.length && <span className="muted">None</span>}</div> },
          { key: 's', label: 'Stores', render: (b) => <span className="small">{b.rmWarehouse.code} → {b.fgWarehouse.code}<span className="muted"> · rejects {b.rejectWarehouse.code}</span></span> },
          { key: 'a', label: 'Status', render: (b) => <Badge tone={b.isActive ? 'good' : 'neutral'}>{b.isActive ? 'Active' : 'Old'}</Badge> },
        ]}
      />
      {viewing && !editing && <BomView bom={viewing} boms={boms.length ? boms : [viewing]} onClose={() => setViewing(null)}
        onEdit={can.manageProduction ? () => setEditing({ bom: viewing, mode: 'edit' }) : undefined}
        onRevise={can.manageProduction ? () => setEditing({ bom: viewing, mode: 'revise' }) : undefined} />}
      {(editing || params.get('new') === '1') && <BomForm bom={editing?.bom} revise={editing?.mode === 'revise'} boms={boms} onClose={close}
        onSaved={() => { close(); setViewing(null); list.reload(); allBoms.reload(); }} />}
    </>
  );
}

interface DraftStep { id?: string; name: string; workstation: string; minutes: string; outside: boolean; jobWorker: string }

function BomForm({ bom, revise = false, boms, onClose, onSaved }: { bom?: Bom; revise?: boolean; boms: Bom[]; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const cat = useCatalog();
  const products = (cat.data?.products ?? []).filter((p) => p.isActive);
  const warehouses = (cat.data?.warehouses ?? []).filter((w) => w.isActive);
  const unitOf = (id: string) => products.find((p) => p.id === id)?.unit ?? '';
  const main = warehouses.find((w) => w.code === 'MAIN')?.id ?? warehouses[0]?.id ?? '';
  const [productId, setProductId] = useState(bom?.product.id ?? '');
  const [materials, setMaterials] = useState(bom ? bom.materials.map((m) => ({ productId: m.product.id, quantity: m.quantity })) : [{ productId: '', quantity: '' }]);
  const [scrapProductId, setScrapProductId] = useState(bom?.scrap?.product.id ?? '');
  const [scrapQuantity, setScrapQuantity] = useState(bom?.scrap?.quantity ?? '');
  const balance = useBalanceSupport();
  const [netWeight, setNetWeight] = useState(bom?.netWeight ?? '');
  const [tolerance, setTolerance] = useState(bom?.tolerance ?? '');
  const [steps, setSteps] = useState<DraftStep[]>(bom
    ? bom.operations.map((o) => ({ id: o.id, name: o.name, workstation: o.workstation ?? '', minutes: o.minutes ?? '', outside: o.outside, jobWorker: o.jobWorker ?? '' }))
    : [{ name: '', workstation: '', minutes: '', outside: false, jobWorker: '' }]);
  const [rm, setRm] = useState(bom?.rmWarehouse.id ?? '');
  const [fg, setFg] = useState(bom?.fgWarehouse.id ?? '');
  const [rej, setRej] = useState(bom?.rejectWarehouse.id ?? '');
  const [notes, setNotes] = useState(bom?.notes ?? '');
  const [active, setActive] = useState(bom?.isActive ?? true);
  const [why, setWhy] = useState('');
  const made = indexBoms(boms);
  const skuOf = (id: string) => products.find((p) => p.id === id)?.sku ?? boms.find((b) => b.product.id === id)?.product.sku ?? '?';
  const picked = materials.map((m) => m.productId).filter(Boolean);
  const loop = productId ? findLoop(boms, productId, picked, skuOf, revise ? undefined : bom?.id) : null;
  const nextRev = bom ? (() => { const r = revisions(boms).get(bom.id); const count = boms.filter((b) => b.product.id === bom.product.id).length; return r ? String.fromCharCode(65 + count) : 'B'; })() : '';
  const rejDefault = warehouses.find((w) => w.code === 'REJ')?.id ?? main;
  const setStep = (i: number, patch: Partial<DraftStep>) => setSteps(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const moveStep = (i: number, d: -1 | 1) => { const next = [...steps]; [next[i], next[i + d]] = [next[i + d], next[i]]; setSteps(next); };
  const { busy, submit, fieldErrors: fe, general } = useSubmit(async () => {
    const body: BomInput = {
      productId,
      materials: materials.filter((m) => m.productId || m.quantity),
      scrapProductId: scrapProductId || null,
      scrapQuantity: scrapProductId ? scrapQuantity || null : null,
      ...(balance.supported ? { netWeight: scrapProductId ? netWeight || null : null, tolerance: tolerance || null } : {}),
      operations: steps.filter((s) => s.name.trim() || s.workstation.trim()).map((s) => ({
        ...(s.id ? { id: s.id } : {}), name: s.name.trim(), workstation: s.workstation.trim() || null, minutes: s.minutes || null, outside: s.outside, jobWorker: s.outside ? s.jobWorker.trim() || null : null,
      })),
      rmWarehouseId: rm || main, fgWarehouseId: fg || main, rejectWarehouseId: rej || rejDefault,
      notes: notes.trim() || null, isActive: active,
    };
    if (loop) throw new Error(`${loop.join(' → ')}: a part can’t contain itself`);
    if (revise && bom) {
      // A revision is a new BOM; the old one is kept, inactive, for the work orders made with it.
      const reason = why.trim();
      if (!reason) throw new Error('Say what changed in this revision');
      const note = `Revised from ${bom.code}: ${reason}${body.notes ? ` · ${body.notes}` : ''}`.slice(0, 1000);
      const steps = body.operations.map(({ id: _id, ...o }: { id?: string } & BomInput['operations'][number]) => o);
      const next = await api.createBom({ ...body, operations: steps, notes: note, isActive: false });
      await api.updateBom(bom.id, { isActive: false });
      try { return await api.updateBom(next.id, { isActive: true }); } catch (e) { await api.updateBom(bom.id, { isActive: true }).catch(() => undefined); throw e; }
    }
    return bom ? api.updateBom(bom.id, body) : api.createBom(body);
  }, (b) => { notify(revise ? `${b.code} is now the current revision` : bom ? `Saved ${b.code}` : `Created ${b.code}`); onSaved(); });
  const listErrors = Object.entries(fe).filter(([k]) => /^(materials|operations)\./.test(k));
  const whSelect = (value: string, set: (v: string) => void, fallback: string, label: string, err?: string[]) => (
    <Field label={label} error={err}>
      <select value={value || fallback} onChange={(e) => set(e.target.value)}>
        <WarehouseOptions warehouses={warehouses} />
      </select>
    </Field>
  );
  return (
    <Modal title={revise && bom ? `Revise ${bom.code}: new Rev ${nextRev}` : bom ? `Edit ${bom.code}` : 'New bill of materials'} onClose={onClose} wide>
      <form onSubmit={submit}>
        <ErrorNote error={cat.error} />
        {revise && bom && <>
          <p className="note small">The new revision is used for new work orders. {bom.code} is kept as an old revision, and work orders already made with it don’t change.</p>
          <Field label="What changes in this revision *" hint="e.g. Drawing rev 3: blank 0.40 kg"><input value={why} onChange={(e) => setWhy(e.target.value)} required autoFocus /></Field>
        </>}
        <Field label="Part this makes *" error={fe.productId} hint="The finished part, in pieces">
          <select value={productId} onChange={(e) => setProductId(e.target.value)} required autoFocus={!bom} disabled={revise}>
            <option value="">Select a part…</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
          </select>
        </Field>

        <h4 className="form-section">Raw material for one piece</h4>
        <div className="lines">
          <table>
            <thead><tr><th>Material</th><th className="num">Per piece</th><th /></tr></thead>
            <tbody>
              {materials.map((m, i) => (
                <tr key={i}>
                  <td><select value={m.productId} onChange={(e) => setMaterials(materials.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))} aria-label={`Material ${i + 1}`}>
                    <option value="">Select a material…</option>
                    {products.filter((p) => p.id !== productId).map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}{made.has(p.id) ? ` · made in-house (${made.get(p.id)!.code})` : ''}</option>)}
                  </select></td>
                  <td className="num"><input type="number" min="0" step="any" value={m.quantity} onChange={(e) => setMaterials(materials.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} aria-label={`Quantity ${i + 1}`} /> <span className="muted small">{unitOf(m.productId)}</span></td>
                  <td>{materials.length > 1 && <button type="button" className="icon-btn" aria-label={`Remove material ${i + 1}`} onClick={() => setMaterials(materials.filter((_, j) => j !== i))}>×</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="lines-foot"><button type="button" className="btn sm" onClick={() => setMaterials([...materials, { productId: '', quantity: '' }])}>+ Add material</button></div>
        </div>
        {fe.materials && <div className="note bad">{fe.materials[0]}</div>}
        {loop && <div className="note bad">{loop.join(' → ')}: a part can’t contain itself. Take {skuOf(picked.find((id) => loop.includes(skuOf(id))) ?? '')} out, or change its own bill of materials.</div>}
        {!loop && picked.some((id) => made.has(id)) && <p className="muted small">Parts marked “made in-house” have their own bill of materials, so this is an assembly: its work orders can make those parts first.</p>}
        <div className="grid-2">
          <Field label="Scrap item (optional)" error={fe.scrapProductId} hint="e.g. steel offcuts, sold by weight">
            <select value={scrapProductId} onChange={(e) => setScrapProductId(e.target.value)}>
              <option value="">No scrap tracked</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
            </select>
          </Field>
          <Field label={`Expected scrap per piece${scrapProductId ? ` (${unitOf(scrapProductId)})` : ''}`} error={fe.scrapQuantity}>
            <input type="number" min="0" step="any" value={scrapQuantity} onChange={(e) => setScrapQuantity(e.target.value)} disabled={!scrapProductId} />
          </Field>
        </div>
        {balance.supported && <>
          <div className="grid-2">
            <Field label={`Finished weight per piece${scrapProductId ? ` (${unitOf(scrapProductId)})` : ''}`} error={fe.netWeight} hint="Weigh one good part. Turns on the material balance check">
              <input type="number" min="0" step="any" value={netWeight} onChange={(e) => setNetWeight(e.target.value)} disabled={!scrapProductId} />
            </Field>
            <Field label="Allowed gap (%)" error={fe.tolerance} hint={`Material not accounted for, before a work order needs a reason to close. Empty: company’s ${balance.tolerance}%`}>
              <input type="number" min="0" max="50" step="0.1" value={tolerance} onChange={(e) => setTolerance(e.target.value)} placeholder={balance.tolerance} disabled={!scrapProductId} />
            </Field>
          </div>
          <BalancePreview materials={materials} unitOf={unitOf} scrapUnit={unitOf(scrapProductId)} scrap={scrapQuantity} net={netWeight} />
        </>}

        <h4 className="form-section">Steps (routing)</h4>
        <div className="lines">
          <table>
            <thead><tr><th>Step</th><th>Name</th><th>Machine / workstation</th><th className="num">Min / pc</th><th>Job work</th><th /></tr></thead>
            <tbody>
              {steps.map((s, i) => (
                <tr key={i}>
                  <td className="mono">OP{(i + 1) * 10}</td>
                  <td><input value={s.name} onChange={(e) => setStep(i, { name: e.target.value })} placeholder="e.g. Blanking" aria-label={`Step ${i + 1} name`} /></td>
                  <td>{s.outside
                    ? <input value={s.jobWorker} onChange={(e) => setStep(i, { jobWorker: e.target.value })} placeholder="Job worker’s name" aria-label={`Step ${i + 1} job worker`} />
                    : <input value={s.workstation} onChange={(e) => setStep(i, { workstation: e.target.value })} placeholder="e.g. Press 100T" aria-label={`Step ${i + 1} workstation`} />}</td>
                  <td className="num"><input type="number" min="0" step="any" value={s.minutes} onChange={(e) => setStep(i, { minutes: e.target.value })} aria-label={`Step ${i + 1} minutes`} disabled={s.outside} style={{ width: 70 }} /></td>
                  <td><label className="check" style={{ margin: 0 }}><input type="checkbox" checked={s.outside} onChange={(e) => setStep(i, { outside: e.target.checked })} /> Outside</label></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className="icon-btn" disabled={i === 0} aria-label={`Move step ${i + 1} up`} onClick={() => moveStep(i, -1)}>↑</button>
                    <button type="button" className="icon-btn" disabled={i === steps.length - 1} aria-label={`Move step ${i + 1} down`} onClick={() => moveStep(i, 1)}>↓</button>
                    <button type="button" className="icon-btn" aria-label={`Remove step ${i + 1}`} onClick={() => setSteps(steps.filter((_, j) => j !== i))}>×</button>
                  </td>
                </tr>
              ))}
              {!steps.length && <tr><td colSpan={6} className="empty">No steps: the work order goes straight from material issue to the production entry.</td></tr>}
            </tbody>
          </table>
          <div className="lines-foot"><button type="button" className="btn sm" onClick={() => setSteps([...steps, { name: '', workstation: '', minutes: '', outside: false, jobWorker: '' }])}>+ Add step</button></div>
        </div>
        {listErrors.length > 0 && <div className="note bad">{listErrors.map(([k, m]) => <div key={k}>{listLabel(k)}: {m[0]}</div>)}</div>}
        <p className="muted small">Each step can only work on the pieces the step before has passed on. Tick “Outside” for job work such as plating: pieces are sent to the job worker and logged when they come back.</p>

        <h4 className="form-section">Stores</h4>
        <div className="grid-3">
          {whSelect(rm, setRm, main, 'Take raw material from', fe.rmWarehouseId)}
          {whSelect(fg, setFg, main, 'Put finished parts into', fe.fgWarehouseId)}
          {whSelect(rej, setRej, rejDefault, 'Put rejects and scrap into', fe.rejectWarehouseId)}
        </div>
        <Field label="Notes (optional)" hint="e.g. the buyer’s part name or drawing number" error={fe.notes}><input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {!revise && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (new work orders use it; one active per part)</label>}
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !!loop}>{busy ? 'Saving…' : revise ? `Make Rev ${nextRev} current` : bom ? 'Save changes' : 'Create'}</button>
        </div>
      </form>
    </Modal>
  );
}
const listLabel = (k: string) => {
  const m = /^(materials|operations)\.(\d+)\.(\w+)$/.exec(k);
  if (!m) return k;
  return m[1] === 'materials' ? `Material ${Number(m[2]) + 1}` : `OP${(Number(m[2]) + 1) * 10}, ${({ name: 'name', jobWorker: 'job worker', minutes: 'minutes', workstation: 'workstation' } as Record<string, string>)[m[3]] ?? m[3]}`;
};

/** Per piece: material in = finished weight + expected scrap + what's left over. */
function BalancePreview({ materials, unitOf, scrapUnit, scrap, net }: { materials: { productId: string; quantity: string }[]; unitOf: (id: string) => string; scrapUnit: string; scrap: string; net: string }) {
  const used = materials.filter((m) => m.productId && n(m.quantity) > 0);
  if (!scrapUnit || !n(net) || !used.length) return null;
  const other = used.filter((m) => unitOf(m.productId) !== scrapUnit);
  if (other.length) return <p className="note small">The material balance can’t be checked for this part: its material is counted in {unitOf(other[0].productId)} and scrap in {scrapUnit}.</p>;
  const total = used.reduce((a, m) => a + n(m.quantity), 0);
  const left = Math.round((total - n(net) - n(scrap || 0)) * 1000) / 1000;
  return (
    <p className={`note small${left < 0 ? ' bad' : ''}`}>
      Per piece: {qty(round3(total))} {scrapUnit} of material = {qty(net)} finished + {qty(scrap || 0)} expected scrap
      {left >= 0 ? <> + {qty(round3(left))} other loss ({qty(round3((left / total) * 100))}%)</> : <>. That’s {qty(round3(-left))} {scrapUnit} more than goes in: check the weights.</>}
    </p>
  );
}

function SettingsCard() {
  const { api, notify, fail } = useSession();
  const s = useLoad((a) => a.productionSettings(), []);
  const toggle = async (approveOutput: boolean) => {
    try { await api.updateProductionSettings({ approveOutput }); notify(approveOutput ? 'Production entries now need approval' : 'Production entries now go straight into stock'); s.reload(); } catch (e) { fail(e); }
  };
  const [tolerance, setTolerance] = useState<string | null>(null);
  const saveTolerance = async () => {
    try { await api.updateProductionSettings({ scrapTolerance: tolerance ?? '5' }); notify(`Allowed material gap set to ${tolerance}%`); setTolerance(null); s.reload(); } catch (e) { fail(e); }
  };
  return (
    <Card title="Production settings">
      <ErrorNote error={s.error} />
      {s.data && <>
        <label className="check"><input type="checkbox" checked={s.data.approveOutput} onChange={(e) => toggle(e.target.checked)} /> Production entries need a manager’s or admin’s approval before stock moves</label>
        <p className="muted small">When on, an employee’s production entry waits; good parts, rejects and scrap go into stock once a manager or admin approves it. Entries made by managers and admins go straight in.</p>
        {s.data.scrapTolerance !== undefined && (
          <Field label="Allowed material gap (%)" hint="For parts whose bill of materials has no limit of its own. Material for the pieces made, minus their finished weight and scrap: above this, a work order needs a reason to close">
            <div className="row">
              <input type="number" min="0" max="50" step="0.1" value={tolerance ?? s.data.scrapTolerance} onChange={(e) => setTolerance(e.target.value)} style={{ width: 100 }} />
              {tolerance !== null && tolerance !== s.data.scrapTolerance && <button type="button" className="btn sm primary" onClick={saveTolerance}>Save</button>}
            </div>
          </Field>
        )}
      </>}
    </Card>
  );
}

// ─── Scrap report ───

const Stat = ({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) => (
  <div className="stat"><div className="stat-label">{label}</div><div className={`stat-value ${tone ?? ''}`}>{value}</div></div>
);

function ScrapReportTab() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const r = useLoad((a) => a.scrapReport(month), [month]);
  const rows = r.data?.rows ?? [];
  const units = new Set(rows.map((x) => x.unit));
  const u = units.size === 1 ? ` ${rows[0].unit}` : '';
  const sign = (x: string) => `${n(x) > 0 ? '+' : ''}${qty(x)}`;
  return (
    <Card title="Scrap report" action={<input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" />}>
      <ErrorNote error={r.error} />
      {r.data && <>
        <div className="stats">
          <Stat label="Expected scrap" value={`${qty(r.data.totals.expected)}${u}`} />
          <Stat label="Actual scrap" value={`${qty(r.data.totals.actual)}${u}`} />
          <Stat label="Difference" value={`${sign(r.data.totals.difference)}${u}`} tone={n(r.data.totals.difference) > 0 ? 'text-bad' : ''} />
          <Stat label="Work orders to check" value={r.data.flagged} tone={r.data.flagged ? 'text-bad' : 'text-good'} />
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Work order</th><th>Part</th><th className="num">Pieces</th><th className="num">Expected</th><th className="num">Actual</th><th className="num">Difference</th><th>Material balance (whole work order)</th></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.workOrder.id}>
                  <td style={{ whiteSpace: 'nowrap' }}><Link className="link mono" to={`/production/${x.workOrder.id}`}>{x.workOrder.number}</Link> <WorkOrderBadge status={x.workOrder.status} /></td>
                  <td><span className="mono">{x.product.sku}</span> <span className="muted small">{x.product.name}</span></td>
                  <td className="num">{qty(x.pieces)}</td>
                  <td className="num">{qty(x.expected)} {x.unit}</td>
                  <td className="num">{qty(x.actual)} {x.unit}</td>
                  <td className={`num ${n(x.difference) > 0 ? 'text-bad' : ''}`}>{sign(x.difference)}</td>
                  <td><BalanceBadge b={x.balance} /> <span className="muted small">{x.balance.state === 'NOT_CHECKED' ? x.balance.reason : `${qty(x.balance.unaccounted)} ${x.balance.unit} unaccounted (${x.balance.unaccountedPct}%, limit ${x.balance.tolerance}%)`}</span></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={7} className="empty">No approved production entries with scrap in this month.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="muted small">Expected is the bill of materials’ scrap per piece × the pieces made. The material balance compares the material used for the pieces made with their finished weight plus scrap.</p>
      </>}
    </Card>
  );
}

function BalanceCard({ wo }: { wo: WorkOrder }) {
  const b = wo.balance;
  if (!b) return null;
  const bad = b.state === 'OVER_TOLERANCE' || b.state === 'OVER_ISSUED';
  return (
    <Card title="Material balance" action={<BalanceBadge b={b} />}>
      {b.state === 'NOT_CHECKED' ? <p className="muted small">{b.reason}.</p> : (
        <>
          <dl className="kv-grid">
            <dt>Issued</dt><dd>{qty(b.issued)} {b.unit}{n(b.inProcess) > 0 && <span className="muted small"> · {qty(b.inProcess)} still in process</span>}</dd>
            <dt>Used for {pcs(b.pieces)}</dt><dd><strong>{qty(b.used)} {b.unit}</strong></dd>
            <dt>Finished weight</dt><dd>{qty(b.parts)} {b.unit} <span className="muted small">{pcs(b.pieces)} × {qty(wo.netWeight ?? 0)}</span></dd>
            <dt>Scrap</dt><dd>{qty(b.scrap)} {b.unit}</dd>
            <dt>Not accounted for</dt><dd className={bad ? 'text-bad' : ''}>{qty(b.unaccounted)} {b.unit} ({b.unaccountedPct}%) <span className="muted small">limit {b.tolerance}%</span></dd>
          </dl>
          {b.state === 'OVER_TOLERANCE' && <p className="note small">More material is missing than allowed: check the scrap weight and the rejects. Closing this work order needs a reason.</p>}
          {b.state === 'OVER_ISSUED' && <p className="note bad small">Parts and scrap weigh more than the material issued: an entry is wrong.</p>}
        </>
      )}
    </Card>
  );
}

// ─── One work order ───

type Open = '' | 'release' | 'issue' | 'output' | 'return' | 'close' | 'cancel' | { log: WorkOrderOperation } | { send: WorkOrderOperation } | { decide: 'approve' | 'reject'; entry: string };

export function WorkOrderDetail() {
  const { id } = useParams();
  const { can } = useSession();
  const w = useLoad((a) => a.workOrder(id!), [id]);
  const [open, setOpen] = useState<Open>('');
  const done = () => { setOpen(''); w.reload(); };
  const back = <Link className="link small" to="/production">← All work orders</Link>;
  if (w.error && !w.data) return <>{back}<ErrorNote error={w.error} /></>;
  if (!w.data) return <p className="muted">Loading…</p>;
  const wo = w.data;
  const s = wo.status;
  const ops = wo.operations;
  const last = ops.at(-1);
  const pending = wo.outputs.filter((e) => e.status === 'PENDING');
  const btn = (label: string, to: Open, primary = true) => <button type="button" className={primary ? 'btn primary' : 'btn'} onClick={() => setOpen(to)}>{label}</button>;
  const short = wo.materials.filter((m) => n(m.short) > 0);

  // The one thing to do next.
  let next: ReactNode = null;
  if (s === 'DRAFT') next = can.manageProduction ? <>Check the material below, then release it to the shop floor. {btn('Release', 'release')}</> : <>A manager or admin releases it to the shop floor next.</>;
  else if (s === 'RELEASED') next = <>Issue raw material from {wo.rmWarehouse.name} to start.{short.length > 0 && <span className="text-bad"> Not enough {short.map((m) => m.product.sku).join(', ')} for every piece: issue what the store covers.</span>} {btn('Issue material', 'issue')}</>;
  else if (s === 'IN_PROGRESS') {
    const ready = ops.find((o) => n(o.canLog) > 0 || n(o.canSend) > 0);
    if (pending.length && can.manageProduction) next = <>Production entry {pending[0].number} is waiting for your approval. {btn('Approve', { decide: 'approve', entry: pending[0].id })} {btn('Reject', { decide: 'reject', entry: pending[0].id }, false)}</>;
    else if (n(wo.outputLeft) > 0) next = <>{pcs(wo.outputLeft)} {last ? `have passed ${last.code}` : 'are ready'}: record them as a production entry. {btn('Record production', 'output')}</>;
    else if (ready) next = <>{ready.code} {ready.name} is ready: {ready.outside && n(ready.canSend) > 0 ? `${pcs(ready.canSend)} to send to ${ready.jobWorker}` : `${pcs(ready.canLog)} to log`}. {ready.outside && n(ready.canSend) > 0 ? btn(`Send ${ready.code}`, { send: ready }) : btn(`Log ${ready.code}`, { log: ready })}</>;
    else if (pending.length) next = <>Waiting for a manager or admin to approve {pending[0].number}.</>;
    else if (n(wo.toIssue) > 0) next = <>Every issued piece is through. Material for {pcs(wo.toIssue)} is still to issue. {btn('Issue material', 'issue')}</>;
  } else if (s === 'COMPLETED') next = can.manageProduction ? <>Every piece is accounted for.{wo.balance?.state === 'OVER_TOLERANCE' && <span className="text-bad"> {qty(wo.balance.unaccounted)} {wo.balance.unit} of material isn’t accounted for: check it, and give the reason when closing.</span>} Close the work order. {btn('Close', 'close')}</> : <>Every piece is accounted for. A manager or admin closes it.</>;
  else if (s === 'CLOSED') next = <>Closed. Nothing left to do.</>;
  else next = <>Cancelled. Nothing left to do.</>;

  const stepsDone = { DRAFT: 1, RELEASED: 2, IN_PROGRESS: 2, COMPLETED: 4, CLOSED: 5, CANCELLED: 1 }[s];
  const bar = ['Draft', 'Released', 'In production', 'Completed', 'Closed'];

  return (
    <>
      {back}
      <PageHeader title={`Work order ${wo.number}`} sub={<>{wo.product.sku} · {wo.product.name} · {pcs(wo.quantity)}{wo.dueDate ? ` · due ${fmtDate(wo.dueDate)}` : ''}</>}>
        <WorkOrderBadge status={s} />
        {s === 'IN_PROGRESS' && n(wo.toIssue) > 0 && btn('Issue material', 'issue', false)}
        {(s === 'IN_PROGRESS' || s === 'COMPLETED') && n(wo.returnable) > 0 && btn('Return material', 'return', false)}
        {s === 'IN_PROGRESS' && (n(wo.outputLeft) > 0 || (n(wo.rejectsLeft) > 0 && ops.every((o) => o.status === 'DONE'))) && btn('Record production', 'output', false)}
        {can.manageProduction && s === 'IN_PROGRESS' && btn('Close', 'close', false)}
        {can.manageProduction && (s === 'DRAFT' || s === 'RELEASED') && btn('Cancel', 'cancel', false)}
      </PageHeader>
      <DemoOnlyNote />
      <ol className="steps" aria-label="Progress">
        {bar.map((label, i) => (
          <li key={label} className={s === 'CANCELLED' && i === 1 ? 'failed' : i < stepsDone ? 'done' : i === stepsDone ? 'current' : ''}>
            <span className="dot">{s === 'CANCELLED' && i === 1 ? '✕' : i < stepsDone ? '✓' : i + 1}</span>{s === 'CANCELLED' && i === 1 ? 'Cancelled' : label}
          </li>
        ))}
      </ol>
      {next && <div className="note next-step">{next}</div>}

      <div className="grid-2-1">
        <div className="col">
          <Card title="Steps">
            <div className="table-scroll">
              <table>
                <thead><tr><th>Step</th><th>Where</th><th className="num">Reached</th><th className="num">Good</th><th className="num">Rejected</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {ops.map((o, i) => (
                    <tr key={o.id}>
                      <td><span className="mono">{o.code}</span> <strong>{o.name}</strong></td>
                      <td className="small" style={{ minWidth: 150 }}>{o.outside ? <>Job work: {o.jobWorker}{n(o.sent) > 0 && <div className="muted">{qty(o.sent)} sent, {qty(round3(n(o.sent) - n(o.good) - n(o.rejected)))} out now</div>}</> : o.workstation ?? <span className="muted">—</span>}</td>
                      <td className="num">{qty(o.input)}</td>
                      <td className="num"><span className="text-good">{qty(o.good)}</span><Meter value={n(o.good)} max={n(wo.quantity)} /></td>
                      <td className={`num ${n(o.rejected) ? 'text-bad' : 'muted'}`}>{qty(o.rejected)}</td>
                      <td><StepBadge op={o} prev={ops[i - 1]} /></td>
                      <td style={{ whiteSpace: 'nowrap' }}>{s === 'IN_PROGRESS' && <>
                        {o.outside && n(o.canSend) > 0 && <button type="button" className="btn sm" onClick={() => setOpen({ send: o })}>Send</button>}{' '}
                        {n(o.canLog) > 0 && <button type="button" className="btn sm" onClick={() => setOpen({ log: o })}>{o.outside ? 'Receive' : 'Log'}</button>}
                      </>}</td>
                    </tr>
                  ))}
                  {!ops.length && <tr><td colSpan={7} className="empty">This part has no steps: record production straight after issuing material.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>

          <SubPartsCard wo={wo} onMade={() => w.reload()} />

          <Card title="Production entries">
            {wo.outputs.length ? (
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Entry</th><th className="num">Good</th><th className="num">Rejected</th><th className="num">Scrap</th><th>Status</th><th>By</th><th /></tr></thead>
                  <tbody>
                    {wo.outputs.map((e) => (
                      <tr key={e.id}>
                        <td className="mono">{e.number}</td>
                        <td className="num">{qty(e.good)}</td>
                        <td className="num">{qty(e.rejected)}</td>
                        <td className="num">{n(e.scrap) ? `${qty(e.scrap)} ${wo.scrapProduct?.unit ?? ''}` : '—'}</td>
                        <td>{e.status === 'PENDING' ? <Badge tone="warn">Waiting for approval</Badge> : e.status === 'APPROVED' ? <Badge tone="good">In stock</Badge> : <Badge tone="bad">Rejected</Badge>}
                          {e.decisionNote && <div className="muted small">{e.decisionNote}</div>}</td>
                        <td className="small">{e.by}<div className="muted">{fmtDateTime(e.at)}{e.decidedBy ? ` · ${e.status === 'APPROVED' ? 'approved' : 'rejected'} by ${e.decidedBy}` : ''}</div></td>
                        <td style={{ whiteSpace: 'nowrap' }}>{e.status === 'PENDING' && can.manageProduction && <>
                          <button type="button" className="btn sm" onClick={() => setOpen({ decide: 'approve', entry: e.id })}>Approve</button>{' '}
                          <button type="button" className="btn sm ghost" onClick={() => setOpen({ decide: 'reject', entry: e.id })}>Reject</button>
                        </>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="muted small">None yet. A production entry puts good parts into {wo.fgWarehouse.name}, and rejects and scrap into {wo.rejectWarehouse.name}.</p>}
          </Card>
        </div>

        <div className="col">
          <Card title="Summary">
            <dl className="kv-grid">
              <dt>Part</dt><dd><ProductLink p={wo.product} /></dd>
              <dt>To make</dt><dd><strong>{pcs(wo.quantity)}</strong></dd>
              <dt>Made</dt><dd><span className="text-good">{pcs(wo.produced)}</span>{n(wo.rejected) > 0 && <span className="text-bad"> · {qty(wo.rejected)} rejected</span>}{n(wo.pending.good) > 0 && <span className="text-warn"> · {qty(wo.pending.good)} waiting</span>}
                <Meter value={n(wo.produced)} max={n(wo.quantity)} pending={n(wo.pending.good)} /></dd>
              {n(wo.rejectsLeft) > 0 && <><dt>Rejects to post</dt><dd className="text-bad">{pcs(wo.rejectsLeft)} <span className="muted small">rejected at the steps; they go to {wo.rejectWarehouse.code} with the next production entry</span></dd></>}
              <dt>Material for</dt><dd>{pcs(wo.issued)} issued{n(wo.toIssue) > 0 && <span className="muted"> · {qty(wo.toIssue)} to go</span>}</dd>
              <ParentLink wo={wo} />
              <dt>For</dt><dd>{wo.salesOrder ? <Link className="link" to={`/sales/${wo.salesOrder.id}`}>{wo.salesOrder.number} · {wo.salesOrder.customer}</Link> : 'Stock'}</dd>
              <dt>Recipe</dt><dd><Link className="link mono" to="/production?tab=boms">{wo.bom.code}</Link></dd>
              <dt>Stores</dt><dd className="small">Material from {wo.rmWarehouse.code} · parts to {wo.fgWarehouse.code} · rejects to {wo.rejectWarehouse.code}</dd>
            </dl>
            {wo.notes && <p className="muted small">Note: {wo.notes}</p>}
          </Card>
          <Card title="Material">
            <div className="table-scroll">
              <table>
                <thead><tr><th>Item</th><th className="num">Needed</th><th className="num">Issued</th><th className="num">In {wo.rmWarehouse.code}</th></tr></thead>
                <tbody>
                  {wo.materials.map((m) => (
                    <tr key={m.product.id}>
                      <td><span className="mono">{m.product.sku}</span><div className="muted small">{qty(m.perPiece)} {m.product.unit} a piece</div></td>
                      <td className="num">{qty(m.required)} {m.product.unit}</td>
                      <td className="num">{qty(m.issued)}</td>
                      <td className={`num ${n(m.short) > 0 ? 'text-bad' : ''}`}>{qty(m.available)}{n(m.short) > 0 && <div className="small">short {qty(m.short)}</div>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {short.length > 0 && !['CLOSED', 'CANCELLED', 'COMPLETED'].includes(s) && <p className="small"><Link className="link" to="/purchase?new=1">Raise a purchase order</Link> or transfer stock to {wo.rmWarehouse.name}.</p>}
          </Card>
          <BalanceCard wo={wo} />
          <Card title="History">
            <ul className="history">
              {[...wo.history].reverse().map((h, i) => (
                <li key={i}><strong>{h.action}</strong>{h.note && <div className="muted small">{h.note}</div>}<div className="muted small">{h.by} · {fmtDateTime(h.at)}</div></li>
              ))}
            </ul>
            {n(wo.issued) > 0 && <Link className="link small" to={`/movements?productId=${wo.materials[0]?.product.id ?? wo.product.id}`}>See the stock entries</Link>}
          </Card>
        </div>
      </div>

      {open === 'issue' && <IssueForm wo={wo} onClose={() => setOpen('')} onSaved={done} />}
      {open === 'return' && <PiecesForm wo={wo} action="return" onClose={() => setOpen('')} onSaved={done} />}
      {open === 'output' && <OutputForm wo={wo} onClose={() => setOpen('')} onSaved={done} />}
      {typeof open === 'object' && 'log' in open && <LogForm wo={wo} op={open.log} onClose={() => setOpen('')} onSaved={done} />}
      {typeof open === 'object' && 'send' in open && <SendForm wo={wo} op={open.send} onClose={() => setOpen('')} onSaved={done} />}
      {(open === 'release' || open === 'close' || open === 'cancel' || (typeof open === 'object' && 'decide' in open)) &&
        <NoteForm wo={wo} what={open} onClose={() => setOpen('')} onSaved={done} />}
    </>
  );
}

function IssueForm({ wo, onClose, onSaved }: { wo: WorkOrder; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  // How many pieces the store can cover, so the default doesn't fail.
  const covers = Math.min(n(wo.toIssue), ...wo.materials.map((m) => Math.floor(n(m.available) / n(m.perPiece))));
  const [pieces, setPieces] = useState(String(Math.max(0, covers)));
  const { busy, submit, fieldErrors: fe, general } = useSubmit(() => api.workOrderAction(wo.id, 'issue', { pieces }), (w) => { notify(`${w.number}: material issued`); onSaved(); });
  return (
    <Modal title={`Issue material: ${wo.number}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">Raw material leaves {wo.rmWarehouse.name} as “Goods out”, with {wo.number} as the reference.</p>
        <Field label="Issue material for (pcs) *" hint={`${qty(wo.toIssue)} pcs still to issue; the store covers ${qty(Math.max(0, covers))}`} error={fe.pieces}>
          <input type="number" min="0" step="any" max={wo.toIssue} value={pieces} onChange={(e) => setPieces(e.target.value)} required autoFocus />
        </Field>
        <table className="small">
          <thead><tr><th>Item</th><th className="num">Taking out</th><th className="num">In {wo.rmWarehouse.code}</th></tr></thead>
          <tbody>
            {wo.materials.map((m) => {
              const need = n(m.perPiece) * n(pieces || 0);
              return <tr key={m.product.id}><td className="mono">{m.product.sku}</td><td className={`num ${need > n(m.available) ? 'text-bad' : ''}`}>{qty(round3(need))} {m.product.unit}</td><td className="num">{qty(m.available)}</td></tr>;
            })}
          </tbody>
        </table>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || n(pieces) <= 0}>{busy ? 'Saving…' : 'Issue material'}</button>
        </div>
      </form>
    </Modal>
  );
}

function PiecesForm({ wo, onClose, onSaved }: { wo: WorkOrder; action: 'return'; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [pieces, setPieces] = useState(wo.returnable);
  const { busy, submit, fieldErrors: fe, general } = useSubmit(() => api.workOrderAction(wo.id, 'return', { pieces }), (w) => { notify(`${w.number}: unused material returned`); onSaved(); });
  return (
    <Modal title={`Return material: ${wo.number}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">Material that hasn’t gone into {wo.operations[0] ? `${wo.operations[0].code} yet` : 'any piece'} goes back to {wo.rmWarehouse.name} as “Goods in”.</p>
        <Field label="Return material for (pcs) *" hint={`Unused material for up to ${pcs(wo.returnable)}`} error={fe.pieces}>
          <input type="number" min="0" step="any" max={wo.returnable} value={pieces} onChange={(e) => setPieces(e.target.value)} required autoFocus />
        </Field>
        <ul className="plain small">{wo.materials.map((m) => <li key={m.product.id}>{qty(round3(n(m.perPiece) * n(pieces || 0)))} {m.product.unit} {m.product.sku}</li>)}</ul>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Return to store'}</button>
        </div>
      </form>
    </Modal>
  );
}

const SHIFTS = ['A', 'B', 'C', 'General'];

function LogForm({ wo, op, onClose, onSaved }: { wo: WorkOrder; op: WorkOrderOperation; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [good, setGood] = useState(op.canLog);
  const [rejected, setRejected] = useState('0');
  const [operator, setOperator] = useState('');
  const [shift, setShift] = useState('');
  const [note, setNote] = useState('');
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.workOrderAction(wo.id, 'log', { stepId: op.id, good: good || '0', rejected: rejected || '0', operator: operator.trim() || null, shift: shift || null, note: note.trim() || null }),
    () => { notify(`${op.code} logged`); onSaved(); },
  );
  const over = n(good || 0) + n(rejected || 0) > n(op.canLog);
  return (
    <Modal title={`${op.outside ? 'Received back' : 'Log'}: ${op.code} ${op.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">{op.outside ? `${pcs(op.canLog)} are with ${op.jobWorker}. Enter what came back.` : `${pcs(op.canLog)} can go through ${op.code} now.`} Good pieces move on to the next step; rejects stop here and go to {wo.rejectWarehouse.name} with the production entry.</p>
        <div className="grid-2">
          <Field label="Good (pcs)" error={fe.good}><input type="number" min="0" step="any" value={good} onChange={(e) => setGood(e.target.value)} autoFocus /></Field>
          <Field label="Rejected (pcs)" error={fe.rejected}><input type="number" min="0" step="any" value={rejected} onChange={(e) => setRejected(e.target.value)} /></Field>
        </div>
        {over && <p className="small text-bad">Together that’s more than the {pcs(op.canLog)} available.</p>}
        {!op.outside && <div className="grid-2">
          <Field label="Operator (optional)"><input value={operator} onChange={(e) => setOperator(e.target.value)} /></Field>
          <Field label="Shift (optional)"><select value={shift} onChange={(e) => setShift(e.target.value)}><option value="">—</option>{SHIFTS.map((x) => <option key={x}>{x}</option>)}</select></Field>
        </div>}
        <Field label="Note (optional)" hint={op.outside ? 'e.g. the job worker’s challan number' : 'e.g. why pieces were rejected'} error={fe.note}><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || over}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

function SendForm({ wo, op, onClose, onSaved }: { wo: WorkOrder; op: WorkOrderOperation; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [quantity, setQuantity] = useState(op.canSend);
  const [challan, setChallan] = useState('');
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.workOrderAction(wo.id, 'send', { stepId: op.id, quantity, challan: challan.trim() || null }),
    () => { notify(`${op.code}: sent to ${op.jobWorker}`); onSaved(); },
  );
  return (
    <Modal title={`Send for job work: ${op.code} ${op.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">{pcs(op.canSend)} are ready to go to {op.jobWorker}. They stay this work order’s pieces; log them with “Receive” when they come back.</p>
        <div className="grid-2">
          <Field label="Sending (pcs) *" error={fe.quantity}><input type="number" min="0" step="any" max={op.canSend} value={quantity} onChange={(e) => setQuantity(e.target.value)} required autoFocus /></Field>
          <Field label="Challan number" error={fe.challan}><input value={challan} onChange={(e) => setChallan(e.target.value)} placeholder="e.g. JW/114" /></Field>
        </div>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Send'}</button>
        </div>
      </form>
    </Modal>
  );
}

function OutputForm({ wo, onClose, onSaved }: { wo: WorkOrder; onClose: () => void; onSaved: () => void }) {
  const { api, notify, can } = useSession();
  const settings = useLoad((a) => a.productionSettings(), []);
  const steps = wo.operations.length > 0;
  const [good, setGood] = useState(wo.outputLeft);
  const [rejected, setRejected] = useState(steps ? wo.rejectsLeft : '0');
  const [scrap, setScrap] = useState('');
  const [note, setNote] = useState('');
  const waits = !!settings.data?.approveOutput && !can.manageProduction;
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.workOrderAction(wo.id, 'output', { good: good || '0', rejected: rejected || '0', scrap: scrap || '0', note: note.trim() || null }),
    () => { notify(waits ? 'Production entry sent for approval' : 'Production entry saved: stock updated'); onSaved(); },
  );
  return (
    <Modal title={`Record production: ${wo.number}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">Good parts go into {wo.fgWarehouse.name}; rejects{wo.scrapProduct ? ' and scrap' : ''} into {wo.rejectWarehouse.name}. All as “Goods in”, with {wo.number} as the reference.</p>
        <div className="grid-3">
          <Field label="Good (pcs)" hint={`${qty(wo.outputLeft)} ready`} error={fe.good}><input type="number" min="0" step="any" value={good} onChange={(e) => setGood(e.target.value)} autoFocus /></Field>
          <Field label="Rejected (pcs)" hint={steps ? `${qty(wo.rejectsLeft)} rejected at the steps` : undefined} error={fe.rejected}><input type="number" min="0" step="any" value={rejected} onChange={(e) => setRejected(e.target.value)} /></Field>
          {wo.scrapProduct && <Field label={`Scrap (${wo.scrapProduct.unit})`} hint="Weigh the offcuts" error={fe.scrap}><input type="number" min="0" step="any" value={scrap} onChange={(e) => setScrap(e.target.value)} /></Field>}
        </div>
        <OutputBalance wo={wo} pieces={n(good || 0) + n(rejected || 0)} scrap={n(scrap || 0)} />
        <Field label="Note (optional)" error={fe.note}><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {waits && <p className="note small">Your company wants these approved: stock moves once a manager or admin approves this entry.</p>}
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : waits ? 'Send for approval' : 'Put into stock'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** What the material balance will be after this entry, so a wrong scrap weight shows before saving. */
function OutputBalance({ wo, pieces, scrap }: { wo: WorkOrder; pieces: number; scrap: number }) {
  const b = wo.balance;
  if (!b || b.state === 'NOT_CHECKED' || !wo.netWeight || (!pieces && !scrap)) return null;
  const perPiece = wo.materials.reduce((a, m) => a + n(m.perPiece), 0);
  const p = n(b.pieces) + pieces;
  const used = perPiece * p;
  const parts = n(wo.netWeight) * p;
  const out = parts + n(b.scrap) + scrap;
  const gap = used - out;
  const pct = used > 0 ? (gap / used) * 100 : 0;
  const over = out > n(b.issued) + 1e-9;
  const tone = over ? ' bad' : pct > n(b.tolerance) ? '' : ' good';
  return (
    <p className={`note small${tone}`}>
      Material check: {pcs(round3(p))} used {qty(round3(used))} {b.unit}; finished weight {qty(round3(parts))} + scrap {qty(round3(n(b.scrap) + scrap))} = {qty(round3(out))} {b.unit}.{' '}
      {over ? <strong>That’s more than the {qty(b.issued)} {b.unit} issued: check the scrap weight.</strong>
        : pct > n(b.tolerance) ? <>{qty(round3(gap))} {b.unit} ({qty(round3(pct))}%) not accounted for, over the {b.tolerance}% limit: the work order will need a reason to close.</>
        : <>{qty(round3(Math.max(0, gap)))} {b.unit} ({qty(round3(Math.max(0, pct)))}%) other loss, within the {b.tolerance}% limit.</>}
    </p>
  );
}

const PAST: Record<string, string> = { Approve: 'approved: stock updated', Reject: 'rejected', Release: 'released', Close: 'closed', 'Cancel work order': 'cancelled' };

function NoteForm({ wo, what, onClose, onSaved }: { wo: WorkOrder; what: 'release' | 'close' | 'cancel' | { decide: 'approve' | 'reject'; entry: string }; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [note, setNote] = useState('');
  const entry = typeof what === 'object' ? wo.outputs.find((e) => e.id === what.entry) : undefined;
  const madeShort = n(wo.produced) + n(wo.rejected) < n(wo.quantity);
  const gapOver = what === 'close' && wo.balance?.state === 'OVER_TOLERANCE';
  const [title, text, button] = typeof what === 'object'
    ? what.decide === 'approve'
      ? [`Approve ${entry?.number}`, `${pcs(entry?.good ?? 0)} good go into ${wo.fgWarehouse.name}${n(entry?.rejected ?? 0) ? `, ${pcs(entry!.rejected)} rejected` : ''}${n(entry?.scrap ?? 0) ? ` and ${qty(entry!.scrap)} ${wo.scrapProduct?.unit} scrap` : ''} into ${wo.rejectWarehouse.name}.`, 'Approve']
      : [`Reject ${entry?.number}`, 'Nothing moves into stock. Say why, so it can be entered again correctly.', 'Reject']
    : {
      release: ['Release to the shop floor', 'Material can then be issued and the steps logged.', 'Release'],
      close: ['Close work order', (madeShort ? `Only ${pcs(wo.produced)} of ${pcs(wo.quantity)} made. Closing stops the rest.${n(wo.returnable) ? ' Return unused material first if any is left.' : ''}` : 'Every piece is accounted for.')
        + (gapOver ? ` But ${qty(wo.balance!.unaccounted)} ${wo.balance!.unit} of material (${wo.balance!.unaccountedPct}%) isn’t accounted for, over the ${wo.balance!.tolerance}% limit: say why.` : ''), 'Close'],
      cancel: ['Cancel work order', 'No material has been issued. Cancelling can’t be undone.', 'Cancel work order'],
    }[what];
  const needsNote = (typeof what === 'object' && what.decide === 'reject') || gapOver;
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => (typeof what === 'object' ? api.decideOutput(wo.id, what.entry, what.decide, note.trim()) : api.workOrderAction(wo.id, what, { note: note.trim() || null })),
    () => { notify(`${entry ? entry.number : wo.number} ${PAST[button]}`); onSaved(); },
  );
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit}>
        <p>{text}</p>
        <Field label={needsNote ? 'Why? *' : 'Note (optional)'} error={fe.note}><input value={note} onChange={(e) => setNote(e.target.value)} required={needsNote} autoFocus /></Field>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Back</button>
          <button className={what === 'cancel' || (typeof what === 'object' && what.decide === 'reject') ? 'btn danger' : 'btn primary'} disabled={busy}>{busy ? 'Saving…' : button}</button>
        </div>
      </form>
    </Modal>
  );
}

// ─── On a sales order: the work orders making its parts ───

export function SalesOrderProduction({ order }: { order: Order }) {
  const { api, can, notify, fail } = useSession();
  const list = useLoad((a) => (can.module.production ? a.workOrders({ salesOrderId: order.id, pageSize: 100 }) : Promise.resolve(null)), [order.id, can.module.production]);
  const [busy, setBusy] = useState(false);
  if (!can.module.production) return null;
  const open = order.status === 'CONFIRMED' || order.status === 'PARTIALLY_DELIVERED';
  const make = async () => {
    setBusy(true);
    try {
      const r = await api.workOrdersFromSales(order.id);
      const made = r.created.map((w) => `${w.number} (${w.product.sku} ${qty(w.quantity)})`).join(', ');
      const skipped = r.skipped.map((s) => `${s.sku}: ${s.reason}`).join('; ');
      notify(made ? `Created ${made}${skipped ? `. Skipped ${skipped}` : ''}` : `Nothing to make. ${skipped}`, made ? 'ok' : 'error');
      list.reload();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const wos = list.data?.items ?? [];
  return (
    <Card title="Production" action={open && can.manageProduction ? <button type="button" className="btn sm" disabled={busy} onClick={make}>{busy ? 'Working…' : 'Make with work orders'}</button> : undefined}>
      {wos.length ? (
        <ul className="plain">
          {wos.map((w) => (
            <li key={w.id} style={{ marginBottom: 8 }}>
              <Link className="link mono" to={`/production/${w.id}`}>{w.number}</Link> · {w.product.sku} · {pcs(w.quantity)} <WorkOrderBadge status={w.status} />
              <Meter value={n(w.produced)} max={n(w.quantity)} pending={n(w.pending.good)} />
            </li>
          ))}
        </ul>
      ) : <p className="muted small">{open ? 'No work orders yet. “Make with work orders” creates them for the parts that have a bill of materials, after what’s already in stock.' : 'No work orders for this order.'}</p>}
    </Card>
  );
}
