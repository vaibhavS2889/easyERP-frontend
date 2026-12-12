import { useState } from 'react';
import { Badge, Card, DataTable, Field, Locked, Modal, PageHeader, Stat, Tabs } from '../components/ui';
import { ACCOUNTS, accountType, aging, balances, can, gstSummary, manualJournal, party, profitAndLoss, setLockDate } from '../lib/engine';
import { downloadCsv } from '../lib/export';
import { addDays, compact, fmtDate, money, monthLabel, round2, today } from '../lib/format';
import type { Journal, JournalLine, Party } from '../lib/types';
import { useStore } from '../store';

type Tab = 'tb' | 'pnl' | 'bs' | 'daybook' | 'ageing' | 'gst' | 'close';

export default function Accounting() {
  const { s } = useStore();
  const [tab, setTab] = useState<Tab>('gst');
  const [jv, setJv] = useState(false);
  return (
    <>
      <PageHeader title="Accounts & GST" sub="Double-entry ledger posted automatically from every transaction">
        <button className="btn ghost" onClick={() => window.print()}>Print / PDF</button>
        {can(s, 'accounts.journal') ? <button className="btn" onClick={() => setJv(true)}>+ Manual journal</button> : <Locked what="Accountant role needed" />}
      </PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'gst', label: 'GST returns' }, { key: 'pnl', label: 'Profit & loss' }, { key: 'bs', label: 'Balance sheet' },
        { key: 'tb', label: 'Trial balance' }, { key: 'ageing', label: 'Receivables & payables' }, { key: 'daybook', label: 'Day book' },
        { key: 'close', label: 'Period close' },
      ]} />
      {tab === 'tb' && <TrialBalance />}
      {tab === 'pnl' && <PnL />}
      {tab === 'bs' && <BalanceSheet />}
      {tab === 'daybook' && <DayBook />}
      {tab === 'ageing' && <Ageing />}
      {tab === 'gst' && <Gst />}
      {tab === 'close' && <PeriodClose />}
      {jv && <JournalModal onClose={() => setJv(false)} />}
    </>
  );
}

function TrialBalance() {
  const { s } = useStore();
  const b = balances(s);
  const rows = ACCOUNTS.map((a) => ({ id: a.name, ...a, bal: b[a.name] })).filter((r) => r.bal);
  const dr = round2(rows.reduce((a, r) => a + Math.max(r.bal, 0), 0));
  const cr = round2(rows.reduce((a, r) => a + Math.max(-r.bal, 0), 0));
  return (
    <Card action={<button className="link small" onClick={() => downloadCsv('trial-balance.csv', ['Account', 'Type', 'Debit', 'Credit'], rows.map((r) => [r.name, r.type, Math.max(r.bal, 0), Math.max(-r.bal, 0)]))}>Export to Excel (CSV)</button>}>
      <table>
        <thead><tr><th>Account</th><th>Type</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.id}><td>{r.name}</td><td className="muted">{r.type}</td><td className="num">{r.bal > 0 ? money(r.bal) : ''}</td><td className="num">{r.bal < 0 ? money(-r.bal) : ''}</td></tr>)}
          <tr className="total-row"><td>Total</td><td><Badge status={dr === cr ? 'Matched' : 'Variance'} label={dr === cr ? 'Balanced' : 'Out of balance'} /></td><td className="num">{money(dr)}</td><td className="num">{money(cr)}</td></tr>
        </tbody>
      </table>
    </Card>
  );
}

function PnL() {
  const { s } = useStore();
  const [from, setFrom] = useState(addDays(today(), -182));
  const [to, setTo] = useState(today());
  const p = profitAndLoss(s, from, to);
  return (
    <Card>
      <div className="row gap">
        <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <table className="statement">
        <tbody>
          <tr className="head"><td>Revenue</td><td /></tr>
          <tr><td className="indent">Sales</td><td className="num">{money(p.income)}</td></tr>
          <tr className="head"><td>Expenses</td><td /></tr>
          {p.expenseAccounts.filter((e) => e.amount).map((e) => <tr key={e.name}><td className="indent">{e.name}</td><td className="num">{money(e.amount)}</td></tr>)}
          <tr className="sub"><td>Total expenses</td><td className="num">{money(p.expenses)}</td></tr>
          <tr className="total-row"><td>Net profit</td><td className={`num ${p.profit < 0 ? 'text-bad' : ''}`}>{money(p.profit)}</td></tr>
          <tr><td className="muted small">Gross margin</td><td className="num muted small">{p.income ? (((p.income - (p.expenseAccounts.find((e) => e.name === 'Cost of Goods Sold')?.amount ?? 0)) / p.income) * 100).toFixed(1) : 0}%</td></tr>
        </tbody>
      </table>
    </Card>
  );
}

