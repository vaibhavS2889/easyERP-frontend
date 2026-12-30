import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client';
import { all } from '../api/endpoints';
import type { Order, Party } from '../api/types';
import { Badge, Card, ErrorNote, Field, PageHeader, Stat } from '../components/ui';
import { dayOf, fmtDate, fmtDateTime, money } from '../lib/format';
import {
  DEFAULT_LEDGERS, LEDGER_LABELS, VOUCHER_TYPES, balanced, buildVouchers, nameClashes, rupees, toDayBookCsv, toTallyXml,
  type TallyLedgers, type VoucherType,
} from '../lib/tally';
import { useLoad, useSession } from '../session';

const storeKey = (companyId: string) => `easyerp:tally-ledgers:${companyId}`;

/**
 * The company's Tally ledger names. Saved on the server when it has GET/PATCH /trade/tally-ledgers, so
 * everyone in the company uses the same names; on an older server (404) they stay in this browser.
 * Names saved in this browser before the server had them are carried over on the next save.
 */
function useLedgers(companyId: string, companyName: string) {
  const { api } = useSession();
  const local = (): Partial<TallyLedgers> => {
    try { return JSON.parse(localStorage.getItem(storeKey(companyId)) ?? '{}'); } catch { return {}; }
  };
  const [tick, setTick] = useState(0);
  // 'none' = this server has no such route (404); null = still loading.
  const r = useLoad(async (a) => {
    try { return await a.tallyLedgers(); } catch (e) { if (e instanceof ApiError && e.status === 404) return 'none' as const; throw e; }
  }, [tick]);
  const ready = r.data !== null;
  const server = r.data && r.data !== 'none' ? r.data : null;
  const onServer = !!server;
  const ledgers: TallyLedgers = server?.updatedAt
    ? server
    : { company: server?.company ?? companyName, ...DEFAULT_LEDGERS, ...local() };
  const save = async (l: TallyLedgers) => {
    if (!ready) throw new Error('Still loading the saved names: try again in a moment');
    if (!server) { localStorage.setItem(storeKey(companyId), JSON.stringify(l)); setTick((t) => t + 1); return; }
    await api.updateTallyLedgers(l);
    localStorage.removeItem(storeKey(companyId));
    setTick((t) => t + 1);
  };
  return { ledgers, save, ready, onServer, saved: server?.updatedAt ? { at: server.updatedAt, by: server.updatedBy } : null, error: r.error };
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TYPE_TONE: Record<VoucherType, 'good' | 'info' | 'warn' | 'neutral'> = { Sales: 'good', Purchase: 'info', Receipt: 'good', Payment: 'warn' };

export default function TallyExport() {
  const { company, can, notify } = useSession();
  const today = dayOf(new Date());
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [types, setTypes] = useState<VoucherType[]>(VOUCHER_TYPES.filter((t) => (t === 'Sales' || t === 'Receipt' ? can.module.sales : can.module.purchase)));
  const [partyLedgers, setPartyLedgers] = useState(true);
  const [accountLedgers, setAccountLedgers] = useState(false);
  const [editing, setEditing] = useState(false);
  const { ledgers, save, ready, onServer, saved, error: ledgerError } = useLedgers(company?.id ?? 'none', company?.name ?? '');

  const data = useLoad(async (api) => {
    const kinds = [...(can.module.sales ? ['SALE' as const] : []), ...(can.module.purchase ? ['PURCHASE' as const] : [])];
    const orders: Order[] = [];
    const parties: Party[] = [];
    for (const k of kinds) {
      orders.push(...(await all((p) => api.orders(k, p), 1000)));
      parties.push(...(await all((p) => api.parties(k, p), 1000)));
    }
    return { orders, parties };
  }, [can.module.sales, can.module.purchase]);

  const vouchers = useMemo(() => (data.data && from <= to ? buildVouchers(data.data.orders, ledgers, from, to, types) : []), [data.data, ledgers, from, to, types]);
  const clashes = nameClashes(vouchers);
  const unbalanced = vouchers.filter((v) => !balanced(v));
  const sum = (t: VoucherType, f: (v: (typeof vouchers)[number]) => number) => vouchers.filter((v) => v.type === t).reduce((s, v) => s + f(v), 0);
  const countOf = (t: VoucherType) => vouchers.filter((v) => v.type === t).length;
  const gst = (v: (typeof vouchers)[number]) => v.cgst + v.sgst + v.igst;
  const offered = VOUCHER_TYPES.filter((t) => (t === 'Sales' || t === 'Receipt' ? can.module.sales : can.module.purchase));
  const file = `${(company?.code ?? 'easyerp').toLowerCase()}-tally-${from}-to-${to}`;

  return (
    <>
      <PageHeader title="Tally export" sub="Invoices, vendor bills and payments as vouchers your CA can import into Tally. Full accounts and GST returns come later.">
        <button type="button" className="btn" disabled={!vouchers.length} onClick={() => { download(`${file}-daybook.csv`, toDayBookCsv(vouchers), 'text/csv'); notify('Day book downloaded'); }}>Day book (Excel)</button>
        <button type="button" className="btn primary" disabled={!vouchers.length || unbalanced.length > 0}
          onClick={() => { download(`${file}.xml`, toTallyXml(vouchers, ledgers, { partyLedgers, accountLedgers }, data.data?.parties ?? []), 'application/xml'); notify(`${vouchers.length} vouchers downloaded for Tally`); }}>
          Download for Tally
        </button>
      </PageHeader>

      <Card title="What to export">
        <div className="row gap wrap" style={{ alignItems: 'flex-end' }}>
          <Field label="From"><input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
          <Field label="To"><input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
          {offered.map((t) => (
            <label key={t} className="check" style={{ margin: '0 0 14px' }}>
              <input type="checkbox" checked={types.includes(t)} onChange={(e) => setTypes(e.target.checked ? [...types, t] : types.filter((x) => x !== t))} />
              {t === 'Sales' ? 'Sales invoices' : t === 'Purchase' ? 'Purchase bills' : t === 'Receipt' ? 'Money received' : 'Money paid'}
            </label>
          ))}
        </div>
        <label className="check"><input type="checkbox" checked={partyLedgers} onChange={(e) => setPartyLedgers(e.target.checked)} /> Also create customer and vendor ledgers, with GSTIN and state (Tally skips the ones it already has)</label>
        <label className="check"><input type="checkbox" checked={accountLedgers} onChange={(e) => setAccountLedgers(e.target.checked)} /> Also create the sales, purchase, GST and bank ledgers (only for a new Tally company)</label>
      </Card>

      <ErrorNote error={data.error} />
      {data.loading && !data.data && <p className="muted">Loading invoices, bills and payments…</p>}

      {data.data && <>
        <div className="stats">
          <Stat label={`Sales · ${countOf('Sales')} invoice${countOf('Sales') === 1 ? '' : 's'}`} value={money(rupees(sum('Sales', (v) => v.total)))} sub={`GST ${money(rupees(sum('Sales', gst)))}`} />
          <Stat label={`Purchase · ${countOf('Purchase')} bill${countOf('Purchase') === 1 ? '' : 's'}`} value={money(rupees(sum('Purchase', (v) => v.total)))} sub={`GST credit ${money(rupees(sum('Purchase', gst)))}`} />
          <Stat label={`Money received · ${countOf('Receipt')}`} value={money(rupees(sum('Receipt', (v) => v.total)))} />
          <Stat label={`Money paid · ${countOf('Payment')}`} value={money(rupees(sum('Payment', (v) => v.total)))} />
        </div>

        {clashes.length > 0 && <div className="note">{clashes.join(', ')} {clashes.length === 1 ? 'is both a customer and a vendor' : 'are both customers and vendors'}. Tally keeps one ledger per name, so check these in Tally after the import.</div>}
        {unbalanced.length > 0 && <div className="note bad">{unbalanced.map((v) => v.number).join(', ')} don’t balance, so the file can’t be made. Please tell us.</div>}

        <Card title={`Vouchers · ${vouchers.length}`}>
          {vouchers.length === 0
            ? <p className="muted">No invoices, bills or payments from {fmtDate(from)} to {fmtDate(to)}. Raise an invoice in <Link className="link" to="/sales">Sales</Link> or record a bill in <Link className="link" to="/purchase">Purchase</Link>, and it shows here.</p>
            : <div className="table-scroll">
              <table>
                <thead><tr><th>Date</th><th>Voucher</th><th>Number</th><th>Party</th><th className="num">Taxable</th><th className="num">GST</th><th className="num">Total</th><th>Tally entries</th></tr></thead>
                <tbody>
                  {vouchers.map((v) => (
                    <tr key={`${v.type}:${v.number}`}>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(v.date)}</td>
                      <td><Badge tone={TYPE_TONE[v.type]}>{v.type}</Badge></td>
                      <td className="mono">{v.number}{v.reference && <div className="muted small">{v.reference}</div>}</td>
                      <td>{v.party.name}<div className="muted small">{v.party.gstin ?? 'No GSTIN'} · {v.party.state}</div></td>
                      <td className="num">{v.taxable ? money(rupees(v.taxable)) : '—'}</td>
                      <td className="num">{gst(v) ? money(rupees(gst(v))) : '—'}</td>
                      <td className="num"><strong>{money(rupees(v.total))}</strong></td>
                      <td className="small">
                        {v.entries.map((e, i) => (
                          <div key={i} style={{ whiteSpace: 'nowrap' }}><span className="muted">{e.paise > 0 ? 'Dr' : 'Cr'}</span> {e.ledger} {money(rupees(Math.abs(e.paise)))}{e.bill && <span className="muted"> · {e.bill.type} {e.bill.name}</span>}</div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>}
        </Card>
      </>}

      <div className="grid-2">
        <Card title="Tally ledger names" action={!editing && <button type="button" className="btn sm" disabled={!ready} onClick={() => setEditing(true)}>Change</button>}>
          {editing
            ? <LedgerForm value={ledgers} onCancel={() => setEditing(false)} onSave={async (l) => { await save(l); setEditing(false); notify(onServer ? 'Ledger names saved for the company' : 'Ledger names saved in this browser'); }} />
            : <>
              <p className="muted small">Use the names exactly as they are in your Tally. Customers and vendors use their own names.</p>
              <table>
                <tbody>
                  <tr><td className="muted">Tally company</td><td>{ledgers.company || '—'}</td></tr>
                  {LEDGER_LABELS.map(([k, label]) => <tr key={k}><td className="muted">{label}</td><td>{ledgers[k]}</td></tr>)}
                </tbody>
              </table>
              <ErrorNote error={ledgerError} />
              <p className="muted small">{!ready ? 'Loading…' : onServer
                ? (saved ? `Saved for everyone in the company · ${fmtDateTime(saved.at)}${saved.by ? ` by ${saved.by}` : ''}` : 'Tally’s usual names. Change them once, and everyone in the company uses them.')
                : 'Kept in this browser until the server can save them for the company.'}</p>
            </>}
        </Card>
        <Card title="How to import into Tally">
          <ol style={{ paddingLeft: 18, margin: '0 0 8px' }}>
            <li>Download the file for the month.</li>
            <li>In Tally: <strong>Gateway of Tally → Import → Vouchers</strong> (Tally.ERP 9: Import of Data → Vouchers), and pick the file.</li>
            <li>Tally shows how many vouchers it imported. Check the day book against the stats above.</li>
          </ol>
          <p className="muted small">Try the first import on a copy of the Tally company. Each voucher keeps its invoice or bill number, so the CA can match it. Payments are adjusted against that invoice or bill.</p>
        </Card>
      </div>
    </>
  );
}

function LedgerForm({ value, onSave, onCancel }: { value: TallyLedgers; onSave: (l: TallyLedgers) => Promise<void>; onCancel: () => void }) {
  const [l, setL] = useState(value);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const empty = LEDGER_LABELS.some(([k]) => !String(l[k] ?? '').trim());
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (empty) return;
      const keys = ['company', ...LEDGER_LABELS.map(([k]) => k)] as (keyof TallyLedgers)[];
      setBusy(true); setErr(null);
      try { await onSave(Object.fromEntries(keys.map((k) => [k, String(l[k] ?? '').trim()])) as unknown as TallyLedgers); } catch (x) { setErr(x); } finally { setBusy(false); }
    }}>
      <ErrorNote error={err} />
      <Field label="Tally company" hint="The company name as it is in Tally; blank imports into whichever company is open">
        <input value={l.company} onChange={(e) => setL({ ...l, company: e.target.value })} />
      </Field>
      <div className="grid-2">
        {LEDGER_LABELS.map(([k, label]) => (
          <Field key={k} label={`${label} *`}><input value={l[k]} required onChange={(e) => setL({ ...l, [k]: e.target.value })} /></Field>
        ))}
      </div>
      <div className="row gap">
        <button type="submit" className="btn primary" disabled={empty || busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn" onClick={() => setL({ company: l.company, ...DEFAULT_LEDGERS })}>Reset to Tally defaults</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
