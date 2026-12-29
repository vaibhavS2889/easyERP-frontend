/** Company settings → Plants and units: switch multiple units on, and add or edit the units. */
import { useState } from 'react';
import type { Unit } from '../api/types';
import { Badge, Card, ErrorNote, Field, Modal, useSubmit } from '../components/ui';
import { useSession } from '../session';
import { unitsChanged, useUnits } from './shared';

export function UnitsCard() {
  const { api, notify, fail } = useSession();
  const units = useUnits();
  const [editing, setEditing] = useState<Unit | 'new' | null>(null);
  if (!units.supported) return null;
  const toggle = async (enabled: boolean) => {
    try {
      await api.setUnitsEnabled(enabled);
      notify(enabled ? 'Multiple units switched on: warehouses, stock and transfers now show them' : 'Multiple units switched off');
      unitsChanged();
    } catch (e) { fail(e); }
  };
  return (
    <Card title="Plants and units" action={units.enabled ? <button type="button" className="btn sm" onClick={() => setEditing('new')}>+ Add unit</button> : undefined}>
      <ErrorNote error={units.error} />
      <label className="check"><input type="checkbox" checked={units.enabled} onChange={(e) => toggle(e.target.checked)} /> We work from more than one plant or unit</label>
      <p className="muted small">When on, every warehouse belongs to a unit, stock shows a unit-wise breakup, and stock moves between units only with a transfer challan that the receiving unit confirms. When off, everything sits in one unit and nothing changes on screen.</p>
      {units.enabled && (
        <table className="small">
          <thead><tr><th>Unit</th><th>GSTIN</th><th className="num">Warehouses</th><th /></tr></thead>
          <tbody>
            {units.items.map((u) => (
              <tr key={u.id}>
                <td><strong className="mono">{u.code}</strong> {u.name}{u.isDefault && <> <Badge tone="info">Default</Badge></>}{!u.isActive && <> <Badge tone="neutral">Closed</Badge></>}
                  {u.address && <div className="muted">{u.address}</div>}</td>
                <td className="mono">{u.gstin ?? <span className="muted">—</span>}</td>
                <td className="num">{u.warehouseCount}</td>
                <td><button type="button" className="link small" onClick={() => setEditing(u)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <UnitForm unit={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); unitsChanged(); }} />}
    </Card>
  );
}

function UnitForm({ unit, onClose, onSaved }: { unit?: Unit; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [code, setCode] = useState(unit?.code ?? '');
  const [name, setName] = useState(unit?.name ?? '');
  const [address, setAddress] = useState(unit?.address ?? '');
  const [gstin, setGstin] = useState(unit?.gstin ?? '');
  const [active, setActive] = useState(unit?.isActive ?? true);
  const { busy, submit, fieldErrors: fe, general } = useSubmit(() => {
    const body = { code: code.trim(), name: name.trim(), address: address.trim() || null, gstin: gstin.trim() || null };
    return unit ? api.updateUnit(unit.id, { ...body, ...(active !== unit.isActive ? { isActive: active } : {}) }) : api.createUnit(body);
  }, (u) => { notify(unit ? `Saved ${u.code}` : `Added ${u.code}`); onSaved(); });
  return (
    <Modal title={unit ? `Edit ${unit.code}` : 'New unit'} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="grid-2">
          <Field label="Code *" hint="e.g. U2" error={fe.code}><input value={code} onChange={(e) => setCode(e.target.value)} required autoFocus /></Field>
          <Field label="Name *" hint="e.g. Unit 2 · Production" error={fe.name}><input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
        </div>
        <Field label="Address" error={fe.address}><textarea rows={2} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label="GSTIN" hint="If this unit bills under its own GST number" error={fe.gstin}><input value={gstin} onChange={(e) => setGstin(e.target.value)} maxLength={15} /></Field>
        {unit && !unit.isDefault && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active</label>}
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : unit ? 'Save changes' : 'Add unit'}</button>
        </div>
      </form>
    </Modal>
  );
}
