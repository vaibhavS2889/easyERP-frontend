import { useState } from 'react';
import type { CompanySettings } from '../api/types';
import { Badge, Card, ErrorNote, Field, PageHeader, useSubmit } from '../components/ui';
import { useLoad, useSession } from '../session';
import { INDIAN_STATES, type TradeSettings } from '../api/types';
import { SettingsFields, moduleLabel } from './CompanyForms';
import { UnitsCard } from './Units';

/** A company admin's own company: name and settings. Modules are set by the platform owner. */
export default function CompanySettingsPage() {
  const { api, company, setCompany, notify, can } = useSession();
  const [name, setName] = useState(company!.name);
  const [settings, setSettings] = useState<CompanySettings>(company!.settings);
  const save = useSubmit(() => api.updateOwnCompany({ name: name.trim(), settings }),
    (c) => { setCompany(c); notify('Company settings saved. Amounts and dates now use them.'); });

  return (
    <>
      <PageHeader title="Company settings" sub={`${company!.name} · code ${company!.code}`} />
      <div className="grid-2">
        <Card title="Name and formats">
          <form onSubmit={save.submit}>
            <Field label="Company name" error={save.fieldErrors.name}><input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
            <SettingsFields value={settings} onChange={setSettings} error={save.fieldErrors.settings} />
            <ErrorNote error={save.general} />
            <div className="form-actions"><button className="btn primary" disabled={save.busy}>{save.busy ? 'Saving…' : 'Save'}</button></div>
          </form>
        </Card>
        <Card title="Modules">
          <div className="row gap wrap">
            {company!.enabledModules.length ? company!.enabledModules.map((m) => <Badge key={m} tone="info">{moduleLabel(m)}</Badge>) : <span className="muted">No modules yet.</span>}
          </div>
          <p className="muted small">Modules are switched on by easyERP. Ask us to add one.</p>
        </Card>
        {can.trade && <TradeSettingsCard />}
        {company!.enabledModules.includes('inventory') && <UnitsCard />}
      </div>
    </>
  );
}

function TradeSettingsCard() {
  const { api, notify } = useSession();
  const loaded = useLoad((a) => a.tradeSettings(), []);
  return loaded.data ? <TradeSettingsForm initial={loaded.data} save={(b) => api.updateTradeSettings(b)} notify={notify} /> : null;
}

function TradeSettingsForm({ initial, save, notify }: { initial: TradeSettings; save: (b: TradeSettings) => Promise<TradeSettings>; notify: (t: string) => void }) {
  const { backend } = useSession();
  const [s, setS] = useState(initial);
  const f = useSubmit(() => save(s), () => notify('Purchase and sales settings saved'));
  return (
    <Card title="Purchase and sales">
      <form onSubmit={f.submit}>
        <Field label="Approval limit (₹)" hint="Purchase orders above this total need a manager's or admin's approval" error={f.fieldErrors.approvalLimit}>
          <input type="number" min="0" step="0.01" value={s.approvalLimit} onChange={(e) => setS({ ...s, approvalLimit: e.target.value })} required />
        </Field>
        <Field label="Your GST state" hint="Same-state parties: CGST + SGST. Others: IGST." error={f.fieldErrors.gstState}>
          <select value={s.gstState} onChange={(e) => setS({ ...s, gstState: e.target.value })}>{INDIAN_STATES.map((x) => <option key={x}>{x}</option>)}</select>
        </Field>
        <ErrorNote error={f.general} />
        <div className="form-actions"><button className="btn primary" disabled={f.busy}>{f.busy ? 'Saving…' : 'Save'}</button></div>
      </form>
      {backend.mode === 'demo' && <p className="muted small">Demo data: kept in this browser only.</p>}
    </Card>
  );
}