function BalanceSheet() {
  const { s } = useStore();
  const b = balances(s);
  const profit = round2(-ACCOUNTS.filter((a) => a.type === 'Income' || a.type === 'Expense').reduce((x, a) => x + b[a.name], 0));
  const group = (t: string, sign: 1 | -1) => ACCOUNTS.filter((a) => a.type === t && b[a.name]).map((a) => ({ name: a.name, v: round2(b[a.name] * sign) }));
  const assets = group('Asset', 1), liab = group('Liability', -1), eq = [...group('Equity', -1), { name: 'Retained profit (current period)', v: profit }];
  const sum = (xs: { v: number }[]) => round2(xs.reduce((a, x) => a + x.v, 0));
  return (
    <div className="grid-2">
      <Card title="Assets">
        <table className="statement"><tbody>
          {assets.map((a) => <tr key={a.name}><td>{a.name}</td><td className="num">{money(a.v)}</td></tr>)}
          <tr className="total-row"><td>Total assets</td><td className="num">{money(sum(assets))}</td></tr>
        </tbody></table>
      </Card>
      <Card title="Liabilities & equity">
        <table className="statement"><tbody>
          {liab.map((a) => <tr key={a.name}><td>{a.name}</td><td className="num">{money(a.v)}</td></tr>)}
          {eq.map((a) => <tr key={a.name}><td>{a.name}</td><td className="num">{money(a.v)}</td></tr>)}
          <tr className="total-row"><td>Total</td><td className="num">{money(sum(liab) + sum(eq))}</td></tr>
        </tbody></table>
      </Card>
    </div>
  );
}

function DayBook() {
  const { s } = useStore();
  const [acct, setAcct] = useState('');
  const rows = [...s.journals].reverse().filter((j) => !acct || j.lines.some((l) => l.account === acct));
  return (
    <>
      <select value={acct} onChange={(e) => setAcct(e.target.value)} aria-label="Account filter">
        <option value="">All accounts</option>
        {ACCOUNTS.map((a) => <option key={a.name}>{a.name}</option>)}
      </select>
      <DataTable<Journal> rows={rows} pageSize={12} search={(j) => `${j.ref} ${j.narration} ${j.lines.map((l) => l.account).join(' ')}`}
        columns={[
          { key: 'd', label: 'Date', render: (j) => fmtDate(j.date), sort: (j) => j.date },
          { key: 'r', label: 'Ref', render: (j) => <strong>{j.ref}</strong> },
          { key: 'n', label: 'Narration', render: (j) => j.narration },
          { key: 'l', label: 'Entries', render: (j) => (
            <table className="mini"><tbody>{j.lines.map((l, i) => <tr key={i}><td>{l.cr ? <span className="indent">{l.account}</span> : l.account}</td><td className="num">{l.dr ? money(l.dr) : ''}</td><td className="num">{l.cr ? money(l.cr) : ''}</td></tr>)}</tbody></table>
          ) },
        ]} />
    </>
  );
}

function Ageing() {
  const { s } = useStore();
  const now = today();
  const rows = (kind: Party['kind']) => s.parties.filter((p) => p.kind === kind).map((p) => {
    const docs = kind === 'customer' ? s.invoices.filter((i) => i.customerId === p.id) : s.bills.filter((b) => b.vendorId === p.id);
    const bk = aging(docs, now);
    return { id: p.id, name: p.name, bk, total: round2(bk.reduce((a, b) => a + b.amount, 0)) };
  }).filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
  const labels = aging([], now).map((b) => b.label);
  const render = (title: string, kind: Party['kind']) => {
    const r = rows(kind);
    return (
      <Card title={title} action={<button className="link small" onClick={() => downloadCsv(`${kind}-ageing.csv`, ['Party', ...labels, 'Total'], r.map((x) => [x.name, ...x.bk.map((b) => b.amount), x.total]))}>Export CSV</button>}>
        <div className="table-scroll"><table>
          <thead><tr><th>Party</th>{labels.map((l) => <th key={l} className="num">{l}</th>)}<th className="num">Total</th></tr></thead>
          <tbody>
            {r.map((x) => <tr key={x.id}><td>{x.name}</td>{x.bk.map((b, i) => <td key={i} className={`num ${i >= 3 && b.amount ? 'text-bad' : ''}`}>{b.amount ? money(b.amount) : '—'}</td>)}<td className="num"><strong>{money(x.total)}</strong></td></tr>)}
            {!r.length && <tr><td colSpan={7} className="empty">Nothing outstanding.</td></tr>}
          </tbody>
        </table></div>
      </Card>
    );
  };
  return <>{render('Receivables ageing (customers)', 'customer')}{render('Payables ageing (vendors)', 'vendor')}</>;
}

