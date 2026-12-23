import { Link, useParams } from 'react-router-dom';
import { Card, PageHeader } from '../components/ui';

/** Release 1 modules from the sign-off document that the backend does not serve yet. */
export const PLANNED: { key: string; label: string; icon: string; what: string }[] = [
  { key: 'sales', label: 'Sales', icon: '↗', what: 'Quotation → order → delivery → GST invoice → receipt. Deliveries will record goods out automatically.' },
  { key: 'purchase', label: 'Purchase', icon: '↙', what: 'Requisition → PO → approval → goods receipt → bill with three-way match. Goods receipts will record goods in automatically.' },
  { key: 'accounting', label: 'Accounts & GST', icon: '₹', what: 'Double-entry journals posted by sales, purchase and stock; trial balance, P&L, GSTR-1 and GSTR-3B.' },
  { key: 'approvals', label: 'Approvals', icon: '✓', what: 'Threshold rules by document and amount, approve or reject with comments.' },
  { key: 'customise', label: 'Customise', icon: '✎', what: 'Custom fields, approval rules, print templates and numbering (customisation levels 1–3).' },
  { key: 'import', label: 'Data import', icon: '⇪', what: 'CSV import of customers, vendors and items with row-by-row validation.' },
  { key: 'audit', label: 'Audit trail', icon: '⌚', what: 'Who changed what, when. Stock in & out already records who changed stock, and when.' },
];

export default function Planned() {
  const { key } = useParams();
  const m = PLANNED.find((p) => p.key === key) ?? PLANNED[0];
  return (
    <>
      <PageHeader title={m.label} sub="Coming soon." />
      <Card>
        <p>{m.what}</p>
        <p className="muted">This part of easyERP is being built. Everything else in the app already works with your real data.</p>
        <div className="row gap wrap">
          <Link className="btn" to="/">Back to Home</Link>
          <Link className="btn" to="/movements">Stock in &amp; out</Link>
        </div>
      </Card>
    </>
  );
}
