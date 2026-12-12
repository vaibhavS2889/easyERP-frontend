import { useState } from 'react';
import { Badge, DataTable, Field, Locked, Modal, PageHeader, Stat, Tabs } from '../components/ui';
import { adjustStock, avgCost, can, item, onHand, stockValue, transferStock } from '../lib/engine';
import { compact, fmtDate, money, qty, today } from '../lib/format';
import type { Item, StockMove } from '../lib/types';
import { useStore } from '../store';

export default function Inventory() {
  const { s } = useStore();
  const [tab, setTab] = useState<'summary' | 'ledger' | 'batches'>('summary');
  const [wh, setWh] = useState('');
  const [modal, setModal] = useState<'transfer' | 'adjust' | null>(null);
  const [ledgerItem, setLedgerItem] = useState('');

  const low = s.items.filter((i) => onHand(s, i.id) < i.reorderLevel).length;
  const moves = [...s.stock].filter((m) => !ledgerItem || m.itemId === ledgerItem).filter((m) => !wh || m.warehouseId === wh)
    .sort((a, b) => b.date.localeCompare(a.date));
  const batches = s.stock.filter((m) => m.batch && m.qty > 0 && (!wh || m.warehouseId === wh));

  return (
    <>
      <PageHeader title="Inventory" sub="Stock ledger, batches, transfers and adjustments · weighted-average costing">
        {can(s, 'stock.adjust') ? (
          <>
            <button className="btn" onClick={() => setModal('transfer')}>Transfer</button>
            <button className="btn" onClick={() => setModal('adjust')}>Adjust / count</button>
          </>
        ) : <Locked what="Store or Owner can move stock" />}
      </PageHeader>
      <div className="stats">
        <Stat label="Stock value" value={compact(stockValue(s))} />
        <Stat label="Items" value={String(s.items.length)} />
        <Stat label="Below reorder level" value={String(low)} tone={low ? 'bad' : undefined} />
        <Stat label="Warehouses" value={String(s.warehouses.length)} />
      </div>
      <div className="row gap wrap">
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'summary', label: 'Stock summary' }, { key: 'ledger', label: 'Stock ledger' }, { key: 'batches', label: 'Batches / heats' }]} />
        <div className="spacer" />
        <select value={wh} onChange={(e) => setWh(e.target.value)} aria-label="Warehouse filter">
          <option value="">All warehouses</option>
          {s.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </div>

      {tab === 'summary' && (
        <DataTable<Item> rows={s.items} search={(i) => `${i.code} ${i.name}`} onRow={(i) => { setLedgerItem(i.id); setTab('ledger'); }}
          columns={[
            { key: 'code', label: 'Code', render: (i) => <strong>{i.code}</strong>, sort: (i) => i.code },
            { key: 'name', label: 'Item', render: (i) => i.name, sort: (i) => i.name },
            ...s.warehouses.filter((w) => !wh || w.id === wh).map((w) => ({
              key: w.id, label: w.name, align: 'right' as const, render: (i: Item) => qty(onHand(s, i.id, w.id)),
            })),
            { key: 'tot', label: 'Total', align: 'right', render: (i) => `${qty(onHand(s, i.id))} ${i.uom}`, sort: (i) => onHand(s, i.id) },
            { key: 'cost', label: 'Avg cost', align: 'right', render: (i) => money(avgCost(s, i.id)) },
            { key: 'val', label: 'Value', align: 'right', render: (i) => money(onHand(s, i.id) * avgCost(s, i.id)), sort: (i) => onHand(s, i.id) * avgCost(s, i.id) },
            { key: 'st', label: 'Level', render: (i) => <Badge status={onHand(s, i.id) < i.reorderLevel ? 'Low' : 'OK'} label={onHand(s, i.id) < i.reorderLevel ? `Below ${qty(i.reorderLevel)}` : 'OK'} /> },
          ]} />
      )}

      {tab === 'ledger' && (
        <>
          <div className="row gap">
            <select value={ledgerItem} onChange={(e) => setLedgerItem(e.target.value)} aria-label="Item filter">
              <option value="">All items</option>
              {s.items.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
            </select>
            {ledgerItem && <span className="muted">Closing balance: <strong>{qty(onHand(s, ledgerItem, wh || undefined))} {item(s, ledgerItem)?.uom}</strong></span>}
          </div>
          <DataTable<StockMove> rows={moves} pageSize={20} search={(m) => `${m.ref} ${m.kind} ${item(s, m.itemId)?.name} ${m.batch ?? ''}`}
            columns={[
              { key: 'date', label: 'Date', render: (m) => fmtDate(m.date), sort: (m) => m.date },
              { key: 'item', label: 'Item', render: (m) => item(s, m.itemId)?.name },
              { key: 'wh', label: 'Warehouse', render: (m) => s.warehouses.find((w) => w.id === m.warehouseId)?.name },
              { key: 'kind', label: 'Type', render: (m) => m.kind },
              { key: 'ref', label: 'Reference', render: (m) => m.ref },
              { key: 'batch', label: 'Batch', render: (m) => m.batch ?? '' },
              { key: 'in', label: 'In', align: 'right', render: (m) => (m.qty > 0 ? qty(m.qty) : '') },
              { key: 'out', label: 'Out', align: 'right', render: (m) => (m.qty < 0 ? qty(-m.qty) : '') },
              { key: 'rate', label: 'Rate', align: 'right', render: (m) => money(m.rate) },
            ]} />
        </>
      )}

      {tab === 'batches' && (
        <DataTable<StockMove> rows={batches} search={(m) => `${m.batch} ${item(s, m.itemId)?.name} ${m.ref}`}
          columns={[
            { key: 'b', label: 'Batch / heat no.', render: (m) => <strong>{m.batch}</strong>, sort: (m) => m.batch ?? '' },
            { key: 'date', label: 'Received', render: (m) => fmtDate(m.date), sort: (m) => m.date },
            { key: 'item', label: 'Item', render: (m) => item(s, m.itemId)?.name },
            { key: 'grade', label: 'Grade', render: (m) => item(s, m.itemId)?.custom.grade ?? '' },
            { key: 'ref', label: 'PO', render: (m) => m.ref },
            { key: 'q', label: 'Qty received', align: 'right', render: (m) => `${qty(m.qty)} ${item(s, m.itemId)?.uom}` },
            { key: 'r', label: 'Rate', align: 'right', render: (m) => money(m.rate) },
          ]} />
      )}

      {modal === 'transfer' && <TransferModal onClose={() => setModal(null)} />}
      {modal === 'adjust' && <AdjustModal onClose={() => setModal(null)} />}
    </>
  );
}