function Gst() {
  const { s } = useStore();
  const months = [...new Set([...s.invoices, ...s.bills].map((d) => d.date.slice(0, 7)))].sort().reverse();
  const [m, setM] = useState(months[1] ?? months[0] ?? today().slice(0, 7));
  const g = gstSummary(s, m);
  return (
    <>
      <div className="row gap">
        <Field label="Return period">
          <select value={m} onChange={(e) => setM(e.target.value)}>{months.map((x) => <option key={x} value={x}>{monthLabel(x)}</option>)}</select>
        </Field>
        <p className="muted small grow">Prototype summary prepared from posted invoices and bills. Filing and e-invoice/e-way bill go through a certified GST provider in Release 2.</p>
      </div>
      <div className="stats">
        <Stat label="Output tax (sales)" value={compact(g.outTax)} sub={`${g.inv.length} invoices`} />
        <Stat label="Input tax credit (purchases)" value={compact(g.inTax)} sub={`${g.bills.length} bills`} />
        <Stat label={g.payable >= 0 ? 'Net GST payable' : 'Credit carried forward'} value={compact(Math.abs(g.payable))} tone={g.payable > 0 ? 'warn' : undefined} />
      </div>
      <div className="grid-2">
        <Card title="GSTR-3B summary">
          <table className="compact">
            <thead><tr><th /><th className="num">Taxable</th><th className="num">IGST</th><th className="num">CGST</th><th className="num">SGST</th></tr></thead>
            <tbody>
              <tr><td>3.1(a) Outward taxable supplies</td><td className="num">{money(g.out.taxable)}</td><td className="num">{money(g.out.igst)}</td><td className="num">{money(g.out.cgst)}</td><td className="num">{money(g.out.sgst)}</td></tr>
              <tr><td>4(A)(5) Eligible ITC – all other</td><td className="num">{money(g.inp.taxable)}</td><td className="num">{money(g.inp.igst)}</td><td className="num">{money(g.inp.cgst)}</td><td className="num">{money(g.inp.sgst)}</td></tr>
              <tr className="total-row"><td>Net payable</td><td /><td className="num">{money(g.out.igst - g.inp.igst)}</td><td className="num">{money(g.out.cgst - g.inp.cgst)}</td><td className="num">{money(g.out.sgst - g.inp.sgst)}</td></tr>
            </tbody>
          </table>
          <p className="muted small">Shown head-wise before cross-utilisation of IGST credit.</p>
        </Card>
        <Card title="GSTR-1 HSN summary" action={<button className="link small" onClick={() => downloadCsv(`gstr1-hsn-${m}.csv`, ['HSN', 'Qty', 'Taxable', 'Tax'], g.hsn.map((h) => [h.hsn, h.qty, h.taxable, h.tax]))}>Export CSV</button>}>
          <table className="compact">
            <thead><tr><th>HSN</th><th className="num">Qty</th><th className="num">Taxable</th><th className="num">Tax</th></tr></thead>
            <tbody>{g.hsn.map((h) => <tr key={h.hsn}><td>{h.hsn}</td><td className="num">{h.qty.toLocaleString('en-IN')}</td><td className="num">{money(h.taxable)}</td><td className="num">{money(h.tax)}</td></tr>)}</tbody>
          </table>
        </Card>
      </div>
      <Card title={`GSTR-1 B2B invoices (${g.b2b.length}) · B2C (${g.b2c.length})`}
        action={<button className="link small" onClick={() => downloadCsv(`gstr1-b2b-${m}.csv`, ['GSTIN', 'Party', 'Invoice', 'Date', 'Place of supply', 'Taxable', 'IGST', 'CGST', 'SGST', 'Total'],
          g.b2b.map((i) => [party(s, i.customerId)?.gstin ?? '', party(s, i.customerId)?.name ?? '', i.no, i.date, i.placeOfSupply, i.taxable, i.igst, i.cgst, i.sgst, i.total]))}>Export CSV</button>}>
        <div className="table-scroll"><table className="compact">
          <thead><tr><th>GSTIN</th><th>Customer</th><th>Invoice</th><th>Date</th><th>POS</th><th className="num">Taxable</th><th className="num">IGST</th><th className="num">CGST</th><th className="num">SGST</th></tr></thead>
          <tbody>{[...g.b2b, ...g.b2c].map((i) => (
            <tr key={i.id}><td>{party(s, i.customerId)?.gstin || <span className="muted">B2C</span>}</td><td>{party(s, i.customerId)?.name}</td><td>{i.no}</td><td>{fmtDate(i.date)}</td><td>{i.placeOfSupply}</td>
              <td className="num">{money(i.taxable)}</td><td className="num">{money(i.igst)}</td><td className="num">{money(i.cgst)}</td><td className="num">{money(i.sgst)}</td></tr>
          ))}</tbody>
        </table></div>
      </Card>
    </>
  );
}

