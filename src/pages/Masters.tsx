import { useState } from 'react';
import { CustomFieldInputs, DataTable, Field, Modal, PageHeader, Tabs } from '../components/ui';
import { can, onHand, outstanding, PLAN_LIMITS, saveItem, saveParty, saveWarehouse, STATE_NAMES, uid } from '../lib/engine';
import { money, qty } from '../lib/format';
import type { Item, Party, Warehouse } from '../lib/types';
import { useStore } from '../store';

type Tab = 'items' | 'customers' | 'vendors' | 'warehouses';

export default function Masters() {
  const { s } = useStore();
  const [tab, setTab] = useState<Tab>('items');
  const [editItem, setEditItem] = useState<Item | null>(null);
  const [editParty, setEditParty] = useState<Party | null>(null);
  const [addWh, setAddWh] = useState(false);
  const editable = can(s, 'master.edit');
  const customers = s.parties.filter((p) => p.kind === 'customer');
  const vendors = s.parties.filter((p) => p.kind === 'vendor');
  const itemFields = s.customFields.filter((f) => f.entity === 'item');
  const custFields = s.customFields.filter((f) => f.entity === (tab === 'vendors' ? 'vendor' : 'customer'));

  const newParty = (kind: Party['kind']): Party => ({ id: uid(kind[0]), kind, name: '', gstin: '', state: s.company.state, phone: '', email: '', creditDays: 30, custom: {} });
  const partyCols = (kind: Party['kind']) => [
    { key: 'name', label: 'Name', render: (p: Party) => <strong>{p.name}</strong>, sort: (p: Party) => p.name },
    { key: 'gstin', label: 'GSTIN', render: (p: Party) => p.gstin || <span className="muted">Unregistered</span> },
    { key: 'state', label: 'State', render: (p: Party) => p.state, sort: (p: Party) => p.state },
    { key: 'cd', label: 'Credit days', align: 'right' as const, render: (p: Party) => p.creditDays },
    ...custFields.map((f) => ({ key: f.key, label: f.label, render: (p: Party) => p.custom[f.key] ?? '' })),
    {
      key: 'bal', label: kind === 'customer' ? 'Receivable' : 'Payable', align: 'right' as const,
      render: (p: Party) => money(outstanding(kind === 'customer' ? s.invoices.filter((i) => i.customerId === p.id) : s.bills.filter((b) => b.vendorId === p.id))),
    },
  ];

  return (
    <>
      <PageHeader title="Masters" sub="Items, customers, vendors and warehouses">
        {editable && tab === 'items' && <button className="btn primary" onClick={() => setEditItem({ id: uid('it'), code: '', name: '', hsn: '', uom: 'nos', gstRate: 18, salePrice: 0, purchasePrice: 0, reorderLevel: 0, custom: {} })}>+ New item</button>}
        {editable && tab === 'customers' && <button className="btn primary" onClick={() => setEditParty(newParty('customer'))}>+ New customer</button>}
        {editable && tab === 'vendors' && <button className="btn primary" onClick={() => setEditParty(newParty('vendor'))}>+ New vendor</button>}
        {editable && tab === 'warehouses' && <button className="btn primary" onClick={() => setAddWh(true)}>+ New warehouse</button>}
      </PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'items', label: 'Items', count: s.items.length }, { key: 'customers', label: 'Customers', count: customers.length },
        { key: 'vendors', label: 'Vendors', count: vendors.length }, { key: 'warehouses', label: 'Warehouses', count: s.warehouses.length },
      ]} />

      {tab === 'items' && (
        <DataTable<Item> rows={s.items} search={(i) => `${i.code} ${i.name} ${i.hsn} ${Object.values(i.custom).join(' ')}`} onRow={editable ? (i) => setEditItem(i) : undefined}
          columns={[
            { key: 'code', label: 'Code', render: (i) => <strong>{i.code}</strong>, sort: (i) => i.code },
            { key: 'name', label: 'Name', render: (i) => i.name, sort: (i) => i.name },
            { key: 'hsn', label: 'HSN', render: (i) => i.hsn },
            { key: 'uom', label: 'UoM', render: (i) => i.uom },
            { key: 'gst', label: 'GST', align: 'right', render: (i) => `${i.gstRate}%` },
            ...itemFields.map((f) => ({ key: f.key, label: f.label, render: (i: Item) => i.custom[f.key] ?? '' })),
            { key: 'sp', label: 'Sale price', align: 'right', render: (i) => money(i.salePrice), sort: (i) => i.salePrice },
            { key: 'oh', label: 'On hand', align: 'right', render: (i) => qty(onHand(s, i.id)), sort: (i) => onHand(s, i.id) },
          ]} />
      )}
      {tab === 'customers' && <DataTable<Party> rows={customers} search={(p) => `${p.name} ${p.gstin} ${p.state}`} onRow={editable ? setEditParty : undefined} columns={partyCols('customer')} />}
      {tab === 'vendors' && <DataTable<Party> rows={vendors} search={(p) => `${p.name} ${p.gstin} ${p.state}`} onRow={editable ? setEditParty : undefined} columns={partyCols('vendor')} />}
      {tab === 'warehouses' && (
        <>
          <p className="muted small">{s.warehouses.length} of {PLAN_LIMITS[s.company.plan].warehouses} warehouses allowed on the {s.company.plan} plan.</p>
          <DataTable<Warehouse> rows={s.warehouses} columns={[
            { key: 'n', label: 'Name', render: (w) => <strong>{w.name}</strong> },
            { key: 'c', label: 'City', render: (w) => w.city },
            { key: 'i', label: 'Items in stock', align: 'right', render: (w) => s.items.filter((i) => onHand(s, i.id, w.id) > 0).length },
          ]} />
        </>
      )}

      {editItem && <ItemModal value={editItem} onClose={() => setEditItem(null)} />}
      {editParty && <PartyModal value={editParty} onClose={() => setEditParty(null)} />}
      {addWh && <WarehouseModal onClose={() => setAddWh(false)} />}
    </>
  );
}

