/**
 * Purchase and Sales. Both follow the same shape (party, order, goods, document, payment),
 * so one set of screens serves both, worded for each.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { all } from '../api/endpoints';
import {
  GST_RATES, INDIAN_STATES, type Order, type OrderLine, type OrderStatus, type Party, type StockRow, type TradeKind,
} from '../api/types';
import { ApiTable, Badge, Card, ErrorNote, Field, Locked, Modal, PageHeader, Tabs, useSubmit, type Tone } from '../components/ui';
import { dayOf, fmtDate, fmtDateTime, money, qty } from '../lib/format';
import { countryOptions, dialCode, splitMobile, type CountryCode } from '../lib/phone';
import { useDebounced, useLoad, useSession } from '../session';
import { ProductLink, useCatalog } from './shared';
import { SalesOrderProduction } from './Production';

// ─── Wording ───

const WORDS = {
  PURCHASE: {
    path: '/purchase', title: 'Purchase', order: 'purchase order', Order: 'Purchase order', short: 'PO',
    party: 'vendor', Party: 'Vendor', parties: 'Vendors', priceField: 'costPrice' as const,
    goods: 'receive', Goods: 'Receive goods', goodsDone: 'Received', goodsPast: 'received',
    doc: 'bill', Doc: 'Bill', docAction: 'bill', payWord: 'Pay vendor', paidWord: 'Paid to vendor',
    sub: 'Buy from vendors: raise a purchase order, get it approved, receive the goods into a warehouse, then record the vendor’s bill and your payment.',
    steps: ['Draft', 'Approved', 'Received', 'Billed', 'Paid'],
  },
  SALE: {
    path: '/sales', title: 'Sales', order: 'sales order', Order: 'Sales order', short: 'SO',
    party: 'customer', Party: 'Customer', parties: 'Customers', priceField: 'salePrice' as const,
    goods: 'deliver', Goods: 'Deliver goods', goodsDone: 'Delivered', goodsPast: 'delivered',
    doc: 'invoice', Doc: 'Invoice', docAction: 'invoice', payWord: 'Record payment', paidWord: 'Received from customer',
    sub: 'Sell to customers: send a quote, confirm the order, deliver from a warehouse, then raise the GST invoice and record the payment.',
    steps: ['Quote', 'Confirmed', 'Delivered', 'Invoiced', 'Paid'],
  },
};

/** One label and colour for where an order stands, in everyday words. */
export function orderStage(o: Pick<Order, 'kind' | 'status' | 'paymentStatus'>): { label: string; tone: Tone } {
  if (o.status === 'CLOSED') {
    if (o.paymentStatus === 'PAID') return { label: 'Paid', tone: 'good' };
    if (o.paymentStatus === 'PARTLY_PAID') return { label: 'Part paid', tone: 'warn' };
    return { label: o.kind === 'PURCHASE' ? 'To pay' : 'Awaiting payment', tone: 'warn' };
  }
  const map: Partial<Record<OrderStatus, [string, Tone]>> = {
    DRAFT: ['Draft', 'neutral'], PENDING_APPROVAL: ['Waiting for approval', 'warn'], APPROVED: ['To receive', 'info'],
    PARTIALLY_RECEIVED: ['Part received', 'info'], RECEIVED: ['To bill', 'warn'], REJECTED: ['Rejected', 'bad'],
    QUOTE: ['Quote', 'neutral'], CONFIRMED: ['To deliver', 'info'], PARTIALLY_DELIVERED: ['Part delivered', 'info'], DELIVERED: ['To invoice', 'warn'],
    CANCELLED: ['Cancelled', 'neutral'],
  };
  const [label, tone] = map[o.status] ?? [o.status, 'neutral'];
  return { label, tone };
}
const StageBadge = ({ o }: { o: Order }) => { const s = orderStage(o); return <Badge tone={s.tone}>{s.label}</Badge>; };

/** How many of the five steps are complete. */
function stepsDone(o: Order) {
  switch (o.status) {
    case 'DRAFT': case 'PENDING_APPROVAL': case 'REJECTED': case 'QUOTE': return 1;
    case 'APPROVED': case 'PARTIALLY_RECEIVED': case 'CONFIRMED': case 'PARTIALLY_DELIVERED': return 2;
    case 'RECEIVED': case 'DELIVERED': return 3;
    case 'CLOSED': return o.paymentStatus === 'PAID' ? 5 : 4;
    default: return 1;
  }
}

const rupee = (n: number) => money(n.toFixed(2));
const today = () => dayOf(new Date());

// ─── List page: orders and parties ───

const STATUSES: Record<TradeKind, OrderStatus[]> = {
  PURCHASE: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'REJECTED', 'CANCELLED'],
  SALE: ['QUOTE', 'CONFIRMED', 'PARTIALLY_DELIVERED', 'DELIVERED', 'CLOSED', 'CANCELLED'],
};

export default function TradeList({ kind }: { kind: TradeKind }) {
  const w = WORDS[kind];
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = params.get('tab') === 'parties' ? 'parties' : 'orders';
  return (
    <>
      <PageHeader title={w.title} sub={w.sub}>
        {tab === 'orders'
          ? <button className="btn primary" onClick={() => setParams({ new: '1' })}>+ New {kind === 'SALE' ? 'quote' : w.order}</button>
          : can.manageTrade ? <button className="btn primary" onClick={() => setParams({ tab: 'parties', new: '1' })}>+ New {w.party}</button> : <Locked what={`Managers and admins add ${w.party}s`} />}
      </PageHeader>
      <DemoOnlyNote />
      <Tabs value={tab} onChange={(t) => setParams(t === 'orders' ? {} : { tab: t })}
        tabs={[{ key: 'orders', label: kind === 'SALE' ? 'Quotes and orders' : 'Purchase orders' }, { key: 'parties', label: w.parties }]} />
      {tab === 'orders' ? <OrderList kind={kind} /> : <PartyList kind={kind} />}
      {tab === 'orders' && params.get('new') === '1' && (
        <OrderForm kind={kind} productId={params.get('productId') ?? undefined}
          onClose={() => setParams({})} onSaved={(o) => navigate(`${w.path}/${o.id}`)} />
      )}
    </>
  );
}

