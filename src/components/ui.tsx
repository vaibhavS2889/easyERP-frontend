import { useMemo, useState, type ReactNode } from 'react';
import { avgCost, docTotals, item as findItem, onHand } from '../lib/engine';
import { money, qty as fmtQty } from '../lib/format';
import type { CustomEntity, CustomValues, Line, TenantState } from '../lib/types';

export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      <div className="row gap">{children}</div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; count?: number }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} className={value === t.key ? 'tab active' : 'tab'} onClick={() => onChange(t.key)}>
          {t.label}
          {t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

const STATUS_TONE: Record<string, string> = {
  Quotation: 'neutral', Requisition: 'neutral', 'Pending approval': 'warn', Pending: 'warn', Confirmed: 'info', Approved: 'info',
  Delivered: 'info', Received: 'info', Invoiced: 'good', Billed: 'good', Paid: 'good', Rejected: 'bad', Overdue: 'bad',
  'Partly paid': 'warn', Unpaid: 'neutral', Matched: 'good', Variance: 'warn', Low: 'bad', OK: 'good',
};
const STATUS_ICON: Record<string, string> = { good: '✓', warn: '!', bad: '✕', info: '•', neutral: '○' };

export function Badge({ status, label }: { status: string; label?: string }) {
  const tone = STATUS_TONE[status] ?? 'neutral';
  return <span className={`badge ${tone}`}><span aria-hidden>{STATUS_ICON[tone]}</span>{label ?? status}</span>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={wide ? 'modal wide' : 'modal'} role="dialog" aria-modal aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  sort?: (row: T) => string | number;
  align?: 'right';
}

export function DataTable<T extends { id: string }>({ rows, columns, search, empty = 'Nothing here yet.', onRow, pageSize = 15 }: {
  rows: T[]; columns: Column<T>[]; search?: (row: T) => string; empty?: string; onRow?: (row: T) => void; pageSize?: number;
}) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);
  const filtered = useMemo(() => {
    let r = rows;
    if (q && search) {
      const needle = q.toLowerCase();
      r = r.filter((x) => search(x).toLowerCase().includes(needle));
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col?.sort) r = [...r].sort((a, b) => (col.sort!(a) > col.sort!(b) ? 1 : col.sort!(a) < col.sort!(b) ? -1 : 0) * sort.dir);
    }
    return r;
  }, [rows, q, search, sort, columns]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const p = Math.min(page, pages - 1);
  const shown = filtered.slice(p * pageSize, p * pageSize + pageSize);
  return (
    <div className="table-wrap">
      {search && (
        <div className="table-tools">
          <input className="search" placeholder="Search…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Search table" />
          <span className="muted small">{filtered.length} record{filtered.length === 1 ? '' : 's'}</span>
        </div>
      )}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={c.align === 'right' ? 'num' : ''}>
                  {c.sort ? (
                    <button className="th-sort" onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 1 ? -1 : 1 } : { key: c.key, dir: 1 }))}>
                      {c.label}{sort?.key === c.key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                    </button>
                  ) : c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? 'clickable' : ''}>
                {columns.map((c) => <td key={c.key} className={c.align === 'right' ? 'num' : ''}>{c.render(r)}</td>)}
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={columns.length} className="empty">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="pager">
          <button className="btn ghost sm" disabled={p === 0} onClick={() => setPage(p - 1)}>‹ Prev</button>
          <span className="muted small">Page {p + 1} of {pages}</span>
          <button className="btn ghost sm" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>Next ›</button>
        </div>
      )}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function CustomFieldInputs({ s, entity, values, onChange }: { s: TenantState; entity: CustomEntity; values: CustomValues; onChange: (v: CustomValues) => void }) {
  const fields = s.customFields.filter((f) => f.entity === entity);
  if (!fields.length) return null;
  return (
    <fieldset className="custom-fields">
      <legend>Custom fields <span className="muted small">configured in Customise</span></legend>
      <div className="grid-2">
        {fields.map((f) => (
          <Field key={f.id} label={f.label + (f.required ? ' *' : '')}>
            {f.type === 'select' ? (
              <select value={values[f.key] ?? ''} onChange={(e) => onChange({ ...values, [f.key]: e.target.value })}>
                <option value="">—</option>
                {f.options.map((o) => <option key={o}>{o}</option>)}
              </select>
            ) : (
              <input type={f.type} value={values[f.key] ?? ''} onChange={(e) => onChange({ ...values, [f.key]: e.target.value })} />
            )}
          </Field>
        ))}
      </div>
    </fieldset>
  );
}

