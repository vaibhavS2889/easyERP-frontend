import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ROLES, type Role, type User } from '../api/types';
import { ActiveBadge, ApiTable, Badge, ErrorNote, Field, Locked, Modal, PageHeader, useSubmit } from '../components/ui';
import { fmtDateTime } from '../lib/format';
import { useDebounced, useLoad, useSession } from '../session';
import { userName } from './shared';

export const ROLE_LABEL: Record<Role, string> = { ADMIN: 'Admin', MANAGER: 'Manager', EMPLOYEE: 'Employee' };
const ROLE_HELP: Record<Role, string> = {
  ADMIN: 'Everything, including managing users',
  MANAGER: 'Products, warehouses, stock adjustments; can view users',
  EMPLOYEE: 'Views inventory; records receipts, issues and transfers',
};

export default function Users() {
  const { user: me, can } = useSession();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('all');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<User | null>(null);
  const q = useDebounced(search);
  const list = useLoad((a) => a.users({ search: q || undefined, role: role || undefined, isActive: status === 'all' ? undefined : status === 'active', page, pageSize: 20 }), [q, role, status, page]);

  return (
    <>
      <PageHeader title="Users" sub="Who can sign in, and what their role allows.">
        {can.manageUsers ? <button className="btn primary" onClick={() => setParams({ new: '1' })}>+ New user</button> : <Locked what="Only admins manage users" />}
      </PageHeader>
      <div className="roles-legend">
        {ROLES.map((r) => <div key={r}><strong>{ROLE_LABEL[r]}</strong> <span className="muted small">{ROLE_HELP[r]}</span></div>)}
      </div>
      <ApiTable
        page={list.data} loading={list.loading} error={list.error} rowKey={(u) => u.id} onPage={setPage}
        onRow={can.manageUsers ? setOpen : undefined} empty="No users match."
        tools={<>
          <input className="search" placeholder="Search name or email…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search users" />
          <select value={role} onChange={(e) => { setRole(e.target.value as Role | ''); setPage(1); }} aria-label="Role">
            <option value="">All roles</option>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
          <select value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }} aria-label="Status">
            <option value="all">All</option><option value="active">Active</option><option value="inactive">Deactivated</option>
          </select>
        </>}
        columns={[
          { key: 'name', label: 'Name', render: (u) => <>{userName(u)}{u.id === me?.id && <span className="muted small"> (you)</span>}</> },
          { key: 'email', label: 'Email', render: (u) => u.email },
          { key: 'role', label: 'Role', render: (u) => <Badge tone={u.role === 'ADMIN' ? 'info' : 'neutral'}>{ROLE_LABEL[u.role]}</Badge> },
          { key: 'status', label: 'Status', render: (u) => <ActiveBadge active={u.isActive} /> },
          { key: 'last', label: 'Last sign-in', render: (u) => (u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : <span className="muted">Never</span>) },
        ]}
      />
      {params.get('new') === '1' && can.manageUsers && <NewUser onClose={() => setParams({})} onSaved={() => { setParams({}); list.reload(); }} />}
      {open && <EditUser user={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); list.reload(); }} />}
    </>
  );
}