/** Shown only on the in-browser demo: on the live API, orders are stored by the backend. */
function DemoOnlyNote() {
  const { backend } = useSession();
  if (backend.mode !== 'demo') return null;
  return <p className="note small">Demo data: orders here are kept in this browser only.</p>;
}

function OrderList({ kind }: { kind: TradeKind }) {
  const w = WORDS[kind];
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [status, setStatus] = useState<OrderStatus | ''>((params.get('status') as OrderStatus) ?? '');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const list = useLoad((a) => a.orders(kind, { search: q || undefined, status: status || undefined, page, pageSize: 20 }), [kind, q, status, page]);
  return (
    <ApiTable
      page={list.data} loading={list.loading} error={list.error} rowKey={(o) => o.id} onPage={setPage}
      onRow={(o) => navigate(`${w.path}/${o.id}`)}
      empty={q || status ? 'Nothing matches.' : `No ${w.order}s yet.`}
      tools={<>
        <input className="search" placeholder={`Search number or ${w.party}…`} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search" />
        <select value={status} onChange={(e) => { setStatus(e.target.value as OrderStatus | ''); setPage(1); }} aria-label="Status">
          <option value="">Any status</option>
          {STATUSES[kind].map((s) => <option key={s} value={s}>{s === 'CLOSED' ? (kind === 'PURCHASE' ? 'Billed' : 'Invoiced') : orderStage({ kind, status: s, paymentStatus: null }).label}</option>)}
        </select>
      </>}
      columns={[
        { key: 'n', label: 'Number', render: (o) => <Link className="link mono" to={`${w.path}/${o.id}`} onClick={(e) => e.stopPropagation()}>{o.number}</Link> },
        { key: 'd', label: 'Date', render: (o) => fmtDate(o.orderDate) },
        { key: 'p', label: w.Party, render: (o) => o.party.name },
        { key: 'i', label: 'Items', render: (o) => <span className="muted">{o.lines.map((l) => l.product.sku).join(', ')}</span> },
        { key: 't', label: 'Total', align: 'right', render: (o) => <strong>{money(o.total)}</strong> },
        { key: 's', label: 'Status', render: (o) => <StageBadge o={o} /> },
      ]}
    />
  );
}

// ─── New or edit order ───

interface DraftLine { id?: string; productId: string; quantity: string; unitPrice: string; taxRate: string }

