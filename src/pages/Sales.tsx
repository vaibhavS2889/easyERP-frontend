import { useState } from 'react';
import { Link } from 'react-router-dom';
import { DocForm, Steps } from '../components/DocForm';
import { Badge, DataTable, Field, Locked, Modal, PageHeader, Tabs, TaxBox } from '../components/ui';
import {
  can, confirmSalesOrder, createSalesOrder, deliverSalesOrder, docTotals, invoiceSalesOrder, item, onHand, party, recordReceipt,
} from '../lib/engine';
import { fmtDate, money, qty, round2, today } from '../lib/format';
import type { Invoice, Payment, SalesOrder } from '../lib/types';
import { useStore } from '../store';

const FLOW = ['Quotation', 'Confirmed', 'Delivered', 'Invoiced', 'Paid'];

export function invoiceStatus(i: Invoice) {
  return i.paid >= i.total ? 'Paid' : i.dueDate < today() ? 'Overdue' : i.paid ? 'Partly paid' : 'Unpaid';
}

export default function Sales() {
  const { s, act } = useStore();
  const [tab, setTab] = useState<'orders' | 'invoices' | 'receipts'>('orders');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [receiptFor, setReceiptFor] = useState<Invoice | null>(null);
  const open = s.salesOrders.find((o) => o.id === openId);
  const receipts = s.payments.filter((p) => p.kind === 'receipt');

  return (
    <>
      <PageHeader title="Sales" sub="Quotation → order → delivery → GST invoice → receipt">
        {can(s, 'sales.create') ? <button className="btn primary" onClick={() => setCreating(true)}>+ New quotation / order</button> : <Locked what="Creating orders needs Sales or Owner" />}
      </PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'orders', label: 'Orders & quotations', count: s.salesOrders.length },
        { key: 'invoices', label: 'Invoices', count: s.invoices.length },
        { key: 'receipts', label: 'Receipts', count: receipts.length },
      ]} />

      {tab === 'orders' && (
        <DataTable<SalesOrder> rows={s.salesOrders} onRow={(o) => setOpenId(o.id)}
          search={(o) => `${o.no} ${party(s, o.customerId)?.name} ${o.status} ${o.custom.po_ref ?? ''}`}
          columns={[
            { key: 'no', label: 'Order', render: (o) => <strong>{o.no}</strong>, sort: (o) => o.no },
            { key: 'date', label: 'Date', render: (o) => fmtDate(o.date), sort: (o) => o.date },
            { key: 'cust', label: 'Customer', render: (o) => party(s, o.customerId)?.name, sort: (o) => party(s, o.customerId)?.name ?? '' },
            { key: 'ref', label: 'Customer PO', render: (o) => o.custom.po_ref ?? '' },
            { key: 'total', label: 'Total', align: 'right', render: (o) => money(docTotals(s, o.customerId, o.lines).total), sort: (o) => docTotals(s, o.customerId, o.lines).total },
            { key: 'status', label: 'Status', render: (o) => <Badge status={o.status} />, sort: (o) => o.status },
          ]} />
      )}

      {tab === 'invoices' && (
        <DataTable<Invoice> rows={s.invoices}
          search={(i) => `${i.no} ${party(s, i.customerId)?.name} ${invoiceStatus(i)}`}
          columns={[
            { key: 'no', label: 'Invoice', render: (i) => <Link className="link" to={`/sales/invoice/${i.id}/print`}>{i.no}</Link>, sort: (i) => i.no },
            { key: 'date', label: 'Date', render: (i) => fmtDate(i.date), sort: (i) => i.date },
            { key: 'cust', label: 'Customer', render: (i) => party(s, i.customerId)?.name },
            { key: 'tax', label: 'GST', align: 'right', render: (i) => <span title={i.igst ? 'IGST' : 'CGST + SGST'}>{money(i.cgst + i.sgst + i.igst)}<span className="muted small"> {i.igst ? 'IGST' : 'C+S'}</span></span> },
            { key: 'total', label: 'Total', align: 'right', render: (i) => money(i.total), sort: (i) => i.total },
            { key: 'due', label: 'Balance', align: 'right', render: (i) => money(round2(i.total - i.paid)), sort: (i) => i.total - i.paid },
            { key: 'dd', label: 'Due', render: (i) => fmtDate(i.dueDate), sort: (i) => i.dueDate },
            { key: 'st', label: 'Status', render: (i) => <Badge status={invoiceStatus(i)} />, sort: invoiceStatus },
            { key: 'act', label: '', render: (i) => i.paid < i.total && can(s, 'sales.receipt') ? <button className="btn sm" onClick={() => setReceiptFor(i)}>Receive</button> : null },
          ]} />
      )}

      {tab === 'receipts' && (
        <DataTable<Payment> rows={receipts} search={(p) => `${p.no} ${party(s, p.partyId)?.name} ${p.mode}`}
          columns={[
            { key: 'no', label: 'Receipt', render: (p) => p.no, sort: (p) => p.no },
            { key: 'date', label: 'Date', render: (p) => fmtDate(p.date), sort: (p) => p.date },
            { key: 'party', label: 'Customer', render: (p) => party(s, p.partyId)?.name },
            { key: 'inv', label: 'Against', render: (p) => s.invoices.find((i) => i.id === p.againstId)?.no },
            { key: 'mode', label: 'Mode', render: (p) => p.mode },
            { key: 'amt', label: 'Amount', align: 'right', render: (p) => money(p.amount), sort: (p) => p.amount },
          ]} />
      )}

      {creating && (
        <Modal title="New sales document" wide onClose={() => setCreating(false)}>
          <DocForm kind="sales" primary="Create order" secondary="Save as quotation" onCancel={() => setCreating(false)}
            onSubmit={(d, quote) => {
              const ok = act((x) => {
                createSalesOrder(x, { date: d.date, customerId: d.partyId, warehouseId: d.warehouseId, lines: d.lines, notes: d.notes, custom: d.custom }, quote);
              }, (x) => {
                const so = x.salesOrders[0];
                return `${so.no} ${so.status === 'Pending approval' ? 'is above the approval limit and was sent for approval' : quote ? 'saved as quotation' : 'confirmed'}`;
              });
              if (ok) { setCreating(false); setTab('orders'); }
            }} />
        </Modal>
      )}

      {open && <OrderModal order={open} onClose={() => setOpenId(null)} onReceive={(i) => { setOpenId(null); setReceiptFor(i); }} />}
      {receiptFor && <ReceiptModal inv={receiptFor} onClose={() => setReceiptFor(null)} />}
    </>
  );
}