function TransferModal({ onClose }: { onClose: () => void }) {
  const { s, act } = useStore();
  const [it, setIt] = useState(s.items[0]?.id ?? '');
  const [from, setFrom] = useState(s.warehouses[0]?.id ?? '');
  const [to, setTo] = useState(s.warehouses[1]?.id ?? '');
  const [q, setQ] = useState(0);
  const [date, setDate] = useState(today());
  return (
    <Modal title="Stock transfer" onClose={onClose}>
      {s.warehouses.length < 2 && <p className="note bad">Add a second warehouse in Masters to transfer stock.</p>}
      <div className="grid-2">
        <Field label="Item"><select value={it} onChange={(e) => setIt(e.target.value)}>{s.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
        <Field label="Quantity" hint={`Available at source: ${qty(onHand(s, it, from))}`}><input type="number" value={q || ''} onChange={(e) => setQ(Number(e.target.value))} /></Field>
        <Field label="From"><select value={from} onChange={(e) => setFrom(e.target.value)}>{s.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        <Field label="To"><select value={to} onChange={(e) => setTo(e.target.value)}>{s.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <div className="form-actions">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => act((x) => transferStock(x, it, from, to, q, date), 'Stock transferred') && onClose()}>Transfer</button>
      </div>
    </Modal>
  );
}

function AdjustModal({ onClose }: { onClose: () => void }) {
  const { s, act } = useStore();
  const [it, setIt] = useState(s.items[0]?.id ?? '');
  const [wh, setWh] = useState(s.warehouses[0]?.id ?? '');
  const [counted, setCounted] = useState<number | ''>('');
  const [reason, setReason] = useState('Physical count');
  const [date, setDate] = useState(today());
  const book = onHand(s, it, wh);
  const delta = counted === '' ? 0 : Number(counted) - book;
  return (
    <Modal title="Stock count / adjustment" onClose={onClose}>
      <div className="grid-2">
        <Field label="Item"><select value={it} onChange={(e) => setIt(e.target.value)}>{s.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
        <Field label="Warehouse"><select value={wh} onChange={(e) => setWh(e.target.value)}>{s.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        <Field label="Counted quantity" hint={`Book quantity: ${qty(book)} · difference ${delta > 0 ? '+' : ''}${qty(delta)}`}><input type="number" value={counted} onChange={(e) => setCounted(e.target.value === '' ? '' : Number(e.target.value))} /></Field>
        <Field label="Reason"><select value={reason} onChange={(e) => setReason(e.target.value)}>{['Physical count', 'Scrap / damage', 'Cutting loss', 'Found in yard'].map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <p className="muted small">Posts to the stock ledger and a balanced journal against “Stock Adjustment” at average cost ({money(avgCost(s, it))}).</p>
      <div className="form-actions">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => act((x) => adjustStock(x, it, wh, delta, reason, date), 'Adjustment posted') && onClose()}>Post adjustment</button>
      </div>
    </Modal>
  );
}
