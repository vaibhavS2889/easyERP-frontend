/**
 * Multi-level BOM screens: the tree of a part with the total raw material for N pieces, and on a
 * work order the parts made in-house that it needs, with work orders for what isn't there yet.
 * Everything is worked out from the BOMs, stock and work orders the API already serves.
 */
import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { all } from '../api/endpoints';
import type { Bom, WorkOrder } from '../api/types';
import { Badge, Card, ErrorNote, Field, Modal } from '../components/ui';
import { depth, explode, forNote, indexBoms, isFor, planSubParts, revisions, totals, type BomNode } from '../lib/bom';
import { fmtDate, qty } from '../lib/format';
import { useLoad, useSession } from '../session';

const n = (s: string | number) => Number(s);
const OPEN = ['DRAFT', 'RELEASED', 'IN_PROGRESS'];
/** Pieces an open work order will still bring. */
export const stillToCome = (w: WorkOrder) => (OPEN.includes(w.status) ? Math.max(0, n(w.quantity) - n(w.produced) - n(w.rejected)) : 0);

/** All BOMs (active and old revisions), for trees and revision letters. */
export function useAllBoms() {
  return useLoad((a) => all<Bom>((q) => a.boms(q)), []);
}

export function RevBadge({ bom, boms }: { bom: Bom; boms: Bom[] }) {
  const r = revisions(boms).get(bom.id);
  if (!r || r.of < 2) return null;
  return <span className="muted small"> · Rev {r.letter}</span>;
}

/** "Assembly · 2 levels" for a BOM with parts made in-house. */
export function LevelsBadge({ bom, boms }: { bom: Bom; boms: Bom[] }) {
  const d = depth(explode(indexBoms(boms), bom));
  return d > 1 ? <Badge tone="info" icon="⑂">{d} levels</Badge> : null;
}

function TreeRows({ node, unit }: { node: BomNode; unit: (n: BomNode) => string }) {
  return (
    <>
      {node.children.map((c, i) => (
        <Fragment key={`${c.product.id}:${i}`}>
          <tr className={c.level > 1 ? 'tree-sub' : ''}>
            <td style={{ paddingLeft: 8 + (c.level - 1) * 22 }}>
              <span className="muted">{c.level > 1 ? '└ ' : ''}</span><span className="mono">{c.product.sku}</span> <span className="muted small">{c.product.name}</span>
            </td>
            <td className="num">{qty(String(c.perParent))} {c.product.unit}</td>
            <td className="num"><strong>{qty(String(c.quantity))}</strong> {c.product.unit}</td>
            <td>{c.loop ? <Badge tone="bad">Contains itself</Badge> : c.bom ? <Badge tone="info" icon="⚒">Made · {c.bom.code}</Badge> : <Badge tone="neutral" icon="↙">Bought</Badge>}</td>
          </tr>
          {!c.loop && c.bom && <TreeRows node={c} unit={unit} />}
        </Fragment>
      ))}
    </>
  );
}