function OrderModal({ order, onClose, onReceive }: { order: SalesOrder; onClose: () => void; onReceive: (i: Invoice) => void }) {
  const { s, act } = useStore();
  const [date, setDate] = useState(today());
  const cust = party(s, order.customerId)!;
  const inv = s.invoices.find((i) => i.id === order.invoiceId);
  const t = docTotals(s, order.customerId, order.lines);
  const approval = s.approvals.find((a) => a.docId === order.id);
  const idx = order.status === 'Rejected' || order.status === 'Pending approval' ? 1
    : inv && inv.paid >= inv.total ? 5 : FLOW.indexOf(order.status) + 1;
  const short = order.lines.filter((l) => onHand(s, l.itemId, order.warehouseId) < l.qty);

  return (
    <Modal title={`Sales order ${order.no}`} wide onClose={onClose}>
      <Steps steps={FLOW} current={idx} failed={order.status === 'Rejected'} />
      <div className="grid-3 kv">
        <div><span className="muted small">Customer</span><div>{cust.name}</div><div className="muted small">{cust.gstin || 'Unregistered'} · {cust.state}</div></div>
        <div><span className="muted small">Date</span><div>{fmtDate(order.date)}</div></div>
        <div><span className="muted small">Warehouse</span><div>{s.warehouses.find((w) => w.id === order.warehouseId)?.name}</div></div>
        {Object.entries(order.custom).filter(([, v]) => v).map(([k, v]) => (
          <div key={k}><span className="muted small">{s.customFields.find((f) => f.key === k)?.label ?? k}</span><div>{v}</div></div>
        ))}
      </div>
      <table className="compact">
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">GST</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {order.lines.map((l, i) => {
            const it = item(s, l.itemId)!;
            return <tr key={i}><td>{it.name}<div className="muted small">HSN {it.hsn}</div></td><td className="num">{qty(l.qty)} {it.uom}</td><td className="num">{money(l.rate)}</td><td className="num">{l.gstRate}%</td><td className="num">{money(l.qty * l.rate)}</td></tr>;
          })}
        </tbody>
      </table>
      <div className="row end"><TaxBox t={t} /></div>
      {approval && (
        <p className="note">
          Approval: <Badge status={approval.status} /> {approval.status === 'Pending' ? `waiting for ${approval.approverRole}` : `by ${approval.decidedBy}`}
          {approval.comment && ` — “${approval.comment}”`}
        </p>
      )}
      {order.status === 'Confirmed' && short.length > 0 && (
        <p className="note bad">Short on stock: {short.map((l) => `${item(s, l.itemId)?.name} (have ${onHand(s, l.itemId, order.warehouseId)})`).join(', ')}. Receive a purchase or transfer stock first.</p>
      )}
      <div className="form-actions">
        {['Confirmed', 'Delivered'].includes(order.status) && <Field label="Posting date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
        <div className="spacer" />
        {order.status === 'Quotation' && (can(s, 'sales.create')
          ? <button className="btn primary" onClick={() => act((x) => confirmSalesOrder(x, order.id), 'Quotation converted to order')}>Convert to order</button>
          : <Locked what="Sales role needed" />)}
        {order.status === 'Confirmed' && (can(s, 'sales.deliver')
          ? <button className="btn primary" onClick={() => act((x) => deliverSalesOrder(x, order.id, date), 'Delivery posted: stock reduced, COGS booked')}>Deliver goods</button>
          : <Locked what="Sales or Store role needed" />)}
        {order.status === 'Delivered' && (can(s, 'sales.invoice')
          ? <button className="btn primary" onClick={() => act((x) => invoiceSalesOrder(x, order.id, date), 'GST invoice issued')}>Issue GST invoice</button>
          : <Locked what="Invoice permission needed" />)}
        {inv && <Link className="btn" to={`/sales/invoice/${inv.id}/print`}>Print invoice {inv.no}</Link>}
        {inv && inv.paid < inv.total && can(s, 'sales.receipt') && <button className="btn primary" onClick={() => onReceive(inv)}>Record receipt</button>}
      </div>
    </Modal>
  );
}

function ReceiptModal({ inv, onClose }: { inv: Invoice; onClose: () => void }) {
  const { s, act } = useStore();
  const due = round2(inv.total - inv.paid);
  const [amount, setAmount] = useState(due);
  const [mode, setMode] = useState<Payment['mode']>('UPI');
  const [date, setDate] = useState(today());
  return (
    <Modal title={`Receipt against ${inv.no}`} onClose={onClose}>
      <p className="muted">{party(s, inv.customerId)?.name} · balance {money(due)}</p>
      <div className="grid-3">
        <Field label="Amount"><input type="number" step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
        <Field label="Mode">
          <select value={mode} onChange={(e) => setMode(e.target.value as Payment['mode'])}>{['UPI', 'Bank', 'Cheque', 'Cash'].map((m) => <option key={m}>{m}</option>)}</select>
        </Field>
        <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      {mode === 'UPI' && <p className="note">UPI payment link (prototype): <code>upi://pay?pa=shreemetal@hdfc&am={amount}&tn={encodeURIComponent(inv.no)}</code></p>}
      <div className="form-actions">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => act((x) => recordReceipt(x, inv.id, amount, mode, date), 'Receipt recorded') && onClose()}>Record receipt</button>
      </div>
    </Modal>
  );
}