function NewUser({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { api, notify } = useSession();
  const [f, setF] = useState({ firstName: '', lastName: '', email: '', password: '', role: 'EMPLOYEE' as Role });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { busy, submit, fieldErrors: fe, general } = useSubmit(
    () => api.createUser({ ...f, firstName: f.firstName.trim(), lastName: f.lastName.trim(), email: f.email.trim() }),
    (u) => { notify(`Created ${u.email}. Share the password with them; they can change it under My profile.`); onSaved(); },
  );
  return (
    <Modal title="New user" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="grid-2">
          <Field label="First name *" error={fe.firstName}><input value={f.firstName} onChange={set('firstName')} required autoFocus /></Field>
          <Field label="Last name *" error={fe.lastName}><input value={f.lastName} onChange={set('lastName')} required /></Field>
        </div>
        <Field label="Email *" error={fe.email}><input type="email" value={f.email} onChange={set('email')} required /></Field>
        <Field label="Temporary password *" hint="8–72 characters, with a letter and a digit" error={fe.password}><input value={f.password} onChange={set('password')} required /></Field>
        <RolePicker value={f.role} onChange={(role) => setF({ ...f, role })} />
        <ErrorNote error={general} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create user'}</button>
        </div>
      </form>
    </Modal>
  );
}

function RolePicker({ value, onChange, disabled }: { value: Role; onChange: (r: Role) => void; disabled?: boolean }) {
  return (
    <fieldset className="role-picker" disabled={disabled}>
      <legend className="field-label">Role</legend>
      {ROLES.map((r) => (
        <label key={r} className={value === r ? 'role on' : 'role'}>
          <input type="radio" name="role" checked={value === r} onChange={() => onChange(r)} />
          <span><strong>{ROLE_LABEL[r]}</strong><span className="muted small">{ROLE_HELP[r]}</span></span>
        </label>
      ))}
    </fieldset>
  );
}

function EditUser({ user, onClose, onSaved }: { user: User; onClose: () => void; onSaved: () => void }) {
  const { api, user: me, notify, setUser } = useSession();
  const self = user.id === me?.id;
  const [f, setF] = useState({ firstName: user.firstName, lastName: user.lastName, email: user.email, role: user.role });
  const [pw, setPw] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const save = useSubmit(() => api.updateUser(user.id, { ...f, firstName: f.firstName.trim(), lastName: f.lastName.trim(), email: f.email.trim() }),
    (u) => { if (self) setUser(u); notify(`Saved ${u.email}`); onSaved(); });
  const status = useSubmit(() => (user.isActive ? api.deactivateUser(user.id) : api.updateUser(user.id, { isActive: true })),
    (u) => { notify(u.isActive ? `${u.email} can sign in again` : `${u.email} deactivated and signed out everywhere`); onSaved(); });
  const reset = useSubmit(() => api.resetPassword(user.id, pw),
    () => { notify(`Password reset for ${user.email}. Their sessions were ended.`); setPw(''); });

  return (
    <Modal title={userName(user)} onClose={onClose}>
      <form onSubmit={save.submit}>
        <div className="grid-2">
          <Field label="First name" error={save.fieldErrors.firstName}><input value={f.firstName} onChange={set('firstName')} required /></Field>
          <Field label="Last name" error={save.fieldErrors.lastName}><input value={f.lastName} onChange={set('lastName')} required /></Field>
        </div>
        <Field label="Email" error={save.fieldErrors.email}><input type="email" value={f.email} onChange={set('email')} required /></Field>
        <RolePicker value={f.role} onChange={(role) => setF({ ...f, role })} />
        <ErrorNote error={save.general} />
        <div className="form-actions">
          <button className="btn primary" disabled={save.busy}>{save.busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      </form>

      <hr />
      <form onSubmit={reset.submit} className="row gap end-items">
        <Field label="Set a new password" hint="Ends all of their sessions" error={reset.fieldErrors.password}>
          <input value={pw} onChange={(e) => setPw(e.target.value)} required minLength={1} />
        </Field>
        <button className="btn" disabled={reset.busy}>Reset password</button>
      </form>
      <ErrorNote error={reset.general} />

      <hr />
      <div className="row between">
        <div>
          <ActiveBadge active={user.isActive} />
          <div className="muted small">{user.isActive ? 'Deactivating signs them out everywhere. Their history stays.' : 'They cannot sign in.'}</div>
        </div>
        <button type="button" className={user.isActive ? 'btn danger' : 'btn'} disabled={status.busy} onClick={() => status.submit()}>
          {user.isActive ? 'Deactivate' : 'Reactivate'}
        </button>
      </div>
      <ErrorNote error={status.general} />
    </Modal>
  );
}
