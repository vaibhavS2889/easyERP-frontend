import { useState } from 'react';
import { today } from '../lib/format';
import type { CustomValues, Line } from '../lib/types';
import { useStore } from '../store';
import { CustomFieldInputs, Field, LinesEditor } from './ui';

export interface DocDraft { date: string; partyId: string; warehouseId: string; lines: Line[]; notes: string; custom: CustomValues }

/** Shared header + lines form for sales orders and purchase orders. */
export function DocForm({ kind, onSubmit, onCancel, primary, secondary }: {
  kind: 'sales' | 'purchase';
  onSubmit: (d: DocDraft, secondary: boolean) => void;
  onCancel: () => void;
  primary: string;
  secondary: string;
}) {
  const { s } = useStore();
  const partyKind = kind === 'sales' ? 'customer' : 'vendor';
  const [d, setD] = useState<DocDraft>({
    date: today(), partyId: '', warehouseId: s.warehouses[0]?.id ?? '', notes: '', custom: {},
    lines: [{ itemId: '', qty: 1, rate: 0, gstRate: 18 }],
  });
  const p = s.parties.find((x) => x.id === d.partyId);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(d, false); }}>
      <div className="grid-3">
        <Field label={partyKind === 'customer' ? 'Customer' : 'Vendor'} hint={p ? `${p.state}${p.state === s.company.state ? ' · CGST + SGST' : ' · IGST (inter-state)'}${p.gstin ? ' · ' + p.gstin : ' · unregistered'}` : undefined}>
          <select required value={d.partyId} onChange={(e) => setD({ ...d, partyId: e.target.value })}>
            <option value="">Select…</option>
            {s.parties.filter((x) => x.kind === partyKind).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        <Field label={kind === 'sales' ? 'Ship from' : 'Deliver to'}>
          <select value={d.warehouseId} onChange={(e) => setD({ ...d, warehouseId: e.target.value })}>
            {s.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Field>
        <Field label="Date"><input type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} /></Field>
      </div>
      <LinesEditor s={s} lines={d.lines} onChange={(lines) => setD({ ...d, lines })} partyId={d.partyId}
        priceKey={kind === 'sales' ? 'salePrice' : 'purchasePrice'} warehouseId={kind === 'sales' ? d.warehouseId : undefined} />
      <CustomFieldInputs s={s} entity={kind === 'sales' ? 'salesOrder' : 'purchaseOrder'} values={d.custom} onChange={(custom) => setD({ ...d, custom })} />
      <Field label="Notes"><textarea rows={2} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></Field>
      <div className="form-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn" onClick={() => onSubmit(d, true)}>{secondary}</button>
        <button type="submit" className="btn primary">{primary}</button>
      </div>
    </form>
  );
}

export function Steps({ steps, current, failed }: { steps: string[]; current: number; failed?: boolean }) {
  return (
    <ol className="steps">
      {steps.map((st, i) => (
        <li key={st} className={i < current ? 'done' : i === current ? (failed ? 'failed' : 'current') : ''}>
          <span className="dot">{i < current ? '✓' : i === current && failed ? '✕' : i + 1}</span>{st}
        </li>
      ))}
    </ol>
  );
}
