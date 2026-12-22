import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DEFAULT_SETTINGS, type Company, type CompanySettings, type ModuleName } from '../api/types';
import { ActiveBadge, ApiTable, Badge, ErrorNote, Field, Modal, PageHeader, useSubmit } from '../components/ui';
import { fmtDate } from '../lib/format';
import { useDebounced, useLoad, useSession } from '../session';
import { ModulePicker, SettingsFields, moduleLabel } from './CompanyForms';

/** Platform owner: the client companies, each with its own data, settings and modules. */
export default function Companies() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('all');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Company | null>(null);
  const q = useDebounced(search);
  const list = useLoad((a) => a.companies({ search: q || undefined, isActive: status === 'all' ? undefined : status === 'active', page, pageSize: 20 }), [q, status, page]);

  return (
    <>
      <PageHeader title="Companies" sub="Your client companies. Each one sees only its own data, with its own settings and modules.">
        <button className="btn primary" onClick={() => setParams({ new: '1' })}>+ New company</button>
      </PageHeader>
      <ApiTable
        page={list.data} loading={list.loading} error={list.error} rowKey={(c) => c.id} onPage={setPage} onRow={setOpen}
        empty="No companies match."
        tools={<>
          <input className="search" placeholder="Search name or code…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search companies" />
          <select value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }} aria-label="Status">
            <option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
        </>}
        columns={[
          { key: 'name', label: 'Company', render: (c) => <><strong>{c.name}</strong> <span className="mono muted small">{c.code}</span></> },
          { key: 'modules', label: 'Modules', render: (c) => (c.enabledModules.length ? c.enabledModules.map((m) => <Badge key={m} tone="info">{moduleLabel(m)}</Badge>) : <span className="muted">None</span>) },
          { key: 'settings', label: 'Settings', render: (c) => <span className="small">{c.settings.currency} · {c.settings.timezone} · {c.settings.dateFormat}</span> },
          { key: 'users', label: 'Users', render: (c) => <Link className="link" to={`/users?company=${c.id}`} onClick={(e) => e.stopPropagation()}>View users</Link> },
          { key: 'status', label: 'Status', render: (c) => <ActiveBadge active={c.isActive} /> },
          { key: 'since', label: 'Since', render: (c) => fmtDate(c.createdAt) },
        ]}
      />
      {params.get('new') === '1' && <NewCompany onClose={() => setParams({})} onSaved={() => { setParams({}); list.reload(); }} />}
      {open && <EditCompany company={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); list.reload(); }} />}
    </>
  );
}

function NewCompany({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [modules, setModules] = useState<ModuleName[]>(['inventory']);
  const [settings, setSettings] = useState<CompanySettings>(DEFAULT_SETTINGS);
  const [admin, setAdmin] = useState({ firstName: '', lastName: '', email: '', password: '' });
  const setA = (k: keyof typeof admin) => (e: { target: { value: string } }) => setAdmin({ ...admin, [k]: e.target.value });
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.createCompany({
      name: name.trim(), code: code.trim(), enabledModules: modules, settings,
      admin: { ...admin, firstName: admin.firstName.trim(), lastName: admin.lastName.trim(), email: admin.email.trim() },
    }),
    (c) => { notify(`Created ${c.name}. ${c.admin.email} can now sign in as its admin.`); onSaved(); },
  );
  return (
    <Modal title="New company" onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="grid-2">
          <Field label="Company name *" error={fe.name}><input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
          <Field label="Code *" hint="2–32 letters, digits, _ or -; stored in capitals" error={fe.code}>
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required placeholder="ACME" />
          </Field>
        </div>
        <ModulePicker value={modules} onChange={setModules} error={fe.enabledModules} />
        <SettingsFields value={settings} onChange={setSettings} error={fe.settings} />
        <h3 className="form-section">First admin</h3>
        <p className="muted small">The company's first user. They can add the rest of their team.</p>
        <div className="grid-2">
          <Field label="First name *"><input value={admin.firstName} onChange={setA('firstName')} required /></Field>
          <Field label="Last name *"><input value={admin.lastName} onChange={setA('lastName')} required /></Field>
        </div>
        <div className="grid-2">
          <Field label="Email *"><input type="email" value={admin.email} onChange={setA('email')} required /></Field>
          <Field label="Temporary password *" hint="8–72 characters, with a letter and a digit"><input value={admin.password} onChange={setA('password')} required /></Field>
        </div>
        {fe.admin?.length ? <div className="field-error">Admin: {fe.admin[0]}</div> : null}
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create company'}</button>
        </div>
      </form>
    </Modal>
  );
}

function EditCompany({ company, onClose, onSaved }: { company: Company; onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [name, setName] = useState(company.name);
  const [code, setCode] = useState(company.code);
  const [modules, setModules] = useState<ModuleName[]>(company.enabledModules);
  const [settings, setSettings] = useState<CompanySettings>(company.settings);
  const save = useSubmit(() => api.updateCompany(company.id, { name: name.trim(), code: code.trim(), enabledModules: modules, settings }),
    (c) => { notify(`Saved ${c.name}`); onSaved(); });
  const status = useSubmit(() => api.updateCompany(company.id, { isActive: !company.isActive }),
    (c) => { notify(c.isActive ? `${c.name} is active again; its users can sign in.` : `${c.name} deactivated; its users are signed out and can't sign in.`); onSaved(); });

  return (
    <Modal title={company.name} onClose={onClose} wide>
      <form onSubmit={save.submit}>
        <div className="grid-2">
          <Field label="Company name" error={save.fieldErrors.name}><input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
          <Field label="Code" error={save.fieldErrors.code}><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required /></Field>
        </div>
        <ModulePicker value={modules} onChange={setModules} error={save.fieldErrors.enabledModules} />
        {company.enabledModules.some((m) => !modules.includes(m)) && (
          <p className="note">Switching a module off hides it from this company's users straight away. Their data is kept and comes back if you switch it on again.</p>
        )}
        <SettingsFields value={settings} onChange={setSettings} error={save.fieldErrors.settings} />
        <ErrorNote error={save.general} />
        <div className="form-actions">
          <Link className="btn ghost" to={`/users?company=${company.id}`}>Manage its users</Link>
          <button className="btn primary" disabled={save.busy}>{save.busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      </form>
      <hr />
      <div className="row between">
        <div>
          <ActiveBadge active={company.isActive} />
          <div className="muted small">{company.isActive ? "Deactivating signs out all of its users at once. Its data stays." : "Its users can't sign in."}</div>
        </div>
        <button type="button" className={company.isActive ? 'btn danger' : 'btn'} disabled={status.busy} onClick={() => status.submit()}>
          {company.isActive ? 'Deactivate company' : 'Reactivate company'}
        </button>
      </div>
      <ErrorNote error={status.general} />
    </Modal>
  );
}
