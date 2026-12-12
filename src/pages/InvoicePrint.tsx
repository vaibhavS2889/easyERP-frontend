import { Link, useParams } from 'react-router-dom';
import { item, party, stateCode } from '../lib/engine';
import { amountInWords, fmtDate, money, qty, round2 } from '../lib/format';
import { useStore } from '../store';

export default function InvoicePrint() {
  const { id } = useParams();
  const { s } = useStore();
  const inv = s.invoices.find((i) => i.id === id);
  if (!inv) return <div className="content"><p>Invoice not found. <Link to="/sales">Back</Link></p></div>;
  const c = party(s, inv.customerId)!;
  const p = s.print;
  const inter = inv.igst > 0;
  const hsn: Record<string, { taxable: number; rate: number }> = {};
  for (const l of inv.lines) {
    const k = `${item(s, l.itemId)?.hsn}|${l.gstRate}`;
    hsn[k] ??= { taxable: 0, rate: l.gstRate };
    hsn[k].taxable = round2(hsn[k].taxable + l.qty * l.rate);
  }

  return (
    <div className="print-page">
      <div className="print-tools no-print">
        <Link className="btn ghost" to="/sales">← Back to sales</Link>
        <button className="btn primary" onClick={() => window.print()}>Print / save as PDF</button>
        <span className="muted small">WhatsApp/email sending is a Release 1 backend job; this prototype prints only.</span>
      </div>
      <article className="invoice" style={{ ['--accent' as string]: p.accent }}>
        <header>
          <div>
            <h1>{s.company.name}</h1>
            <div>{s.company.address}</div>
            <div>GSTIN <strong>{s.company.gstin}</strong> · State {s.company.state} ({stateCode(s.company.state)})</div>
          </div>
          <div className="inv-title">
            <div className="tag">TAX INVOICE</div>
            <div>No. <strong>{inv.no}</strong></div>
            <div>Date {fmtDate(inv.date)}</div>
            <div>Due {fmtDate(inv.dueDate)}</div>
          </div>
        </header>
        <section className="inv-parties">
          <div>
            <div className="lbl">Bill to</div>
            <strong>{c.name}</strong>
            <div>GSTIN {c.gstin || 'Unregistered'}</div>
            <div>{c.state} ({stateCode(c.state)})</div>
          </div>
          <div>
            <div className="lbl">Place of supply</div>
            <div>{inv.placeOfSupply} ({stateCode(inv.placeOfSupply)})</div>
            <div className="lbl">Supply type</div>
            <div>{inter ? 'Inter-state (IGST)' : 'Intra-state (CGST + SGST)'}</div>
          </div>
        </section>
        <table className="inv-lines">
          <thead><tr><th>#</th><th>Description</th><th>HSN</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Taxable</th><th className="num">GST</th></tr></thead>
          <tbody>{inv.lines.map((l, i) => {
            const it = item(s, l.itemId)!;
            return <tr key={i}><td>{i + 1}</td><td>{it.name}{it.custom.grade && <div className="small">{it.custom.grade}</div>}</td><td>{it.hsn}</td><td className="num">{qty(l.qty)} {it.uom}</td><td className="num">{money(l.rate)}</td><td className="num">{money(l.qty * l.rate)}</td><td className="num">{l.gstRate}%</td></tr>;
          })}</tbody>
        </table>
        <div className="inv-bottom">
          <div>
            {p.showHsn && (
              <table className="inv-hsn">
                <thead><tr><th>HSN</th><th className="num">Taxable</th>{inter ? <th className="num">IGST</th> : <><th className="num">CGST</th><th className="num">SGST</th></>}</tr></thead>
                <tbody>{Object.entries(hsn).map(([k, v]) => {
                  const tax = round2((v.taxable * v.rate) / 100);
                  return <tr key={k}><td>{k.split('|')[0]} @ {v.rate}%</td><td className="num">{money(v.taxable)}</td>{inter ? <td className="num">{money(tax)}</td> : <><td className="num">{money(tax / 2)}</td><td className="num">{money(tax / 2)}</td></>}</tr>;
                })}</tbody>
              </table>
            )}
            <p><span className="lbl">Amount in words</span><br />{amountInWords(inv.total)}</p>
            <p className="small"><span className="lbl">Bank</span><br />{p.bank}</p>
          </div>
          <dl className="inv-totals">
            <dt>Taxable value</dt><dd>{money(inv.taxable)}</dd>
            {inter ? <><dt>IGST</dt><dd>{money(inv.igst)}</dd></> : <><dt>CGST</dt><dd>{money(inv.cgst)}</dd><dt>SGST</dt><dd>{money(inv.sgst)}</dd></>}
            <dt className="grand">Total</dt><dd className="grand">{money(inv.total)}</dd>
            {inv.paid > 0 && <><dt>Received</dt><dd>{money(inv.paid)}</dd><dt>Balance</dt><dd>{money(round2(inv.total - inv.paid))}</dd></>}
          </dl>
        </div>
        <footer>
          <pre>{p.terms}</pre>
          <div className="sign">For {s.company.name}<br /><br /><br />Authorised signatory</div>
        </footer>
        <div className="small center">{p.footer}</div>
      </article>
    </div>
  );
}