/** New order, edit of a draft or quote, or (`change`) a change to the items of an approved or confirmed order. */
function OrderForm({ kind, order, productId, change = false, onClose, onSaved }: { kind: TradeKind; order?: Order; productId?: string; change?: boolean; onClose: () => void; onSaved: (o: Order) => void }) {
  const w = WORDS[kind];
  const { api, notify, can } = useSession();
  const [reason, setReason] = useState('');
  const doneOf = (id?: string) => Number(order?.lines.find((l) => l.id === id)?.done ?? 0);
  const cat = useCatalog();
  const parties = useLoad((a) => all<Party>((p) => a.parties(kind, { ...p, isActive: true })), [kind]);
  const settings = useLoad((a) => a.tradeSettings(), []);
  const products = (cat.data?.products ?? []).filter((p) => p.isActive);
  const warehouses = (cat.data?.warehouses ?? []).filter((x) => x.isActive);
  const priceOf = (id: string) => products.find((p) => p.id === id)?.[w.priceField] ?? '0';

  const [partyId, setPartyId] = useState(order?.party.id ?? '');
  const [warehouseId, setWarehouseId] = useState(order?.warehouse.id ?? '');
  const [orderDate, setOrderDate] = useState(order?.orderDate ?? today());
  const [notes, setNotes] = useState(order?.notes ?? '');
  const [lines, setLines] = useState<DraftLine[]>(order
    ? order.lines.map((l) => ({ id: l.id, productId: l.product.id, quantity: l.quantity, unitPrice: l.unitPrice, taxRate: l.taxRate }))
    : [{ productId: productId ?? '', quantity: '', unitPrice: '', taxRate: '18' }]);
  const wh = warehouseId || warehouses.find((x) => x.code === 'MAIN')?.id || warehouses[0]?.id || '';
  const stock = useLoad((a) => (kind === 'SALE' && wh ? all<StockRow>((p) => a.stock({ ...p, warehouseId: wh })) : Promise.resolve([])), [kind, wh]);
  const onHand = (pid: string) => stock.data?.find((s) => s.product.id === pid)?.quantity ?? '0';

  // A new line's price comes from the item; the first line for a product given in the link is priced once loaded.
  const effective = lines.map((l) => ({ ...l, unitPrice: l.unitPrice === '' && l.productId ? priceOf(l.productId) ?? '' : l.unitPrice }));
  const set = (i: number, patch: Partial<DraftLine>) => setLines(effective.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const party = parties.data?.find((p) => p.id === partyId);
  const intra = party && settings.data ? party.state === settings.data.gstState : true;
  const totals = useMemo(() => {
    let sub = 0, tax = 0;
    for (const l of effective) {
      const a = Math.round(Number(l.quantity || 0) * Number(l.unitPrice || 0) * 100) / 100;
      sub += a;
      tax += Math.round(a * Number(l.taxRate)) / 100;
    }
    return { sub, tax, total: sub + tax };
  }, [effective]);
  const overLimit = kind === 'PURCHASE' && settings.data && totals.total > Number(settings.data.approvalLimit);

  const { busy, submit, fieldErrors: fe, general } = useSubmit(() => {
    const kept = effective.filter((l) => l.productId || l.quantity);
    if (order && change) return api.orderAction(kind, order.id, 'change', { reason: reason.trim(), lines: kept });
    const body = { partyId, warehouseId: wh, orderDate, notes: notes.trim() || null, lines: kept.map(({ id: _id, ...l }) => l) };
    return order ? api.updateOrder(kind, order.id, body) : api.createOrder(kind, body);
  }, (o) => { notify(change ? (o.changePending ? `${o.number}: change sent for approval` : `${o.number} changed`) : order ? `Saved ${o.number}` : `Created ${o.number}`); onSaved(o); });
  const reapproval = change && kind === 'PURCHASE' && !can.manageTrade && overLimit && totals.total > Number(order!.total) + 0.004;
  const lineErrors = Object.entries(fe).filter(([k]) => k.startsWith('lines'));

  return (
    <Modal title={change ? `Change ${order!.number}` : order ? `Edit ${order.number}` : kind === 'SALE' ? 'New quote' : 'New purchase order'} onClose={onClose} wide>
      <form onSubmit={submit}>
        <ErrorNote error={cat.error ?? parties.error} />
        {change && <p className="muted">Change quantities, rates or GST, or add items. Items already {kind === 'PURCHASE' ? 'received' : 'delivered'} stay: you can raise them but not go below what has {kind === 'PURCHASE' ? 'arrived' : 'left'}.</p>}
        <fieldset disabled={change} className="plain"><div className="grid-3">
          <Field label={`${w.Party} *`} error={fe.partyId} hint={party ? `${party.state}${party.gstin ? ` · GSTIN ${party.gstin}` : ''}` : undefined}>
            <select value={partyId} onChange={(e) => setPartyId(e.target.value)} required autoFocus>
              <option value="">Select a {w.party}…</option>
              {parties.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={kind === 'PURCHASE' ? 'Deliver to warehouse *' : 'Ship from warehouse *'} error={fe.warehouseId}>
            <select value={wh} onChange={(e) => setWarehouseId(e.target.value)} required>
              {warehouses.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
            </select>
          </Field>
          <Field label="Date *" error={fe.orderDate}><input type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} required /></Field>
        </div></fieldset>
        {parties.data && !parties.data.length && <p className="note">No {w.party}s yet. Add one on the {w.parties} tab first.</p>}

        <div className="lines">
          <table>
            <thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">Rate (₹)</th><th>GST</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>
              {effective.map((l, i) => {
                const p = products.find((x) => x.id === l.productId);
                const amount = Number(l.quantity || 0) * Number(l.unitPrice || 0);
                const short = kind === 'SALE' && p && Number(l.quantity) - doneOf(l.id) > Number(onHand(p.id));
                const moved = change ? doneOf(l.id) : 0;
                return (
                  <tr key={i}>
                    <td>
                      <select value={l.productId} onChange={(e) => set(i, { productId: e.target.value, unitPrice: '' })} aria-label={`Item ${i + 1}`} disabled={moved > 0}>
                        <option value="">Select an item…</option>
                        {products.map((x) => <option key={x.id} value={x.id}>{x.sku} · {x.name}</option>)}
                      </select>
                      {kind === 'SALE' && p && <div className={`field-hint ${short ? 'text-bad' : ''}`}>{qty(onHand(p.id))} {p.unit} in stock here{short ? ': not enough to deliver all of it' : ''}</div>}
                      {moved > 0 && p && <div className="field-hint">{qty(String(moved))} {p.unit} already {kind === 'PURCHASE' ? 'received' : 'delivered'}</div>}
                    </td>
                    <td className="num"><input type="number" min={moved || 0} step="any" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} aria-label={`Quantity ${i + 1}`} />{p && <span className="muted small"> {p.unit}</span>}</td>
                    <td className="num"><input type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value })} aria-label={`Rate ${i + 1}`} /></td>
                    <td>
                      <select value={l.taxRate} onChange={(e) => set(i, { taxRate: e.target.value })} aria-label={`GST ${i + 1}`} style={{ minWidth: 0, width: 80 }}>
                        {GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}
                      </select>
                    </td>
                    <td className="num">{rupee(amount)}</td>
                    <td>{effective.length > 1 && !moved && <button type="button" className="icon-btn" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(effective.filter((_, j) => j !== i))}>×</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="lines-foot">
            <button type="button" className="btn sm" onClick={() => setLines([...effective, { productId: '', quantity: '', unitPrice: '', taxRate: '18' }])}>+ Add item</button>
            <TaxBox sub={totals.sub} tax={totals.tax} intra={intra} />
          </div>
        </div>
        {lineErrors.length > 0 && <div className="note bad">{lineErrors.map(([k, m]) => <div key={k}>{lineLabel(k)}: {m[0]}</div>)}</div>}
        {change && fe.lines && <div className="note bad">{fe.lines.map((m) => <div key={m}>{m}</div>)}</div>}
        {change && <p className="muted small">Was {money(order!.total)}, now {rupee(totals.total)}.</p>}
        {reapproval && <p className="note">Over the {money(settings.data!.approvalLimit)} approval limit and bigger than before: a manager or admin must approve the change before more goods can be received.</p>}
        {!change && overLimit && <p className="note">Over the {money(settings.data!.approvalLimit)} approval limit: a manager or admin must approve it before the goods can be received.</p>}
        {change
          ? <Field label="Why is it changing? *" hint="Kept in the order's history, e.g. customer called for 10 more helmets" error={fe.reason}><input value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={1000} /></Field>
          : <Field label="Notes (optional)" error={fe.notes}><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>}
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : change ? (reapproval ? 'Send change for approval' : 'Save change') : order ? 'Save changes' : kind === 'SALE' ? 'Save quote' : 'Save draft'}</button>
        </div>
      </form>
    </Modal>
  );
}

const lineLabel = (k: string) => {
  const m = /^lines\.(\d+)\.(\w+)$/.exec(k);
  return m ? `Line ${Number(m[1]) + 1}, ${({ productId: 'item', quantity: 'quantity', unitPrice: 'rate', taxRate: 'GST' } as Record<string, string>)[m[2]] ?? m[2]}` : 'Items';
};

function TaxBox({ sub, tax, intra }: { sub: number; tax: number; intra: boolean }) {
  return (
    <dl className="taxbox">
      <dt>Taxable value</dt><dd>{rupee(sub)}</dd>
      {intra
        ? <><dt>CGST</dt><dd>{rupee(tax / 2)}</dd><dt>SGST</dt><dd>{rupee(tax / 2)}</dd></>
        : <><dt>IGST</dt><dd>{rupee(tax)}</dd></>}
      <dt className="total">Total</dt><dd className="total">{rupee(sub + tax)}</dd>
    </dl>
  );
}

// ─── One order ───

export function OrderDetail({ kind }: { kind: TradeKind }) {
  const w = WORDS[kind];
  const { id } = useParams();
  const { can } = useSession();
  const o = useLoad((a) => a.order(kind, id!), [kind, id]);
  const [open, setOpen] = useState<'' | 'edit' | 'change' | 'goods' | 'doc' | 'pay' | 'approve' | 'reject' | 'cancel' | 'submit' | 'confirm'>('');
  const done = () => { setOpen(''); o.reload(); };
  const back = <Link className="link small" to={w.path}>← All {kind === 'SALE' ? 'sales orders' : 'purchase orders'}</Link>;
  if (o.error && !o.data) return <>{back}<ErrorNote error={o.error} /></>;
  if (!o.data) return <p className="muted">Loading…</p>;
  const ord = o.data;
  const n = stepsDone(ord);
  const failed = ord.status === 'REJECTED' || ord.status === 'CANCELLED';
  const due = ord.document ? Number(ord.document.total) - Number(ord.paid) : 0;
  const goodsLeft = ord.lines.some((l) => Number(l.done) < Number(l.quantity));
  const anyDone = ord.lines.some((l) => Number(l.done) > 0);

  // The one thing to do next, as a sentence and a button.
  let next: ReactNode = null;
  const btn = (label: string, to: typeof open, primary = true) => <button type="button" className={primary ? 'btn primary' : 'btn'} onClick={() => setOpen(to)}>{label}</button>;
  const s = ord.status;
  if (s === 'DRAFT') next = <>{ord.needsApproval ? 'Over the approval limit: send it to a manager or admin.' : 'Within the approval limit: approving sends it straight to “to receive”.'} {btn(ord.needsApproval ? 'Send for approval' : 'Approve order', 'submit')}</>;
  else if (s === 'PENDING_APPROVAL' && ord.changePending) next = can.manageTrade ? <>This order was changed and is now over the approval limit. Approve the change, or reject it to put the items back. {btn('Approve change', 'approve')} {btn('Reject change', 'reject', false)}</> : <>The change is waiting for a manager or admin to approve it.</>;
  else if (s === 'PENDING_APPROVAL') next = can.manageTrade ? <>This order needs your approval. {btn('Approve', 'approve')} {btn('Reject', 'reject', false)}</> : <>Waiting for a manager or admin to approve it.</>;
  else if (s === 'REJECTED') next = <>Rejected. Change it and send it again. {btn('Edit order', 'edit')}</>;
  else if (s === 'QUOTE') next = <>When the customer accepts, confirm the order. {btn('Confirm order', 'confirm')}</>;
  else if (s === 'APPROVED' || s === 'CONFIRMED') next = <>{kind === 'PURCHASE' ? `When the goods arrive at ${ord.warehouse.name}, receive them: stock goes up.` : `When the goods leave ${ord.warehouse.name}, deliver them: stock goes down.`} {btn(w.Goods, 'goods')}</>;
  else if (s === 'PARTIALLY_RECEIVED' || s === 'PARTIALLY_DELIVERED') next = <>Some items are still to {w.goods}. {btn(`${w.Goods} (rest)`, 'goods')} {can.manageTrade && btn(kind === 'PURCHASE' ? 'Record bill now' : 'Invoice now', 'doc', false)}</>;
  else if (s === 'RECEIVED' || s === 'DELIVERED') next = can.manageTrade ? <>{kind === 'PURCHASE' ? 'All goods received. Record the vendor’s bill.' : 'All goods delivered. Raise the GST invoice.'} {btn(kind === 'PURCHASE' ? 'Record bill' : 'Raise invoice', 'doc')}</> : <>A manager or admin {kind === 'PURCHASE' ? 'records the bill' : 'raises the invoice'} next.</>;
  else if (s === 'CLOSED' && due > 0.004) next = can.manageTrade ? <>{rupee(due)} still {kind === 'PURCHASE' ? 'to pay' : 'to collect'}. {btn(w.payWord, 'pay')}</> : <>{rupee(due)} still {kind === 'PURCHASE' ? 'to pay' : 'to collect'}.</>;
  else if (s === 'CLOSED') next = <>Fully paid. Nothing left to do.</>;
  else if (s === 'CANCELLED') next = <>Cancelled. Nothing left to do.</>;

  return (
    <>
      {back}
      <PageHeader title={`${w.Order} ${ord.number}`} sub={<>{ord.party.name} · {fmtDate(ord.orderDate)} · {kind === 'PURCHASE' ? 'into' : 'from'} {ord.warehouse.name}</>}>
        <StageBadge o={ord} />
        {(s === 'DRAFT' || s === 'QUOTE' || s === 'REJECTED') && btn('Edit', 'edit', false)}
        {!ord.document && (kind === 'PURCHASE' ? ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED'] : ['CONFIRMED', 'PARTIALLY_DELIVERED', 'DELIVERED']).includes(s) && btn('Change order', 'change', false)}
        {kind === 'SALE' && ord.document && <Link className="btn" to={`${w.path}/${ord.id}/invoice`}>Print invoice</Link>}
        {can.manageTrade && !anyDone && s !== 'CANCELLED' && s !== 'CLOSED' && btn('Cancel order', 'cancel', false)}
      </PageHeader>
      <DemoOnlyNote />

      <ol className="steps" aria-label="Progress">
        {w.steps.map((label, i) => (
          <li key={label} className={i < n ? 'done' : failed && i === n ? 'failed' : i === n ? 'current' : ''}>
            <span className="dot">{i < n ? '✓' : failed && i === n ? '✕' : i + 1}</span>
            {failed && i === n ? (s === 'REJECTED' ? 'Rejected' : 'Cancelled') : s === 'PENDING_APPROVAL' && i === 1 ? 'Approval' : label}
          </li>
        ))}
      </ol>
      {next && <div className="note next-step">{next}</div>}

      <div className="grid-2-1">
        <Card title="Items">
          <div className="table-scroll">
            <table>
              <thead><tr><th>Item</th><th className="num">Ordered</th><th className="num">{w.goodsDone}</th><th className="num">Rate</th><th className="num">GST</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {ord.lines.map((l) => (
                  <tr key={l.id}>
                    <td><ProductLink p={l.product} />
                      {l.sources.some((x) => x.warehouse.id !== ord.warehouse.id) && <div className="muted small">{kind === 'PURCHASE' ? 'into' : 'from'} {l.sources.map((x) => `${x.warehouse.code} (${qty(x.quantity)})`).join(', ')}</div>}</td>
                    <td className="num">{qty(l.quantity)} {l.product.unit}</td>
                    <td className="num"><span className={Number(l.done) >= Number(l.quantity) ? 'text-good' : Number(l.done) > 0 ? 'text-warn' : 'muted'}>{qty(l.done)}</span></td>
                    <td className="num">{money(l.unitPrice)}</td>
                    <td className="num">{l.taxRate}%</td>
                    <td className="num">{money(l.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lines-foot">
            <span className="muted small">{ord.taxSplit === 'INTRA' ? `Same state (${ord.party.state}): CGST + SGST` : `Other state (${ord.party.state}): IGST`}</span>
            <TaxBox sub={Number(ord.subtotal)} tax={Number(ord.tax)} intra={ord.taxSplit === 'INTRA'} />
          </div>
          {ord.notes && <p className="muted small">Note: {ord.notes}</p>}
        </Card>

        <div className="col">
          <Card title={w.Doc}>
            {ord.document ? (
              <dl className="kv-grid">
                <dt>Number</dt><dd className="mono">{ord.document.number}</dd>
                <dt>Date</dt><dd>{fmtDate(ord.document.date)}</dd>
                <dt>Amount</dt><dd><strong>{money(ord.document.total)}</strong> <span className="muted small">incl. {money(ord.document.tax)} GST</span></dd>
                <dt>{w.paidWord}</dt><dd>{money(ord.paid)}</dd>
                <dt>Still due</dt><dd className={due > 0.004 ? 'text-warn' : 'text-good'}><strong>{rupee(Math.max(due, 0))}</strong></dd>
              </dl>
            ) : <p className="muted small">{kind === 'PURCHASE' ? 'Recorded once the goods are received. It covers what was received.' : 'Raised once the goods are delivered. It covers what was delivered.'}</p>}
            {ord.payments.length > 0 && (
              <ul className="plain small">
                {ord.payments.map((p) => <li key={p.id}>{fmtDate(p.date)} · <strong>{money(p.amount)}</strong>{p.reference ? ` · ${p.reference}` : ''}</li>)}
              </ul>
            )}
          </Card>
          {kind === 'SALE' && <SalesOrderProduction order={ord} />}
          <Card title="History">
            <ul className="history">
              {[...ord.history].reverse().map((h, i) => (
                <li key={i}><strong>{h.action}</strong>{h.note && <div className="muted small">{h.note}</div>}<div className="muted small">{h.by} · {fmtDateTime(h.at)}</div></li>
              ))}
            </ul>
            {anyDone && <Link className="link small" to={`/movements?productId=${ord.lines[0].product.id}`}>See the stock entries</Link>}
          </Card>
        </div>
      </div>

      {open === 'edit' && <OrderForm kind={kind} order={ord} onClose={() => setOpen('')} onSaved={done} />}
      {open === 'change' && <OrderForm kind={kind} order={ord} change onClose={() => setOpen('')} onSaved={done} />}
      {open === 'goods' && goodsLeft && <GoodsForm kind={kind} order={ord} onClose={() => setOpen('')} onSaved={done} />}
      {open === 'doc' && <DocForm kind={kind} order={ord} onClose={() => setOpen('')} onSaved={done} />}
      {open === 'pay' && <PaymentForm kind={kind} order={ord} due={due} onClose={() => setOpen('')} onSaved={done} />}
      {(open === 'approve' || open === 'reject' || open === 'cancel' || open === 'submit' || open === 'confirm') &&
        <ActionForm kind={kind} order={ord} action={open} onClose={() => setOpen('')} onSaved={done} />}
    </>
  );
}

function ActionForm({ kind, order, action, onClose, onSaved }: { kind: TradeKind; order: Order; action: 'approve' | 'reject' | 'cancel' | 'submit' | 'confirm'; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [note, setNote] = useState('');
  const text = {
    submit: [order.needsApproval ? 'Send for approval' : 'Approve order', order.needsApproval ? `The total ${money(order.total)} is over the approval limit, so a manager or admin will be asked to approve it.` : `The total ${money(order.total)} is within the approval limit, so it is approved now and ready to receive.`, order.needsApproval ? 'Send' : 'Approve'],
    approve: order.changePending
      ? ['Approve change', `Approve the change to ${order.number}? It is now ${money(order.total)}; the last entry in History shows what changed.`, 'Approve change']
      : ['Approve order', `Approve ${order.number} for ${money(order.total)} from ${order.party.name}? The goods can then be received.`, 'Approve'],
    reject: order.changePending
      ? ['Reject change', 'The items go back to how they were before the change. Say why.', 'Reject change']
      : ['Reject order', 'Say why, so the person who raised it can fix it and send it again.', 'Reject'],
    cancel: ['Cancel order', 'No goods have moved yet. Cancelling can’t be undone.', 'Cancel order'],
    confirm: ['Confirm order', `The customer accepted the quote for ${money(order.total)}. The goods can then be delivered.`, 'Confirm'],
  }[action];
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.orderAction(kind, order.id, action, note.trim() ? { note: note.trim() } : {}),
    (o) => { notify(`${o.number}: ${orderStage(o).label}`); onSaved(); },
  );
  return (
    <Modal title={text[0]} onClose={onClose}>
      <form onSubmit={submit}>
        <p>{text[1]}</p>
        {action !== 'submit' && (
          <Field label={action === 'reject' ? 'Reason *' : 'Note (optional)'} error={fe.note}>
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} required={action === 'reject'} autoFocus />
          </Field>
        )}
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Back</button>
          <button className={action === 'reject' || action === 'cancel' ? 'btn danger' : 'btn primary'} disabled={busy}>{busy ? 'Saving…' : text[2]}</button>
        </div>
      </form>
    </Modal>
  );
}

function GoodsForm({ kind, order, onClose, onSaved }: { kind: TradeKind; order: Order; onClose: () => void; onSaved: () => void }) {
  const w = WORDS[kind];
  const sale = kind === 'SALE';
  const { api, notify } = useSession();
  const open = order.lines.filter((l) => Number(l.done) < Number(l.quantity));
  const left = (l: OrderLine) => String(Math.round((Number(l.quantity) - Number(l.done)) * 1000) / 1000);
  const [q, setQ] = useState<Record<string, string>>(Object.fromEntries(open.map((l) => [l.id, left(l)])));
  const [note, setNote] = useState('');
  const [whId, setWhId] = useState(order.warehouse.id);
  const cat = useCatalog();
  // Stock of this order's items in every warehouse, so a sale can be sent from wherever the goods are.
  const stock = useLoad((a) => (sale ? all<StockRow>((p) => a.stock(p)) : Promise.resolve([] as StockRow[])), [sale]);
  const onHand = (pid: string, wid: string) => Number(stock.data?.find((s) => s.product.id === pid && s.warehouse.id === wid)?.quantity ?? 0);
  const warehouses = (cat.data?.warehouses ?? []).filter((x) => x.isActive || x.id === order.warehouse.id);
  const whName = (id: string) => warehouses.find((x) => x.id === id)?.name ?? order.warehouse.name;
  const elsewhere = (pid: string) => warehouses.filter((x) => x.id !== whId && onHand(pid, x.id) > 0).map((x) => `${qty(onHand(pid, x.id))} in ${x.code}`);
  const shortLines = sale && stock.data ? open.filter((l) => Number(q[l.id] || 0) > onHand(l.product.id, whId)) : [];
  // A warehouse that has everything this delivery needs, to suggest when the chosen one doesn't.
  const better = shortLines.length ? warehouses.find((x) => x.id !== whId && open.every((l) => Number(q[l.id] || 0) <= onHand(l.product.id, x.id))) : undefined;
  const { busy, submit, general, fieldErrors: fe } = useSubmit(() => api.orderAction(kind, order.id, w.goods, {
    lines: open.filter((l) => Number(q[l.id]) > 0).map((l) => ({ lineId: l.id, quantity: q[l.id] })), note: note.trim() || null,
    ...(whId !== order.warehouse.id ? { warehouseId: whId } : {}),
  }), (o) => { notify(`${o.number}: goods ${w.goodsPast}. Stock updated.`); onSaved(); });
  return (
    <Modal title={`${w.Goods}: ${order.number}`} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="row gap wrap" style={{ alignItems: 'flex-end' }}>
          <Field label={sale ? 'Send from warehouse' : 'Receive into warehouse'} hint={whId !== order.warehouse.id ? `The order says ${order.warehouse.name}` : undefined} error={fe.warehouseId}>
            <select value={whId} onChange={(e) => setWhId(e.target.value)} style={{ minWidth: 240 }}>
              {warehouses.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
            </select>
          </Field>
          <p className="muted" style={{ flex: 1, minWidth: 240 }}>
            {sale ? `Each item is taken out of ${whName(whId)} as “Goods out”, with ${order.number} as the reference.` : `Each item is added to ${whName(whId)} as “Goods in”, with ${order.number} as the reference.`}
          </p>
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Item</th><th className="num">Ordered</th><th className="num">Already {w.goodsPast}</th>{sale && <th className="num">In {warehouses.find((x) => x.id === whId)?.code ?? 'stock'}</th>}<th className="num">{sale ? 'Sending now' : 'Arrived now'}</th></tr></thead>
            <tbody>
              {open.map((l) => {
                const short = shortLines.includes(l);
                const other = sale && stock.data ? elsewhere(l.product.id) : [];
                return (
                  <tr key={l.id}>
                    <td><strong className="mono">{l.product.sku}</strong> <span className="muted small">{l.product.name}</span>
                      {short && <div className="small text-bad">Only {qty(onHand(l.product.id, whId))} {l.product.unit} here{other.length ? `; ${other.join(', ')}` : '; none in any other warehouse'}</div>}
                    </td>
                    <td className="num">{qty(l.quantity)} {l.product.unit}</td>
                    <td className="num">{qty(l.done)}</td>
                    {sale && <td className={`num ${short ? 'text-bad' : ''}`}>{stock.data ? qty(onHand(l.product.id, whId)) : '…'}</td>}
                    <td className="num"><input type="number" min="0" step="any" max={left(l)} value={q[l.id]} onChange={(e) => setQ({ ...q, [l.id]: e.target.value })} aria-label={`${l.product.sku} quantity`} style={{ width: 110, textAlign: 'right' }} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {shortLines.length > 0 && (
          <div className="note bad">
            Not enough stock in {whName(whId)} for {shortLines.map((l) => l.product.sku).join(', ')}.{' '}
            {better
              ? <>{better.name} has everything: <button type="button" className="btn sm" onClick={() => setWhId(better.id)}>Send from {better.code}</button></>
              : open.some((l) => !shortLines.includes(l) && Number(q[l.id] || 0) > 0)
                ? <>Send the rest now and deliver {shortLines.map((l) => l.product.sku).join(', ')} later, from another warehouse or after a transfer:{' '}
                  <button type="button" className="btn sm" onClick={() => setQ({ ...q, ...Object.fromEntries(shortLines.map((l) => [l.id, '0'])) })}>Leave {shortLines.length === 1 ? shortLines[0].product.sku : 'those items'} for later</button></>
                : 'Pick another warehouse above, lower the quantity, or move stock here with a transfer first.'}
          </div>
        )}
        <Field label="Note (optional)" hint={sale ? 'e.g. vehicle number, delivery challan' : 'e.g. delivery challan number, damaged cartons'} error={fe.note}><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {Object.keys(fe).length > 0 && !fe.note && !fe.warehouseId && <div className="note bad">{Object.values(fe)[0][0]}</div>}
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || shortLines.length > 0}>{busy ? 'Saving…' : sale ? 'Deliver from stock' : 'Receive into stock'}</button>
        </div>
      </form>
    </Modal>
  );
}

function DocForm({ kind, order, onClose, onSaved }: { kind: TradeKind; order: Order; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [number, setNumber] = useState('');
  const [date, setDate] = useState(today());
  const covered = order.lines.filter((l) => Number(l.done) > 0);
  let sub = 0, tax = 0;
  for (const l of covered) { const a = Math.round(Number(l.done) * Number(l.unitPrice) * 100) / 100; sub += a; tax += Math.round(a * Number(l.taxRate)) / 100; }
  const partial = order.lines.some((l) => Number(l.done) < Number(l.quantity));
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.orderAction(kind, order.id, kind === 'PURCHASE' ? 'bill' : 'invoice', kind === 'PURCHASE' ? { number: number.trim(), date } : { date }),
    (o) => { notify(kind === 'PURCHASE' ? `Bill ${o.document?.number} recorded` : `Invoice ${o.document?.number} raised`); onSaved(); },
  );
  return (
    <Modal title={kind === 'PURCHASE' ? `Record bill: ${order.number}` : `Raise invoice: ${order.number}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">{kind === 'PURCHASE'
          ? 'Enter the bill the vendor sent. Its amount is worked out from what you received, so you only pay for goods that arrived.'
          : 'The invoice covers what was delivered. The number is given automatically.'}</p>
        <div className="grid-2">
          {kind === 'PURCHASE' && <Field label="Vendor’s bill number *" error={fe.number}><input value={number} onChange={(e) => setNumber(e.target.value)} required autoFocus /></Field>}
          <Field label={kind === 'PURCHASE' ? 'Bill date *' : 'Invoice date *'} error={fe.date}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
        </div>
        <div className="lines-foot"><span className="muted small">{covered.length} item{covered.length === 1 ? '' : 's'}, as {kind === 'PURCHASE' ? 'received' : 'delivered'}</span><TaxBox sub={sub} tax={tax} intra={order.taxSplit === 'INTRA'} /></div>
        {partial && <p className="note">Not everything was {kind === 'PURCHASE' ? 'received' : 'delivered'}. {kind === 'PURCHASE' ? 'Recording the bill' : 'Invoicing'} now closes the order: the rest won’t be {kind === 'PURCHASE' ? 'received' : 'delivered'}.</p>}
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : kind === 'PURCHASE' ? 'Record bill' : 'Raise invoice'}</button>
        </div>
      </form>
    </Modal>
  );
}

function PaymentForm({ kind, order, due, onClose, onSaved }: { kind: TradeKind; order: Order; due: number; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [amount, setAmount] = useState(due.toFixed(2));
  const [date, setDate] = useState(today());
  const [reference, setReference] = useState('');
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.orderAction(kind, order.id, 'payments', { amount, date, reference: reference.trim() || null }),
    (o) => { notify(`${money(amount)} ${kind === 'PURCHASE' ? 'paid to' : 'received from'} ${o.party.name}`); onSaved(); },
  );
  return (
    <Modal title={kind === 'PURCHASE' ? `Pay ${order.party.name}` : `Payment from ${order.party.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">{rupee(due)} is due on {kind === 'PURCHASE' ? 'bill' : 'invoice'} {order.document?.number}. A part payment is fine.</p>
        <div className="grid-3">
          <Field label="Amount (₹) *" error={fe.amount}><input type="number" min="0.01" step="0.01" max={due.toFixed(2)} value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus /></Field>
          <Field label="Date *" error={fe.date}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
          <Field label="Reference" hint="UPI, cheque or bank ref" error={fe.reference}><input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        </div>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Tax invoice, ready to print ───

export function InvoicePrint() {
  const { id } = useParams();
  const { company, backend } = useSession();
  const o = useLoad((a) => Promise.all([a.order('SALE', id!), a.tradeSettings()]), [id]);
  if (o.error) return <ErrorNote error={o.error} />;
  if (!o.data) return <p className="muted">Loading…</p>;
  const [ord, s] = o.data;
  if (!ord.document) return <><Link className="link small" to={`/sales/${ord.id}`}>← Back</Link><p>No invoice has been raised for {ord.number} yet.</p></>;
  const rows = ord.lines.filter((l) => Number(l.done) > 0).map((l) => {
    const taxable = Math.round(Number(l.done) * Number(l.unitPrice) * 100) / 100;
    return { l, taxable, tax: Math.round(taxable * Number(l.taxRate)) / 100 };
  });
  const intra = ord.taxSplit === 'INTRA';
  const shippedFrom = [...new Set(rows.flatMap(({ l }) => l.sources.map((x) => x.warehouse.name)))];
  return (
    <>
      <div className="row between no-print">
        <Link className="link small" to={`/sales/${ord.id}`}>← Back to {ord.number}</Link>
        <button type="button" className="btn primary" onClick={() => window.print()}>Print or save as PDF</button>
      </div>
      <article className="invoice">
        <header className="row between">
          <div><h1>{company?.name}</h1><div className="muted">State: {s.gstState}</div></div>
          <div className="right"><h2>Tax invoice</h2><div>No. <strong>{ord.document.number}</strong></div><div>Date {fmtDate(ord.document.date)}</div><div className="muted small">Order {ord.number}</div></div>
        </header>
        <section className="grid-2">
          <div><div className="muted small">Bill to</div><strong>{ord.party.name}</strong><div>{ord.party.gstin ? `GSTIN ${ord.party.gstin}` : 'Unregistered'}</div><div>{ord.party.state}</div></div>
          <div><div className="muted small">Place of supply</div><div>{ord.party.state}</div><div className="muted small">Shipped from {shippedFrom.length ? shippedFrom.join(', ') : ord.warehouse.name}</div></div>
        </section>
        <table>
          <thead><tr><th>#</th><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Taxable value</th><th className="num">GST</th>{intra ? <><th className="num">CGST</th><th className="num">SGST</th></> : <th className="num">IGST</th>}<th className="num">Total</th></tr></thead>
          <tbody>
            {rows.map(({ l, taxable, tax }, i) => (
              <tr key={l.id}>
                <td>{i + 1}</td><td>{l.product.name} <span className="muted small mono">{l.product.sku}</span>
                  {shippedFrom.length > 1 && <div className="muted small">from {l.sources.map((s) => (l.sources.length > 1 ? `${s.warehouse.name} (${qty(s.quantity)})` : s.warehouse.name)).join(', ')}</div>}</td>
                <td className="num">{qty(l.done)} {l.product.unit}</td><td className="num">{money(l.unitPrice)}</td><td className="num">{rupee(taxable)}</td><td className="num">{l.taxRate}%</td>
                {intra ? <><td className="num">{rupee(tax / 2)}</td><td className="num">{rupee(tax / 2)}</td></> : <td className="num">{rupee(tax)}</td>}
                <td className="num">{rupee(taxable + tax)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row between invoice-foot">
          <div className="muted small">Paid so far {money(ord.paid)}{backend.mode === 'demo' && <><br />Sample invoice from the easyERP demo. Not a valid tax document.</>}</div>
          <TaxBox sub={Number(ord.document.subtotal)} tax={Number(ord.document.tax)} intra={intra} />
        </div>
      </article>
    </>
  );
}

// ─── Vendors and customers ───

function PartyList({ kind }: { kind: TradeKind }) {
  const w = WORDS[kind];
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Party | null>(null);
  const q = useDebounced(search);
  const list = useLoad((a) => a.parties(kind, { search: q || undefined, page, pageSize: 20 }), [kind, q, page]);
  return (
    <>
      <ApiTable
        page={list.data} loading={list.loading} error={list.error} rowKey={(p) => p.id} onPage={setPage}
        empty={q ? 'Nothing matches.' : `No ${w.party}s yet.`}
        tools={<input className="search" placeholder="Search name, GSTIN or state…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search" />}
        columns={[
          { key: 'n', label: 'Name', render: (p) => <strong>{p.name}</strong> },
          { key: 's', label: 'State', render: (p) => p.state },
          { key: 'g', label: 'GSTIN', render: (p) => (p.gstin ? <span className="mono">{p.gstin}</span> : <span className="muted">Unregistered</span>) },
          { key: 'c', label: 'Contact', render: (p) => <span className="small">{[p.phone, p.email].filter(Boolean).join(' · ') || '—'}</span> },
          { key: 'a', label: '', render: (p) => (
            <div className="row gap">
              <Link className="link small" to={`${w.path}?search=${encodeURIComponent(p.name)}`} onClick={(e) => e.stopPropagation()}>Orders</Link>
              {can.manageTrade && <button type="button" className="link small" onClick={() => setEditing(p)}>Edit</button>}
            </div>
          ) },
        ]}
      />
      {(params.get('new') === '1' || editing) && (
        <PartyForm kind={kind} party={editing ?? undefined} onClose={() => { setEditing(null); setParams({ tab: 'parties' }); }}
          onSaved={() => { setEditing(null); setParams({ tab: 'parties' }); list.reload(); }} />
      )}
    </>
  );
}

function PartyForm({ kind, party, onClose, onSaved }: { kind: TradeKind; party?: Party; onClose: () => void; onSaved: () => void }) {
  const w = WORDS[kind];
  const { api, notify } = useSession();
  const start = splitMobile(party?.phone);
  const [country, setCountry] = useState<CountryCode>(start.country);
  const countries = useMemo(countryOptions, []);
  const [f, setF] = useState({ name: party?.name ?? '', state: party?.state ?? 'Maharashtra', gstin: party?.gstin ?? '', phone: start.national, email: party?.email ?? '', address: party?.address ?? '' });
  // A number typed with its own + code keeps it; otherwise the chosen country's code goes in front.
  const phone = f.phone.trim() ? (f.phone.trim().startsWith('+') ? f.phone.trim() : `${dialCode(country)} ${f.phone.trim()}`) : null;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { busy, submit, fieldErrors: fe, general } = useSubmit(() => {
    const body = { name: f.name.trim(), state: f.state, gstin: f.gstin.trim() || null, phone, email: f.email.trim() || null, address: f.address.trim() || null };
    return party ? api.updateParty(kind, party.id, body) : api.createParty(kind, body);
  }, (p) => { notify(party ? `Saved ${p.name}` : `Added ${p.name}`); onSaved(); });
  return (
    <Modal title={party ? `Edit ${party.name}` : `New ${w.party}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name *" error={fe.name}><input value={f.name} onChange={set('name')} required autoFocus /></Field>
        <div className="grid-2">
          <Field label="State *" hint="Decides CGST + SGST or IGST" error={fe.state}>
            <select value={f.state} onChange={set('state')}>{INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}</select>
          </Field>
          <Field label="GSTIN" hint="Leave empty if unregistered" error={fe.gstin}><input value={f.gstin} onChange={set('gstin')} maxLength={15} /></Field>
          <Field label={kind === 'SALE' ? 'Mobile number *' : 'Mobile number'} hint={kind === 'SALE' ? 'With the country, for SMS updates when goods are delivered' : 'Optional. With the country, e.g. India +91'} error={fe.phone}>
            <span className="row gap">
              <select value={country} onChange={(e) => setCountry(e.target.value as CountryCode)} aria-label="Country code" style={{ width: 120, minWidth: 0 }}>
                {countries.map((c) => <option key={c.code} value={c.code}>{c.code === country ? `${c.code} ${dialCode(c.code)}` : c.label}</option>)}
              </select>
              <input type="tel" inputMode="tel" autoComplete="tel-national" value={f.phone} onChange={set('phone')} required={kind === 'SALE'} maxLength={20} style={{ flex: 1 }} aria-label="Mobile number" />
            </span>
          </Field>
          <Field label="Email" error={fe.email}><input type="email" value={f.email} onChange={set('email')} /></Field>
        </div>
        <Field label="Address" error={fe.address}><textarea rows={2} value={f.address} onChange={set('address')} /></Field>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : party ? 'Save changes' : `Add ${w.party}`}</button>
        </div>
      </form>
    </Modal>
  );
}