/** One BOM: its tree, and what N pieces need in raw material over every level. */
export function BomView({ bom, boms, onClose, onEdit, onRevise }: { bom: Bom; boms: Bom[]; onClose: () => void; onEdit?: () => void; onRevise?: () => void }) {
  const [pieces, setPieces] = useState('1');
  const stock = useLoad((a) => all((q) => a.stock(q)), []);
  const index = useMemo(() => indexBoms(boms), [boms]);
  const tree = useMemo(() => explode(index, bom, Math.max(0, n(pieces) || 0)), [index, bom, pieces]);
  const t = totals(tree);
  const levels = depth(tree);
  const onHand = (pid: string) => (stock.data ?? []).filter((s) => s.product.id === pid).reduce((a, s) => a + n(s.quantity), 0);
  const rev = revisions(boms).get(bom.id);
  const older = boms.filter((b) => b.product.id === bom.product.id && b.id !== bom.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <Modal title={`${bom.code}${rev && rev.of > 1 ? ` · Rev ${rev.letter}` : ''}: ${bom.product.sku}`} onClose={onClose} wide>
      <p className="muted">{bom.product.name}{bom.notes ? ` · ${bom.notes}` : ''}{!bom.isActive && <> · <Badge tone="neutral">Old revision: not used for new work orders</Badge></>}</p>
      <div className="row gap wrap" style={{ alignItems: 'flex-end' }}>
        <Field label="For how many pieces"><input type="number" min="0" step="any" value={pieces} onChange={(e) => setPieces(e.target.value)} style={{ width: 120 }} /></Field>
        <p className="muted small" style={{ margin: '0 0 14px' }}>{levels > 1 ? `${levels} levels: parts marked "Made" have their own bill of materials.` : 'One level: everything that goes in is bought.'}</p>
      </div>

      <h4 className="form-section">What goes in</h4>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Item</th><th className="num">Per piece of the part above</th><th className="num">For {qty(pieces || '0')} pcs</th><th /></tr></thead>
          <tbody><TreeRows node={tree} unit={(x) => x.product.unit} /></tbody>
        </table>
      </div>
      {bom.operations.length > 0 && <p className="small"><span className="muted">Steps for {bom.product.sku}:</span> {bom.operations.map((o) => `${o.code} ${o.name}${o.outside ? ` (job work: ${o.jobWorker})` : ''}`).join(' → ')}</p>}

      <h4 className="form-section">Raw material to buy, all levels together</h4>
      <ErrorNote error={stock.error} />
      <div className="table-scroll">
        <table>
          <thead><tr><th>Material</th><th className="num">Needed</th><th className="num">In stock (all stores)</th><th className="num">Short</th></tr></thead>
          <tbody>
            {t.raw.map((r) => {
              const have = onHand(r.product.id);
              const short = Math.max(0, Math.round((r.quantity - have) * 1000) / 1000);
              return (
                <tr key={r.product.id}>
                  <td><span className="mono">{r.product.sku}</span> <span className="muted small">{r.product.name}</span></td>
                  <td className="num">{qty(String(r.quantity))} {r.product.unit}</td>
                  <td className="num">{stock.data ? `${qty(String(have))} ${r.product.unit}` : '…'}</td>
                  <td className={`num ${short > 0 ? 'text-bad' : 'muted'}`}>{stock.data ? (short > 0 ? `${qty(String(short))} ${r.product.unit}` : '—') : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {t.made.length > 0 && <p className="muted small">Made in-house on the way: {t.made.map((m) => `${qty(String(m.quantity))} ${m.product.sku}`).join(', ')}. Parts already in stock reduce this when you make a work order.</p>}

      {older.length > 0 && <>
        <h4 className="form-section">Other revisions of {bom.product.sku}</h4>
        <ul className="plain small">
          {older.map((o) => <li key={o.id}><span className="mono">{o.code}</span> Rev {revisions(boms).get(o.id)?.letter} · {o.isActive ? 'active' : 'old'} · made {fmtDate(o.createdAt.slice(0, 10))}{o.notes ? ` · ${o.notes}` : ''}</li>)}
        </ul>
      </>}

      <div className="form-actions">
        <button type="button" className="btn ghost" onClick={onClose}>Close</button>
        {onEdit && <button type="button" className="btn" onClick={onEdit}>Edit</button>}
        {onRevise && bom.isActive && <button type="button" className="btn primary" onClick={onRevise}>Revise</button>}
      </div>
    </Modal>
  );
}

/** On a work order: the in-house parts it needs, what is in stock or being made, and work orders for the rest. */
export function SubPartsCard({ wo, onMade }: { wo: WorkOrder; onMade: () => void }) {
  const { api, can, notify } = useSession();
  const boms = useAllBoms();
  const data = useLoad(async (a) => {
    const [stock, wos] = await Promise.all([all((q) => a.stock(q)), all((q) => a.workOrders(q))]);
    return { stock, wos };
  }, [wo.id, wo.updatedAt]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  if (!boms.data || !data.data) return boms.error || data.error ? <ErrorNote error={boms.error ?? data.error} /> : null;
  const own = boms.data.find((b) => b.id === wo.bom.id);
  if (!own) return null;
  const index = indexBoms(boms.data);
  // Work orders made for this one count as coming. A server that links work orders says so with
  // parentWorkOrder; an older one is read from the "For WO-…" note.
  const linked = 'parentWorkOrder' in wo;
  const mineFor = (w: WorkOrder) => w.id !== wo.id && (linked ? w.parentWorkOrder?.id === wo.id : isFor(w.notes, wo.number));
  const children = data.data.wos.filter(mineFor);
  const openOf = (pid: string) => children.filter((w) => w.product.id === pid).reduce((a, w) => a + stillToCome(w), 0);
  const stockOf = (pid: string, whId: string) => data.data!.stock.filter((s) => s.product.id === pid && s.warehouse.id === whId).reduce((a, s) => a + n(s.quantity), 0);
  // Only the pieces not issued yet still need parts.
  const left = Math.max(0, n(wo.quantity) - n(wo.issued));
  const plan = planSubParts(index, own, left, stockOf, openOf);
  if (!plan.length && !children.length) return null;
  const toMake = plan.filter((p) => p.toMake > 0);
  const open = OPEN.includes(wo.status);
  const make = async () => {
    setBusy(true); setErr(null);
    try {
      const due = wo.dueDate ? new Date(Math.max(Date.now(), new Date(wo.dueDate).getTime() - 2 * 86400000)).toISOString().slice(0, 10) : null;
      const made: string[] = [];
      for (const p of toMake) {
        const w = await api.createWorkOrder({ productId: p.product.id, quantity: String(p.toMake), dueDate: due, notes: forNote(wo.number, wo.product.sku), ...(linked ? { parentWorkOrderId: wo.id } : {}) });
        made.push(w.number);
      }
      notify(`Created ${made.join(', ')}`);
      onMade();
      data.reload();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Card title="Parts made in-house" action={open && can.manageProduction && toMake.length > 0
      ? <button type="button" className="btn sm primary" disabled={busy} onClick={() => void make()}>{busy ? 'Creating…' : `Make ${toMake.length === 1 ? 'a work order' : `${toMake.length} work orders`} for these`}</button> : undefined}>
      <ErrorNote error={err} />
      {plan.length > 0 && <div className="table-scroll">
        <table>
          <thead><tr><th>Part</th><th className="num">Needed</th><th className="num">In {wo.rmWarehouse.code}</th><th className="num">Being made</th><th className="num">To make</th></tr></thead>
          <tbody>
            {plan.map((p, i) => (
              <tr key={i}>
                <td style={{ paddingLeft: 8 + (p.level - 1) * 22 }}><span className="mono">{p.product.sku}</span>{p.level > 1 && <div className="muted small">for {p.into}</div>}</td>
                <td className="num">{qty(String(p.need))}</td>
                <td className="num">{qty(String(p.inStock))}</td>
                <td className="num">{p.inProduction ? qty(String(p.inProduction)) : '—'}</td>
                <td className={`num ${p.toMake ? 'text-warn' : 'text-good'}`}><strong>{p.toMake ? qty(String(p.toMake)) : '✓'}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
      {!plan.length && <p className="muted small">Material for every piece is issued.</p>}
      {children.length > 0 && <>
        <p className="small" style={{ marginBottom: 4 }}>Work orders for these parts:</p>
        <ul className="plain small">
          {children.map((c) => <li key={c.id}><Link className="link mono" to={`/production/${c.id}`}>{c.number}</Link> {c.product.sku} · {qty(c.quantity)} pcs · {c.status.replace('_', ' ').toLowerCase()}</li>)}
        </ul>
      </>}
      <p className="muted small">Parts in {wo.rmWarehouse.name} and work orders already made for {wo.number} count first, so nothing is made twice. Make the parts first: their production entries put them into stock, ready to issue here.</p>
    </Card>
  );
}

/** "Makes parts for WO-0007 (BRKT-ASSY)", from the server's link or, on an older server, the note. */
export function ParentLink({ wo }: { wo: WorkOrder }) {
  const all_ = useLoad(async (a) => (wo.parentWorkOrder !== undefined || !wo.notes?.startsWith('For WO-') ? null : all((q) => a.workOrders(q))), [wo.id]);
  const parent = wo.parentWorkOrder
    ?? (() => { const m = wo.notes?.match(/^For (WO-\d+) \(([^)]+)\)/); const x = m && all_.data?.find((w) => w.number === m[1]); return x ? { id: x.id, number: x.number, product: { sku: x.product.sku } } : null; })();
  if (!parent) return null;
  return <><dt>Makes parts for</dt><dd><Link className="link mono" to={`/production/${parent.id}`}>{parent.number}</Link> <span className="muted small">{parent.product.sku}</span></dd></>;
}