function PeriodClose() {
  const { s, act } = useStore();
  const [d, setD] = useState(s.company.lockDate || addDays(today().slice(0, 8) + '01', -1));
  return (
    <Card title="Period lock">
      <p>Locking a period stops any posting (deliveries, invoices, receipts, adjustments, journals) dated on or before the lock date, so filed GST returns and closed months cannot change.</p>
      <p>Current lock: <strong>{s.company.lockDate ? fmtDate(s.company.lockDate) : 'none'}</strong></p>
      {can(s, 'accounts.lock') ? (
        <div className="row gap end-items">
          <Field label="Lock books up to"><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></Field>
          <button className="btn primary" onClick={() => act((x) => setLockDate(x, d), `Books locked up to ${d}`)}>Lock period</button>
          {s.company.lockDate && <button className="btn ghost" onClick={() => act((x) => setLockDate(x, ''), 'Lock removed')}>Remove lock</button>}
        </div>
      ) : <Locked what="Owner or Accountant only" />}
    </Card>
  );
}

function JournalModal({ onClose }: { onClose: () => void }) {
  const { act } = useStore();
  const [date, setDate] = useState(today());
  const [narr, setNarr] = useState('');
  const [lines, setLines] = useState<JournalLine[]>([{ account: 'Operating Expenses', dr: 0, cr: 0 }, { account: 'Bank', dr: 0, cr: 0 }]);
  const dr = round2(lines.reduce((a, l) => a + l.dr, 0)), cr = round2(lines.reduce((a, l) => a + l.cr, 0));
  const set = (i: number, p: Partial<JournalLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <Modal title="Manual journal voucher" onClose={onClose}>
      <div className="grid-2">
        <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Narration"><input value={narr} onChange={(e) => setNarr(e.target.value)} placeholder="e.g. Factory rent, December" /></Field>
      </div>
      <table className="compact">
        <thead><tr><th>Account</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={i}>
            <td><select value={l.account} onChange={(e) => set(i, { account: e.target.value })}>{ACCOUNTS.map((a) => <option key={a.name}>{a.name}</option>)}</select> <span className="muted small">{accountType(l.account)}</span></td>
            <td className="num"><input type="number" value={l.dr || ''} onChange={(e) => set(i, { dr: Number(e.target.value), cr: 0 })} /></td>
            <td className="num"><input type="number" value={l.cr || ''} onChange={(e) => set(i, { cr: Number(e.target.value), dr: 0 })} /></td>
          </tr>
        ))}
          <tr className="total-row"><td><button className="btn ghost sm" onClick={() => setLines([...lines, { account: 'Bank', dr: 0, cr: 0 }])}>+ Line</button></td><td className="num">{money(dr)}</td><td className="num">{money(cr)}</td></tr>
        </tbody>
      </table>
      {dr !== cr && <p className="note bad">Debits and credits differ by {money(Math.abs(dr - cr))}. The journal will be refused until they balance.</p>}
      <div className="form-actions"><button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => act((x) => manualJournal(x, date, narr || 'Manual journal', lines), 'Journal posted') && onClose()}>Post journal</button></div>
    </Modal>
  );
}
