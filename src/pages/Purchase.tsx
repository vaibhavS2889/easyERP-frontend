import { useState } from 'react';
import { DocForm, Steps } from '../components/DocForm';
import { Badge, DataTable, Field, Locked, Modal, PageHeader, Tabs, TaxBox } from '../components/ui';
import { billPurchaseOrder, can, createPurchaseOrder, docTotals, item, party, payBill, receivePurchaseOrder, submitPurchaseOrder } from '../lib/engine';
import { fmtDate, money, qty, round2, today } from '../lib/format';
import type { Bill, Payment, PurchaseOrder } from '../lib/types';
import { useStore } from '../store';

const FLOW = ['Requisition', 'Approved', 'Received', 'Billed', 'Paid'];
const billStatus = (b: Bill) => (b.paid >= b.total ? 'Paid' : b.dueDate < today() ? 'Overdue' : b.paid ? 'Partly paid' : 'Unpaid');

export default function Purchase() {
  const { s, act } = useStore();
  const [tab, setTab] = useState<'orders' | 'bills' | 'payments'>('orders');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [payFor, setPayFor] = useState<Bill | null>(null);
  const open = s.purchaseOrders.find((o) => o.id === openId);
  const payments = s.payments.filter((p) => p.kind === 'payment');

  return (
    <>
      <PageHeader title="Purchase" sub="Requisition → order (with approval) → goods receipt → bill matching → payment">
        {can(s, 'purchase.create') ? <button className="btn primary" onClick={() => setCreating(true)}>+ New requisition / PO</button> : <Locked what="Store or Owner can raise POs" />}
      </PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'orders', label: 'Purchase orders', count: s.purchaseOrders.length },
        { key: 'bills', label: 'Vendor bills', count: s.bills.length },
        { key: 'payments', label: 'Payments', count: payments.length },
      ]} />

      {tab === 'orders' && (
        <DataTable<PurchaseOrder> rows={s.purchaseOrders} onRow={(o) => setOpenId(o.id)}
          search={(o) => `${o.no} ${party(s, o.vendorId)?.name} ${o.status} ${o.batch ?? ''}`}
          columns={[
            { key: 'no', label: 'PO', render: (o) => <strong>{o.no}</strong>, sort: (o) => o.no },
            { key: 'date', label: 'Date', render: (o) => fmtDate(o.date), sort: (o) => o.date },
            { key: 'v', label: 'Vendor', render: (o) => party(s, o.vendorId)?.name, sort: (o) => party(s, o.vendorId)?.name ?? '' },
            { key: 'batch', label: 'Batch', render: (o) => o.batch ?? '' },
            { key: 'total', label: 'Total', align: 'right', render: (o) => money(docTotals(s, o.vendorId, o.lines).total), sort: (o) => docTotals(s, o.vendorId, o.lines).total },
            { key: 'st', label: 'Status', render: (o) => <Badge status={o.status} />, sort: (o) => o.status },
          ]} />
      )}

      {tab === 'bills' && (
        <DataTable<Bill> rows={s.bills} search={(b) => `${b.no} ${b.vendorBillNo} ${party(s, b.vendorId)?.name}`}
          columns={[
            { key: 'no', label: 'Bill', render: (b) => <strong>{b.no}</strong>, sort: (b) => b.no },
            { key: 'vb', label: 'Vendor bill #', render: (b) => b.vendorBillNo },
            { key: 'date', label: 'Date', render: (b) => fmtDate(b.date), sort: (b) => b.date },
            { key: 'v', label: 'Vendor', render: (b) => party(s, b.vendorId)?.name },
            { key: 'm', label: '3-way match', render: (b) => <Badge status={b.matched ? 'Matched' : 'Variance'} label={b.matched ? 'Matched' : `Variance ${money(b.variance)}`} /> },
            { key: 'total', label: 'Total', align: 'right', render: (b) => money(b.total), sort: (b) => b.total },
            { key: 'bal', label: 'Balance', align: 'right', render: (b) => money(round2(b.total - b.paid)), sort: (b) => b.total - b.paid },
            { key: 'st', label: 'Status', render: (b) => <Badge status={billStatus(b)} />, sort: billStatus },
            { key: 'a', label: '', render: (b) => b.paid < b.total && can(s, 'purchase.pay') ? <button className="btn sm" onClick={() => setPayFor(b)}>Pay</button> : null },
          ]} />
      )}

      {tab === 'payments' && (
        <DataTable<Payment> rows={payments} search={(p) => `${p.no} ${party(s, p.partyId)?.name}`}
          columns={[
            { key: 'no', label: 'Payment', render: (p) => p.no, sort: (p) => p.no },
            { key: 'date', label: 'Date', render: (p) => fmtDate(p.date), sort: (p) => p.date },
            { key: 'v', label: 'Vendor', render: (p) => party(s, p.partyId)?.name },
            { key: 'b', label: 'Against', render: (p) => s.bills.find((b) => b.id === p.againstId)?.no },
            { key: 'mode', label: 'Mode', render: (p) => p.mode },
            { key: 'amt', label: 'Amount', align: 'right', render: (p) => money(p.amount), sort: (p) => p.amount },
          ]} />
      )}

      {creating && (
        <Modal title="New purchase document" wide onClose={() => setCreating(false)}>
          <DocForm kind="purchase" primary="Submit PO" secondary="Save as requisition" onCancel={() => setCreating(false)}
            onSubmit={(d, req) => {
              const ok = act((x) => {
                createPurchaseOrder(x, { date: d.date, vendorId: d.partyId, warehouseId: d.warehouseId, lines: d.lines, notes: d.notes, custom: d.custom }, req);
              }, (x) => {
                const po = x.purchaseOrders[0];
                return `${po.no} ${po.status === 'Pending approval' ? 'is above the approval limit and was sent for approval' : req ? 'saved as requisition' : 'approved within limit'}`;
              });
              if (ok) setCreating(false);
            }} />
        </Modal>
      )}
      {open && <POModal po={open} onClose={() => setOpenId(null)} onPay={(b) => { setOpenId(null); setPayFor(b); }} />}
      {payFor && <PayModal bill={payFor} onClose={() => setPayFor(null)} />}
    </>
  );
}

