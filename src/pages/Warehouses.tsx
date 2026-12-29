import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Warehouse } from '../api/types';
import { ActiveBadge, ApiTable, ErrorNote, Field, Locked, Modal, PageHeader, useSubmit } from '../components/ui';
import { fmtDate } from '../lib/format';
import { useDebounced, useLoad, useSession } from '../session';
import { useUnits } from './shared';

export default function Warehouses() {
  const { api, can, notify, fail } = useSession();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('all');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Warehouse | null>(null);
  const q = useDebounced(search);
  const units = useUnits();
  const list = useLoad((a) => a.warehouses({ search: q || undefined, isActive: status === 'all' ? undefined : status === 'active', page, pageSize: 20 }), [q, status, page]);

  const toggle = async (w: Warehouse) => {
    try {
      await (w.isActive ? api.deactivateWarehouse(w.id) : api.updateWarehouse(w.id, { isActive: true }));
      notify(w.isActive ? `${w.code} deactivated` : `${w.code} reactivated`);
      list.reload();
    } catch (e) { fail(e); }
  };

  return (
    <>
      <PageHeader title="Warehouses" sub={units.enabled ? 'Locations that hold stock, each in one of your units. A warehouse can only be closed once it is empty.' : 'Locations that hold stock. A warehouse can only be closed once it is empty.'}>
        {can.manageInventory ? <button className="btn primary" onClick={() => setParams({ new: '1' })}>+ New warehouse</button> : <Locked what="Managers and admins add warehouses" />}
      </PageHeader>
      <ApiTable
        page={list.data} loading={list.loading} error={list.error} rowKey={(w) => w.id} onPage={setPage} empty="No warehouses match."
        tools={<>
          <input className="search" placeholder="Search code or name…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search warehouses" />
          <select value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }} aria-label="Status">
            <option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
        </>}
        columns={[
          { key: 'code', label: 'Code', render: (w) => <strong className="mono">{w.code}</strong> },
          { key: 'name', label: 'Name', render: (w) => w.name },
          ...(units.enabled ? [{ key: 'unit', label: 'Unit', render: (w: Warehouse) => { const u = units.items.find((x) => x.id === w.unitId); return u ? <span><strong className="mono">{u.code}</strong> <span className="muted small">{u.name}</span></span> : '—'; } }] : []),
          { key: 'addr', label: 'Address', render: (w) => w.address ?? '—' },
          { key: 'since', label: 'Since', render: (w) => fmtDate(w.createdAt) },
          { key: 'status', label: 'Status', render: (w) => <ActiveBadge active={w.isActive} /> },
          { key: 'a', label: '', render: (w) => (
            <div className="row gap">
              <Link className="link small" to={`/movements?warehouseId=${w.id}`}>Movements</Link>
              {can.manageInventory && <button type="button" className="link small" onClick={() => setEditing(w)}>Edit</button>}
              {can.manageInventory && <button type="button" className="link small" onClick={() => toggle(w)}>{w.isActive ? 'Deactivate' : 'Reactivate'}</button>}
            </div>
          ) },
        ]}
      />
      {(params.get('new') === '1' || editing) && (
        <WarehouseForm warehouse={editing ?? undefined} units={units}
          onClose={() => { setEditing(null); setParams({}); }}
          onSaved={() => { setEditing(null); setParams({}); list.reload(); }} />
      )}
    </>
  );
}

function WarehouseForm({ warehouse, units, onClose, onSaved }: { warehouse?: Warehouse; units: ReturnType<typeof useUnits>; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [code, setCode] = useState(warehouse?.code ?? '');
  const [name, setName] = useState(warehouse?.name ?? '');
  const [address, setAddress] = useState(warehouse?.address ?? '');
  const [unitId, setUnitId] = useState(warehouse?.unitId ?? units.items.find((u) => u.isDefault)?.id ?? '');
  const { busy, submit, fieldErrors: fe, general } = useSubmit(() => {
    const body = { code: code.trim(), name: name.trim(), address: address.trim() || null, ...(units.enabled && unitId ? { unitId } : {}) };
    return warehouse ? api.updateWarehouse(warehouse.id, body) : api.createWarehouse(body);
  }, (w) => { notify(warehouse ? `Saved ${w.code}` : `Created ${w.code}`); onSaved(); });

  return (
    <Modal title={warehouse ? `Edit ${warehouse.code}` : 'New warehouse'} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="grid-2">
          <Field label="Code *" hint="Letters, digits, _ and -; stored in upper case" error={fe.code}><input value={code} onChange={(e) => setCode(e.target.value)} required autoFocus /></Field>
          <Field label="Name *" error={fe.name}><input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
        </div>
        {units.enabled && (
          <Field label="Unit *" hint="The plant or unit this warehouse is at" error={fe.unitId}>
            <select value={unitId} onChange={(e) => setUnitId(e.target.value)} required>
              {units.items.filter((u) => u.isActive || u.id === unitId).map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Address" error={fe.address}><textarea rows={2} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : warehouse ? 'Save changes' : 'Create warehouse'}</button>
        </div>
      </form>
    </Modal>
  );
}
