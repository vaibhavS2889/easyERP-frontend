import { useState } from 'react';
import type { CompanySettings } from '../api/types';
import { Badge, Card, ErrorNote, Field, PageHeader, useSubmit } from '../components/ui';
import { useSession } from '../session';
import { SettingsFields, moduleLabel } from './CompanyForms';

/** A company admin's own company: name and settings. Modules are set by the platform owner. */
export default function CompanySettingsPage() {
  const { api, company, setCompany, notify } = useSession();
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
      </div>
    </>
  );
}