export function LinesEditor({ s, lines, onChange, partyId, priceKey, warehouseId }: {
  s: TenantState; lines: Line[]; onChange: (l: Line[]) => void; partyId: string; priceKey: 'salePrice' | 'purchasePrice'; warehouseId?: string;
}) {
  const set = (i: number, patch: Partial<Line>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const t = docTotals(s, partyId, lines.filter((l) => l.itemId));
  return (
    <div className="lines">
      <table>
        <thead>
          <tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">GST %</th><th className="num">Amount</th><th /></tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            const it = findItem(s, l.itemId);
            const stock = it && warehouseId ? onHand(s, it.id, warehouseId) : null;
            const margin = it && priceKey === 'salePrice' && l.rate ? ((l.rate - avgCost(s, it.id)) / l.rate) * 100 : null;
            return (
              <tr key={i}>
                <td>
                  <select value={l.itemId} onChange={(e) => {
                    const ni = findItem(s, e.target.value);
                    set(i, { itemId: e.target.value, rate: ni ? ni[priceKey] : 0, gstRate: ni?.gstRate ?? 18 });
                  }} aria-label="Item">
                    <option value="">Select item…</option>
                    {s.items.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
                  </select>
                  {it && (
                    <div className="muted small">
                      {stock !== null && <>On hand {fmtQty(stock)} {it.uom}{stock < l.qty && <strong className="text-bad"> · short</strong>}</>}
                      {margin !== null && <> · margin {margin.toFixed(1)}%</>}
                    </div>
                  )}
                </td>
                <td className="num"><input type="number" min={0} value={l.qty || ''} onChange={(e) => set(i, { qty: Number(e.target.value) })} aria-label="Quantity" /></td>
                <td className="num"><input type="number" min={0} step="0.01" value={l.rate || ''} onChange={(e) => set(i, { rate: Number(e.target.value) })} aria-label="Rate" /></td>
                <td className="num">{l.gstRate}%</td>
                <td className="num">{money(l.qty * l.rate)}</td>
                <td><button type="button" className="icon-btn" onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label="Remove line">×</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="lines-foot">
        <button type="button" className="btn ghost sm" onClick={() => onChange([...lines, { itemId: '', qty: 1, rate: 0, gstRate: 18 }])}>+ Add line</button>
        <TaxBox t={t} />
      </div>
    </div>
  );
}

export function TaxBox({ t }: { t: { taxable: number; cgst: number; sgst: number; igst: number; total: number } }) {
  return (
    <dl className="taxbox">
      <dt>Taxable</dt><dd>{money(t.taxable)}</dd>
      {t.igst ? <><dt>IGST</dt><dd>{money(t.igst)}</dd></> : <><dt>CGST</dt><dd>{money(t.cgst)}</dd><dt>SGST</dt><dd>{money(t.sgst)}</dd></>}
      <dt className="total">Total</dt><dd className="total">{money(t.total)}</dd>
    </dl>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: ReactNode; tone?: 'bad' | 'warn' }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${tone ? 'text-' + tone : ''}`}>{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function Card({ title, children, action, className }: { title?: string; children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ''}`}>
      {(title || action) && <div className="card-head">{title && <h3>{title}</h3>}{action}</div>}
      {children}
    </section>
  );
}

export function Locked({ what }: { what: string }) {
  return <span className="muted small" title="Your role cannot do this">🔒 {what}</span>;
}