function POModal({ po, onClose, onPay }: { po: PurchaseOrder; onClose: () => void; onPay: (b: Bill) => void }) {
  const { s, act } = useStore();
  const t = docTotals(s, po.vendorId, po.lines);
  const bill = s.bills.find((b) => b.id === po.billId);
  const [date, setDate] = useState(today());
  const [batch, setBatch] = useState(`B${today().replace(/-/g, '').slice(2)}-${po.no.slice(-3)}`);
  const [vbn, setVbn] = useState('');
  const [billTaxable, setBillTaxable] = useState(t.taxable);
  const approval = s.approvals.find((a) => a.docId === po.id);
  const idx = po.status === 'Pending approval' || po.status === 'Rejected' ? 1 : bill && bill.paid >= bill.total ? 5 : FLOW.indexOf(po.status) + 1;
  const diff = round2(billTaxable - t.taxable);

  return (
    <Modal title={`Purchase order ${po.no}`} wide onClose={onClose}>
      <Steps steps={FLOW} current={idx} failed={po.status === 'Rejected'} />
      <div className="grid-3 kv">
        <div><span className="muted small">Vendor</span><div>{party(s, po.vendorId)?.name}</div><div className="muted small">{party(s, po.vendorId)?.gstin}</div></div>
        <div><span className="muted small">Date</span><div>{fmtDate(po.date)}</div></div>
        <div><span className="muted small">Deliver to</span><div>{s.warehouses.find((w) => w.id === po.warehouseId)?.name}</div></div>
      </div>
      <table className="compact">
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
        <tbody>{po.lines.map((l, i) => { const it = item(s, l.itemId)!; return <tr key={i}><td>{it.name}</td><td className="num">{qty(l.qty)} {it.uom}</td><td className="num">{money(l.rate)}</td><td className="num">{money(l.qty * l.rate)}</td></tr>; })}</tbody>
      </table>
      <div className="row end"><TaxBox t={t} /></div>
      {approval && <p className="note">Approval: <Badge status={approval.status} /> {approval.status === 'Pending' ? `waiting for ${approval.approverRole}` : `by ${approval.decidedBy}`}{approval.comment && ` — “${approval.comment}”`}</p>}
      {bill && <p className="note">Bill {bill.no} (vendor #{bill.vendorBillNo}) · <Badge status={bill.matched ? 'Matched' : 'Variance'} label={bill.matched ? 'PO = GRN = bill' : `Variance ${money(bill.variance)} posted to price variance`} /></p>}

      {po.status === 'Received' && can(s, 'purchase.bill') && (
        <div className="grid-3">
          <Field label="Vendor bill number"><input value={vbn} onChange={(e) => setVbn(e.target.value)} placeholder="e.g. VB-10234" /></Field>
          <Field label="Bill taxable value" hint={diff ? `Differs from GRN by ${money(diff)}` : 'Matches PO and GRN'}><input type="number" step="0.01" value={billTaxable} onChange={(e) => setBillTaxable(Number(e.target.value))} /></Field>
          <Field label="Bill date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
      )}
      {po.status === 'Approved' && can(s, 'purchase.receive') && (
        <div className="grid-3">
          <Field label="Batch / heat number"><input value={batch} onChange={(e) => setBatch(e.target.value)} /></Field>
          <Field label="Receipt date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
      )}
      <div className="form-actions">
        <div className="spacer" />
        {po.status === 'Requisition' && (can(s, 'purchase.create')
          ? <button className="btn primary" onClick={() => act((x) => submitPurchaseOrder(x, po.id), (x) => x.purchaseOrders.find((o) => o.id === po.id)!.status === 'Approved' ? 'PO approved within limit' : 'Sent for approval')}>Submit as PO</button>
          : <Locked what="Store role needed" />)}
        {po.status === 'Approved' && (can(s, 'purchase.receive')
          ? <button className="btn primary" onClick={() => act((x) => receivePurchaseOrder(x, po.id, date, batch), 'Goods received into stock')}>Post goods receipt (GRN)</button>
          : <Locked what="Store role needed" />)}
        {po.status === 'Received' && (can(s, 'purchase.bill')
          ? <button className="btn primary" onClick={() => act((x) => billPurchaseOrder(x, po.id, vbn, billTaxable, date), 'Bill booked')}>Book bill</button>
          : <Locked what="Accountant role needed" />)}
        {bill && bill.paid < bill.total && can(s, 'purchase.pay') && <button className="btn primary" onClick={() => onPay(bill)}>Pay vendor</button>}
      </div>
    </Modal>
  );
}

function PayModal({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const { s, act } = useStore();
  const due = round2(bill.total - bill.paid);
  const [amount, setAmount] = useState(due);
  const [mode, setMode] = useState<Payment['mode']>('Bank');
  const [date, setDate] = useState(today());
  return (
    <Modal title={`Pay ${bill.no}`} onClose={onClose}>
      <p className="muted">{party(s, bill.vendorId)?.name} · balance {money(due)} · due {fmtDate(bill.dueDate)}</p>
      <div className="grid-3">
        <Field label="Amount"><input type="number" step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
        <Field label="Mode"><select value={mode} onChange={(e) => setMode(e.target.value as Payment['mode'])}>{['Bank', 'UPI', 'Cheque', 'Cash'].map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <div className="form-actions">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => act((x) => payBill(x, bill.id, amount, mode, date), 'Payment recorded') && onClose()}>Record payment</button>
      </div>
    </Modal>
  );
}
