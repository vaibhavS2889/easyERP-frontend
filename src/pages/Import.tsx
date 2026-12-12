import { useMemo, useState } from 'react';
import { Card, Locked, PageHeader, Tabs } from '../components/ui';
import { can, ErpError, importRows, STATE_NAMES, uid, validateGstin } from '../lib/engine';
import { downloadCsv } from '../lib/export';
import type { Item, Party, TenantState } from '../lib/types';
import { useStore } from '../store';

type Kind = 'items' | 'customers' | 'vendors';

const TEMPLATES: Record<Kind, { header: string[]; sample: string[][]; hint: string }> = {
  items: {
    header: ['Code', 'Name', 'HSN', 'Unit', 'GST %', 'Purchase price', 'Sale price', 'Reorder level'],
    sample: [['MS-RND-20', 'MS Round Bar 20mm', '7214', 'kg', '18', '59', '70', '800'], ['SS-FLT-40', 'SS 304 Flat 40×5', '7222', 'kg', '18', '228', '265', '200']],
    hint: 'One row per item. GST % must be 0, 5, 12, 18 or 28.',
  },
  customers: {
    header: ['Name', 'GSTIN', 'State', 'Credit days', 'Phone', 'Email'],
    sample: [['Pune Precision Tools', '27AAKFP1234L1Z2', 'Maharashtra', '30', '+91 98220 11111', 'accounts@ppt.example'], ['Chennai Auto Parts', '33AACCC5678M1Z9', 'Tamil Nadu', '45', '', '']],
    hint: 'Matches the columns of a Tally “List of Ledgers” export after removing balances. Leave GSTIN blank for unregistered parties.',
  },
  vendors: {
    header: ['Name', 'GSTIN', 'State', 'Credit days', 'Phone', 'Email'],
    sample: [['Bhushan Steel Depot', '27AABCB9876N1Z4', 'Maharashtra', '30', '', '']],
    hint: 'Same layout as customers.',
  },
};

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === '\t') { row.push(cell.trim()); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some((x) => x)) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell.trim());
  if (row.some((x) => x)) rows.push(row);
  return rows;
}

interface Checked<T> { raw: string[]; value?: T; errors: string[] }

function check(kind: Kind, rows: string[][], s: TenantState): Checked<Item | Party>[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    const errors: string[] = [];
    if (kind === 'items') {
      const [code, name, hsn, uom, gst, buy, sell, reorder] = r;
      if (!code) errors.push('Code missing');
      if (!name) errors.push('Name missing');
      if (code && (s.items.some((i) => i.code === code.toUpperCase()) || seen.has(code.toUpperCase()))) errors.push('Code already exists');
      if (![0, 5, 12, 18, 28].includes(Number(gst))) errors.push('GST % invalid');
      for (const [v, l] of [[buy, 'Purchase price'], [sell, 'Sale price'], [reorder, 'Reorder level']] as const) if (v && isNaN(Number(v))) errors.push(`${l} not a number`);
      seen.add((code ?? '').toUpperCase());
      return { raw: r, errors, value: errors.length ? undefined : { id: uid('it'), code: code.toUpperCase(), name, hsn: hsn ?? '', uom: uom || 'nos', gstRate: Number(gst), purchasePrice: Number(buy) || 0, salePrice: Number(sell) || 0, reorderLevel: Number(reorder) || 0, custom: {} } };
    }
    const [name, gstin = '', state = '', credit, phone = '', email = ''] = r;
    if (!name) errors.push('Name missing');
    if (!STATE_NAMES.includes(state)) errors.push(`Unknown state “${state}”`);
    const g = validateGstin(gstin.toUpperCase(), state);
    if (g) errors.push(g);
    if (name && (s.parties.some((p) => p.name.toLowerCase() === name.toLowerCase()) || seen.has(name.toLowerCase()))) errors.push('Already exists');
    seen.add((name ?? '').toLowerCase());
    return { raw: r, errors, value: errors.length ? undefined : { id: uid('p'), kind: kind === 'customers' ? 'customer' : 'vendor', name, gstin: gstin.toUpperCase(), state, creditDays: Number(credit) || 0, phone, email, custom: {} } };
  });
}

export default function ImportPage() {
  const { s, act } = useStore();
  const [kind, setKind] = useState<Kind>('customers');
  const [text, setText] = useState('');
  const t = TEMPLATES[kind];
  const rows = useMemo(() => {
    const all = parseCsv(text);
    if (all.length && all[0][0]?.toLowerCase() === t.header[0].toLowerCase()) all.shift();
    return check(kind, all, s);
  }, [text, kind, s, t.header]);
  const ok = rows.filter((r) => r.value);

  return (
    <>
      <PageHeader title="Data import" sub="Bring masters across from Tally or Excel. Rows are checked before anything is saved." />
      <Tabs value={kind} onChange={(k) => { setKind(k); setText(''); }} tabs={[{ key: 'customers', label: 'Customers' }, { key: 'vendors', label: 'Vendors' }, { key: 'items', label: 'Items' }]} />
      <div className="grid-2-1">
        <Card title="1 · Paste or upload CSV">
          <textarea rows={9} className="mono" value={text} onChange={(e) => setText(e.target.value)} placeholder={[t.header, ...t.sample].map((r) => r.join(',')).join('\n')} />
          <div className="row gap">
            <label className="btn ghost sm">Upload .csv<input type="file" accept=".csv,text/csv" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} /></label>
            <button className="btn ghost sm" onClick={() => setText([t.header, ...t.sample].map((r) => r.join(',')).join('\n'))}>Load sample</button>
            <button className="btn ghost sm" onClick={() => downloadCsv(`${kind}-template.csv`, t.header, t.sample)}>Download template</button>
          </div>
        </Card>
        <Card title="Columns">
          <ol className="small">{t.header.map((h) => <li key={h}>{h}</li>)}</ol>
          <p className="muted small">{t.hint}</p>
        </Card>
      </div>
      {rows.length > 0 && (
        <Card title={`2 · Check (${ok.length} ready, ${rows.length - ok.length} with errors)`}>
          <div className="table-scroll"><table className="compact">
            <thead><tr><th>#</th>{t.header.map((h) => <th key={h}>{h}</th>)}<th>Result</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i} className={r.errors.length ? 'row-bad' : ''}><td>{i + 1}</td>{t.header.map((_, j) => <td key={j}>{r.raw[j]}</td>)}
                <td>{r.errors.length ? <span className="text-bad">✕ {r.errors.join('; ')}</span> : <span className="text-good">✓ OK</span>}</td></tr>
            ))}</tbody>
          </table></div>
          <div className="form-actions">
            {can(s, 'data.import') ? (
              <button className="btn primary" disabled={!ok.length} onClick={() => act((x) => {
                importRows(x, kind, (d) => {
                  if (!ok.length) throw new ErpError('No valid rows.');
                  for (const r of ok) (kind === 'items' ? d.items : d.parties).push(r.value as never);
                  return ok.length;
                });
              }, `Imported ${ok.length} ${kind}`) && setText('')}>3 · Import {ok.length} valid row{ok.length === 1 ? '' : 's'}</button>
            ) : <Locked what="Owner or Accountant can import" />}
          </div>
        </Card>
      )}
    </>
  );
}
