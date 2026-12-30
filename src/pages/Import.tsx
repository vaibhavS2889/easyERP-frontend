import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client';
import { all } from '../api/endpoints';
import type { TradeKind } from '../api/types';
import { Badge, Card, ErrorNote, Field, PageHeader, Stat } from '../components/ui';
import {
  TARGETS, buildBomPlan, buildPlan, cellText, counts, dataRows, errorsCsv, findHeaderRow, guessMapping, mappingToRemember, parseCsv, pickSheet,
  type Existing, type Grid, type PlanRow, type Target,
} from '../lib/importer';
import { useSession } from '../session';

const memoryKey = (companyId: string, t: Target) => `easyerp:import-columns:${companyId}:${t}`;
const ACTION_LABEL = { create: 'New', update: 'Changes', same: 'No change', error: 'Problem' } as const;
const ACTION_TONE = { create: 'good', update: 'warn', same: 'neutral', error: 'bad' } as const;
const PARTY_KIND: Partial<Record<Target, TradeKind>> = { customers: 'SALE', vendors: 'PURCHASE' };

interface Book { name: string; sheets: { sheet: string; data: Grid }[] }
type Result = { line: number; ok: boolean; reason?: string; label: string; cells: string[] };

/** Read .xlsx or .csv into sheets of cells. The Excel reader loads only when an Excel file is picked. */
async function readBook(file: File): Promise<Book> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) return { name: file.name, sheets: [{ sheet: file.name, data: parseCsv(await file.text()) }] };
  if (lower.endsWith('.xls')) throw new Error('This is the old Excel format (.xls). In Excel, use File → Save As → Excel Workbook (.xlsx), then pick that file.');
  const { default: readXlsx } = await import('read-excel-file/browser');
  const sheets = await readXlsx(file);
  return { name: file.name, sheets: sheets.map((s) => ({ sheet: s.sheet, data: s.data as Grid })) };
}