function ItemModal({ value, onClose }: { value: Item; onClose: () => void }) {
  const { s, act } = useStore();
  const [v, setV] = useState(value);
  const num = (k: keyof Item) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: Number(e.target.value) });
  return (
    <Modal title={value.code ? `Edit ${value.code}` : 'New item'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (act((x) => saveItem(x, v), 'Item saved')) onClose(); }}>
        <div className="grid-2">
          <Field label="Code"><input required value={v.code} onChange={(e) => setV({ ...v, code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Name"><input required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label="HSN / SAC"><input value={v.hsn} onChange={(e) => setV({ ...v, hsn: e.target.value })} /></Field>
          <Field label="Unit"><select value={v.uom} onChange={(e) => setV({ ...v, uom: e.target.value })}>{['nos', 'kg', 'mtr', 'tonne', 'box', 'pair', 'set'].map((u) => <option key={u}>{u}</option>)}</select></Field>
          <Field label="GST rate"><select value={v.gstRate} onChange={(e) => setV({ ...v, gstRate: Number(e.target.value) })}>{[0, 5, 12, 18, 28].map((r) => <option key={r} value={r}>{r}%</option>)}</select></Field>
          <Field label="Reorder level"><input type="number" value={v.reorderLevel} onChange={num('reorderLevel')} /></Field>
          <Field label="Purchase price"><input type="number" step="0.01" value={v.purchasePrice} onChange={num('purchasePrice')} /></Field>
          <Field label="Sale price"><input type="number" step="0.01" value={v.salePrice} onChange={num('salePrice')} /></Field>
        </div>
        <CustomFieldInputs s={s} entity="item" values={v.custom} onChange={(custom) => setV({ ...v, custom })} />
        <div className="form-actions"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Save</button></div>
      </form>
    </Modal>
  );
}

function PartyModal({ value, onClose }: { value: Party; onClose: () => void }) {
  const { s, act } = useStore();
  const [v, setV] = useState(value);
  return (
    <Modal title={value.name ? `Edit ${value.name}` : `New ${value.kind}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (act((x) => saveParty(x, v), 'Saved')) onClose(); }}>
        <div className="grid-2">
          <Field label="Name"><input required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label="State"><select value={v.state} onChange={(e) => setV({ ...v, state: e.target.value })}>{STATE_NAMES.map((n) => <option key={n}>{n}</option>)}</select></Field>
          <Field label="GSTIN" hint="Leave blank for unregistered. First two digits must match the state."><input value={v.gstin} onChange={(e) => setV({ ...v, gstin: e.target.value.toUpperCase().trim() })} maxLength={15} /></Field>
          <Field label="Credit days"><input type="number" value={v.creditDays} onChange={(e) => setV({ ...v, creditDays: Number(e.target.value) })} /></Field>
          <Field label="Phone"><input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
          <Field label="Email"><input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        </div>
        <CustomFieldInputs s={s} entity={v.kind} values={v.custom} onChange={(custom) => setV({ ...v, custom })} />
        <div className="form-actions"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Save</button></div>
      </form>
    </Modal>
  );
}

function WarehouseModal({ onClose }: { onClose: () => void }) {
  const { act } = useStore();
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  return (
    <Modal title="New warehouse" onClose={onClose}>
      <div className="grid-2">
        <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="City"><input value={city} onChange={(e) => setCity(e.target.value)} /></Field>
      </div>
      <div className="form-actions"><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => act((x) => saveWarehouse(x, name, city), 'Warehouse added') && onClose()}>Save</button></div>
    </Modal>
  );
}
