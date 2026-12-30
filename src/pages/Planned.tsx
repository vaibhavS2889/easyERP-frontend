import { Link, useParams } from 'react-router-dom';
import { Card, PageHeader } from '../components/ui';
import { useSession } from '../session';

/** Release 1 modules from the sign-off document that the backend does not serve yet. */
export const PLANNED: { key: string; label: string; icon: string; what: string }[] = [
  { key: 'sales', label: 'Sales', icon: '↗', what: 'Quotation → order → delivery → GST invoice → receipt. Deliveries will record goods out of stock.' },
  { key: 'purchase', label: 'Purchase', icon: '↙', what: 'Requisition → PO → approval → goods receipt → bill with three-way match. Receiving will record goods in.' },
  { key: 'accounting', label: 'Accounts & GST', icon: '₹', what: 'Double-entry journals posted by sales, purchase and stock; trial balance, P&L, GSTR-1 and GSTR-3B.' },
  { key: 'approvals', label: 'Approvals', icon: '✓', what: 'Threshold rules by document and amount, approve or reject with comments.' },
  { key: 'customise', label: 'Customise', icon: '✎', what: 'Custom fields, approval rules, print templates and numbering (customisation levels 1–3).' },
  { key: 'import', label: 'Data import', icon: '⇪', what: 'CSV import of customers, vendors and items with row-by-row validation.' },
  { key: 'audit', label: 'Audit trail', icon: '⌚', what: 'Who changed what, when. The stock-movement ledger already records who and when for every stock change.' },
];

export default function Planned() {
  const { key } = useParams();
  const m = PLANNED.find((p) => p.key === key) ?? PLANNED[0];
  const { can } = useSession();
  return (
    <>
      <PageHeader title={m.label} sub="Planned for Release 1: not in the API yet." />
      <Card>
        <p>{m.what}</p>
        {m.key === 'import' && can.manageInventory && <p className="note good">Ready now: <Link className="link" to="/import">Import data</Link> takes your own Excel or CSV of items, customers, vendors and opening stock.</p>}
        {m.key === 'accounting' && can.manageTrade && <p className="note good">Ready now: <Link className="link" to="/accounts/tally">Tally export</Link> sends your invoices, bills and payments to Tally.</p>}
        <p className="muted">This screen will come to life once <span className="mono">easyERP-backend</span> adds a <span className="mono">src/modules/{m.key}</span> module. Until then, everything you see elsewhere in the app reads and writes the real API.</p>
        <div className="row gap wrap">
          <Link className="btn" to="/">Back to dashboard</Link>
          <Link className="btn" to="/movements">Stock movements</Link>
        </div>
      </Card>
    </>
  );
}
