import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '../api/client';
import type { Page } from '../api/types';

export function PageHeader({ title, sub, children, crumbs }: { title: string; sub?: ReactNode; children?: ReactNode; crumbs?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        {crumbs && <div className="crumbs">{crumbs}</div>}
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      <div className="row gap wrap">{children}</div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; count?: number }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} className={value === t.key ? 'tab active' : 'tab'} onClick={() => onChange(t.key)}>
          {t.label}
          {t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'neutral' | 'count';
const ICON: Record<Tone, string> = { good: '✓', warn: '!', bad: '✕', info: '•', neutral: '○', count: '•' };

export function Badge({ tone, children, plain }: { tone: Tone; children: ReactNode; plain?: boolean }) {
  return <span className={`badge ${tone}`}>{!plain && <span aria-hidden>{ICON[tone]}</span>}{children}</span>;
}

export const ActiveBadge = ({ active }: { active: boolean }) => <Badge tone={active ? 'good' : 'neutral'}>{active ? 'Active' : 'Inactive'}</Badge>;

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
  align?: 'right';
}

/** A table whose rows come one page at a time from the API. */
export function ApiTable<T>({ page, columns, rowKey, onRow, onPage, loading, error, empty = 'Nothing here yet.', tools }: {
  page: Page<T> | null; columns: Column<T>[]; rowKey: (r: T) => string; onRow?: (r: T) => void; onPage?: (p: number) => void;
  loading?: boolean; error?: Error | null; empty?: ReactNode; tools?: ReactNode;
}) {
  const rows = page?.items ?? [];
  return (
    <div className="table-wrap">
      {tools && <div className="table-tools">{tools}<span className="spacer" />{page && <span className="muted small">{page.total} record{page.total === 1 ? '' : 's'}</span>}</div>}
      {error && <div className="note bad table-note">{error instanceof ApiError ? error.friendly : error.message}</div>}
      <div className={`table-scroll ${loading && page ? 'is-loading' : ''}`}>
        <table>
          <thead>
            <tr>{columns.map((c) => <th key={c.key} className={c.align === 'right' ? 'num' : ''}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? 'clickable' : ''}>
                {columns.map((c) => <td key={c.key} className={c.align === 'right' ? 'num' : ''}>{c.render(r)}</td>)}
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={columns.length} className="empty">{loading ? 'Loading…' : empty}</td></tr>}
          </tbody>
        </table>
      </div>
      {page && page.totalPages > 1 && onPage && (
        <div className="pager">
          <button type="button" className="btn ghost sm" disabled={page.page <= 1} onClick={() => onPage(page.page - 1)}>‹ Prev</button>
          <span className="muted small">Page {page.page} of {page.totalPages}</span>
          <button type="button" className="btn ghost sm" disabled={page.page >= page.totalPages} onClick={() => onPage(page.page + 1)}>Next ›</button>
        </div>
      )}
    </div>
  );
}

export function Field({ label, children, hint, error }: { label: string; children: ReactNode; hint?: string; error?: string[] }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {error?.length ? <span className="field-error">{error[0]}</span> : hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Stat({ label, value, sub, tone, help }: { label: string; value: string; sub?: ReactNode; tone?: 'bad' | 'warn'; help?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}{help && <Help text={help} />}</div>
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

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="note bad">{error instanceof ApiError ? error.friendly : (error as Error).message}</div>;
}

/**
 * Form state for one API call: busy flag, field errors from the backend's
 * validation response, and a general error line for everything else.
 */
export function useSubmit<T>(run: () => Promise<T>, onDone: (r: T) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await run());
    } catch (err) {
      setError(err as Error);
    } finally {
      setBusy(false);
    }
  };
  const fieldErrors = error instanceof ApiError ? error.fieldErrors : {};
  const general = error && !Object.keys(fieldErrors).length ? error : null;
  return { busy, submit, fieldErrors, general };
}

/** A small "?" that explains a term on hover or focus. */
export function Help({ text }: { text: string }) {
  return <span className="help" tabIndex={0} title={text} aria-label={text}>?</span>;
}