export default function DataImport() {
  const { api, can, company, notify } = useSession();
  const offered = (Object.keys(TARGETS) as Target[]).filter((t) =>
    t === 'customers' ? can.module.sales && can.manageTrade : t === 'vendors' ? can.module.purchase && can.manageTrade : t === 'boms' ? can.manageProduction : can.manageInventory);
  const [target, setTarget] = useState<Target>(offered[0] ?? 'products');
  const [book, setBook] = useState<Book | null>(null);
  const [sheetIx, setSheetIx] = useState(0);
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [existing, setExisting] = useState<Existing | null>(null);
  const [defaultWh, setDefaultWh] = useState('');
  const [createOnly, setCreateOnly] = useState(false);
  const [filter, setFilter] = useState<'all' | PlanRow['action']>('all');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [results, setResults] = useState<Result[] | null>(null);
  const cid = company?.id ?? 'none';

  const remembered = (t: Target): Record<string, string> => {
    try { return JSON.parse(localStorage.getItem(memoryKey(cid, t)) ?? '{}'); } catch { return {}; }
  };
  const grid = book?.sheets[sheetIx]?.data ?? [];
  const headers = (grid[headerRow] ?? []).map(cellText);
  const width = Math.max(headers.length, ...grid.slice(headerRow, headerRow + 50).map((r) => r.length));
  const columns = Array.from({ length: width }, (_, i) => headers[i] || `Column ${i + 1}`);

  /** What is in easyERP now, to compare each row with. */
  const loadExisting = async (t: Target) => {
    const ex: Existing = {};
    if (t === 'products' || t === 'stock' || t === 'boms') ex.products = await all((q) => api.products(q), 1000);
    if (t === 'boms') ex.boms = await all((q) => api.boms(q), 1000);
    if (t === 'stock' || t === 'boms') {
      ex.warehouses = await all((q) => api.warehouses(q), 100);
      ex.stock = await all((q) => api.stock({ ...q, includeZero: false }), 1000);
    }
    const kind = PARTY_KIND[t];
    if (kind) ex.parties = await all((q) => api.parties(kind, q), 1000);
    return ex;
  };

  const start = async (t: Target, b: Book | null, ix?: number) => {
    setErr(null); setResults(null); setFilter('all');
    if (!b) { setExisting(null); return; }
    const s = ix ?? pickSheet(b.sheets, t);
    const h = findHeaderRow(b.sheets[s]?.data ?? [], t);
    setSheetIx(s); setHeaderRow(h);
    setMapping(guessMapping((b.sheets[s]?.data[h] ?? []).map(cellText), t, remembered(t)));
    setBusy('Comparing with what is already in easyERP…');
    try {
      const ex = await loadExisting(t);
      setExisting(ex);
      if ((t === 'stock' || t === 'boms') && !defaultWh) setDefaultWh((ex.warehouses?.find((w) => w.isActive && w.code === 'MAIN') ?? ex.warehouses?.find((w) => w.isActive))?.id ?? '');
    } catch (e) { setErr(e); setExisting(null); } finally { setBusy(null); }
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setErr(null); setResults(null);
    try { const b = await readBook(file); if (!b.sheets.some((s) => s.data.length)) throw new Error('The file is empty.'); setBook(b); await start(target, b); } catch (e) { setBook(null); setErr(e); }
  };

  const plan = useMemo(() => {
    if (!existing || !book) return [];
    if (target !== 'boms') return buildPlan(target, dataRows(grid, headerRow), mapping, existing, { defaultWarehouseId: defaultWh || undefined, createOnly });
    const p = buildBomPlan(dataRows(grid, headerRow), mapping, existing);
    return createOnly ? p.map((r) => (r.action === 'update' ? { ...r, action: 'same' as const, notes: [...r.notes, 'Already there: left as it is'] } : r)) : p;
  }, [existing, book, grid, headerRow, mapping, target, defaultWh, createOnly]);
  const c = counts(plan);
  const missing = TARGETS[target].fields.filter((f) => f.required && mapping[f.key] < 0 && !(f.key === 'state' && mapping.gstin >= 0));
  const shown = filter === 'all' ? plan : plan.filter((r) => r.action === filter);

  const run = async () => {
    const todo = plan.filter((r) => r.action === 'create' || r.action === 'update');
    localStorage.setItem(memoryKey(cid, target), JSON.stringify({ ...remembered(target), ...mappingToRemember(headers, mapping) }));
    const out: Result[] = plan.filter((r) => r.action === 'error').map((r) => ({ line: r.line, ok: false, reason: r.errors.join('; '), label: r.label, cells: r.cells }));
    let done = 0;
    for (const r of todo) {
      setBusy(`Saving ${++done} of ${todo.length}…`);
      try {
        await save(r);
        out.push({ line: r.line, ok: true, label: r.label, cells: r.cells });
      } catch (e) {
        out.push({ line: r.line, ok: false, reason: e instanceof ApiError ? apiReason(e) : (e as Error).message, label: r.label, cells: r.cells });
      }
    }
    setBusy(null);
    out.sort((a, b) => a.line - b.line);
    setResults(out);
    const okN = out.filter((x) => x.ok).length;
    notify(`${okN} row${okN === 1 ? '' : 's'} saved${out.length > okN ? `, ${out.length - okN} not` : ''}`, out.length > okN ? 'error' : 'ok');
    try { setExisting(await loadExisting(target)); } catch { /* the summary stays */ }
  };

  const save = async (r: PlanRow) => {
    const d = r.data;
    const pick = (keys: string[]) => Object.fromEntries(keys.filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
    if (target === 'products') {
      const body = pick(['sku', 'name', 'description', 'category', 'unit', 'costPrice', 'salePrice', 'reorderLevel']);
      if (r.action === 'update') { delete body.sku; await api.updateProduct(r.id!, body); } else await api.createProduct(body as never);
    } else if (target === 'boms') {
      const materials = JSON.parse(d.materials!) as { productId: string; quantity: string }[];
      const cur = existing?.boms?.find((b) => b.id === r.id);
      if (!cur) {
        const whs = existing?.warehouses ?? [];
        const store = defaultWh || whs.find((w) => w.isActive)?.id || '';
        const rej = whs.find((w) => w.isActive && w.code === 'REJ')?.id ?? store;
        await api.createBom({ productId: d.productId!, materials, operations: [], rmWarehouseId: store, fgWarehouseId: store, rejectWarehouseId: rej, notes: `Imported from ${book?.name ?? 'a file'}`.slice(0, 1000) });
      } else {
        // A new revision with the new materials; steps, stores and scrap stay as they were.
        const next = await api.createBom({
          productId: d.productId!, materials,
          scrapProductId: cur.scrap?.product.id ?? null, scrapQuantity: cur.scrap?.quantity ?? null,
          ...(cur.netWeight !== undefined ? { netWeight: cur.netWeight, tolerance: cur.tolerance ?? null } : {}),
          operations: cur.operations.map((o) => ({ name: o.name, workstation: o.workstation, minutes: o.minutes, outside: o.outside, jobWorker: o.jobWorker })),
          rmWarehouseId: cur.rmWarehouse.id, fgWarehouseId: cur.fgWarehouse.id, rejectWarehouseId: cur.rejectWarehouse.id,
          notes: `Revised from ${cur.code}: imported from ${book?.name ?? 'a file'}`.slice(0, 1000), isActive: false,
        });
        await api.updateBom(cur.id, { isActive: false });
        try { await api.updateBom(next.id, { isActive: true }); } catch (e) { await api.updateBom(cur.id, { isActive: true }).catch(() => undefined); throw e; }
      }
    } else if (target === 'stock') {
      await api.createMovement({ type: 'ADJUSTMENT', productId: d.productId!, warehouseId: d.warehouseId!, countedQuantity: d.quantity!, note: `Opening stock from ${book?.name ?? 'import'}, row ${r.line}`.slice(0, 1000) });
    } else {
      const kind = PARTY_KIND[target]!;
      const body = pick(['name', 'gstin', 'state', 'phone', 'email', 'address']);
      if (r.action === 'update') await api.updateParty(kind, r.id!, body); else await api.createParty(kind, body as never);
    }
  };

  const downloadProblems = () => {
    const bad = (results ?? []).filter((x) => !x.ok).map((x) => ({ line: x.line, cells: x.cells, reason: x.reason ?? '' }));
    const blob = new Blob(['\ufeff' + errorsCsv(columns, bad)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(book?.name ?? 'import').replace(/\.[^.]+$/, '')}-problems.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  if (!offered.length) return <><PageHeader title="Import data" /><p className="muted">Only admins and managers can import data.</p></>;
  const t = TARGETS[target];

  return (
    <>
      <PageHeader title="Import data" sub="Upload your own Excel or CSV as it is: no template to copy into. Upload the same file again later and only what changed is updated." />

      <Card title="1 · What is in the file">
        <div className="row gap wrap">
          {offered.map((k) => (
            <button key={k} type="button" className={`btn ${k === target ? 'primary' : ''}`} onClick={() => { setTarget(k); void start(k, book); }}>{TARGETS[k].label}</button>
          ))}
        </div>
        <p className="muted small">{t.what}.{target === 'stock' && ' Import the items first. Each row sets the quantity on hand, so importing the same file twice changes nothing.'}</p>
      </Card>

      <Card title="2 · Your file">
        <Field label="Excel (.xlsx) or CSV file" hint="A Tally or Busy export, your item master, a party list: any sheet with a header row">
          <input type="file" accept=".xlsx,.csv,.tsv,.txt,.xls" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        </Field>
        {book && <p className="small">Reading <strong>{book.name}</strong>. Changed it in Excel? Save it, then choose it again here.</p>}
        {book && <div className="row gap wrap" style={{ alignItems: 'flex-start' }}>
          {book.sheets.length > 1 && <Field label="Sheet">
            <select value={sheetIx} onChange={(e) => void start(target, book, Number(e.target.value))}>
              {book.sheets.map((s, i) => <option key={i} value={i}>{s.sheet} · {s.data.length} rows</option>)}
            </select>
          </Field>}
          <Field label="Headers are in row" hint="Title rows above it are skipped">
            <select value={headerRow} onChange={(e) => { const h = Number(e.target.value); setHeaderRow(h); setMapping(guessMapping((grid[h] ?? []).map(cellText), target, remembered(target))); }}>
              {grid.slice(0, 15).map((r, i) => <option key={i} value={i}>{i + 1}: {r.map(cellText).filter(Boolean).slice(0, 4).join(' · ').slice(0, 60) || '(empty)'}</option>)}
            </select>
          </Field>
        </div>}
        <ErrorNote error={err} />
      </Card>

      {book && existing && <Card title="3 · Which column is which">
        <p className="muted small">Matched from your headers. Change any that are wrong; easyERP remembers your choice for this company, so next time the same file goes straight through.</p>
        <div className="grid-2">
          {t.fields.map((f) => (
            <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`} hint={f.hint}>
              <select value={mapping[f.key] ?? -1} onChange={(e) => setMapping({ ...mapping, [f.key]: Number(e.target.value) })}>
                <option value={-1}>— not in the file —</option>
                {columns.map((h, i) => <option key={i} value={i}>{h}</option>)}
              </select>
            </Field>
          ))}
          {(target === 'stock' || target === 'boms') && <Field label={target === 'boms' ? 'Store for new bills of materials' : 'Warehouse for rows without one'} hint={target === 'boms' ? 'Material is taken from it and parts go into it; change it per BOM later' : undefined}>
            <select value={defaultWh} onChange={(e) => setDefaultWh(e.target.value)}>
              <option value="">—</option>
              {existing.warehouses?.filter((w) => w.isActive).map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </select>
          </Field>}
        </div>
        {target !== 'stock' && <label className="check"><input type="checkbox" checked={createOnly} onChange={(e) => setCreateOnly(e.target.checked)} /> Only add new ones; leave those already in easyERP as they are</label>}
        {missing.length > 0 && <div className="note bad">Pick the column for {missing.map((f) => f.label).join(', ')}.</div>}
      </Card>}

      {busy && <p className="muted">{busy}</p>}

      {book && existing && missing.length === 0 && !results && <>
        <div className="stats">
          <Stat label="New" value={String(c.create)} />
          <Stat label="Changes" value={String(c.update)} tone={c.update ? 'warn' : undefined} />
          <Stat label="No change" value={String(c.same)} />
          <Stat label="Problems" value={String(c.error)} tone={c.error ? 'bad' : undefined} sub={c.error ? 'These rows are skipped' : undefined} />
        </div>
        <Card title="4 · Check, then import" action={
          <button type="button" className="btn primary" disabled={!!busy || c.create + c.update === 0} onClick={() => void run()}>
            {c.create + c.update === 0 ? 'Nothing to import' : `Import ${c.create + c.update} row${c.create + c.update === 1 ? '' : 's'}`}
          </button>}>
          <div className="row gap wrap" style={{ marginBottom: 8 }}>
            {(['all', 'create', 'update', 'error', 'same'] as const).map((k) => (
              <button key={k} type="button" className={`btn sm ${filter === k ? 'primary' : ''}`} onClick={() => setFilter(k)}>
                {k === 'all' ? `All · ${plan.length}` : `${ACTION_LABEL[k]} · ${c[k]}`}
              </button>
            ))}
          </div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Row</th><th>What happens</th><th>{target === 'stock' ? 'Item · warehouse' : target === 'boms' ? 'Part' : 'Record'}</th><th>Details</th></tr></thead>
              <tbody>
                {shown.slice(0, 500).map((r) => (
                  <tr key={r.line}>
                    <td className="mono">{r.line}</td>
                    <td><Badge tone={ACTION_TONE[r.action]}>{ACTION_LABEL[r.action]}</Badge></td>
                    <td>{r.label}</td>
                    <td className="small">
                      {r.errors.map((e, i) => <div key={i} className="text-bad">{e}</div>)}
                      {r.changes.map((ch, i) => <div key={i}>{ch.field}: <span className="muted">{ch.from}</span> → <strong>{ch.to}</strong></div>)}
                      {r.action === 'create' && target === 'stock' && <div>On hand: {r.data.quantity} {r.data.unit}</div>}
                      {r.notes.map((n, i) => <div key={i} className="muted">{n}</div>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length > 500 && <p className="muted small">Showing the first 500 of {shown.length}.</p>}
          </div>
        </Card>
      </>}

      {results && <Card title="Done" action={<button type="button" className="btn" onClick={() => void start(target, book, sheetIx)}>Compare this file again</button>}>
        <p>{results.filter((x) => x.ok).length} saved · {results.filter((x) => !x.ok).length} not saved</p>
        {results.some((x) => !x.ok) && <>
          <table><tbody>
            {results.filter((x) => !x.ok).slice(0, 50).map((x) => <tr key={x.line}><td className="mono">Row {x.line}</td><td>{x.label}</td><td className="text-bad small">{x.reason}</td></tr>)}
          </tbody></table>
          <p className="row gap"><button type="button" className="btn" onClick={downloadProblems}>Download the rows not saved</button>
            <span className="muted small">Fix them in Excel and upload that file: the rows already saved won’t be added twice.</span></p>
        </>}
        <p className="muted small">See them in {target === 'products' ? <Link className="link" to="/products">Products</Link>
          : target === 'boms' ? <Link className="link" to="/production?tab=boms">Production → Bills of materials</Link>
          : target === 'stock' ? <><Link className="link" to="/stock">Stock</Link> (each row is an adjustment in <Link className="link" to="/movements">Movements</Link>)</>
            : <Link className="link" to={target === 'customers' ? '/sales?tab=parties' : '/purchase?tab=parties'}>{t.label}</Link>}.</p>
      </Card>}
    </>
  );
}

function apiReason(e: ApiError) {
  const fields = e.details && typeof e.details === 'object' ? Object.entries(e.details as Record<string, string[]>).map(([k, v]) => `${k}: ${[v].flat().join(', ')}`) : [];
  return fields.length ? fields.join('; ') : e.friendly;
}
