import { useState } from 'react';
import { Card, ErrorNote, Field, PageHeader, useSubmit } from '../components/ui';
import { fmtDateTime } from '../lib/format';
import { useSession } from '../session';
import { ROLE_LABEL } from './Users';

export default function Profile() {
  const { api, user, company, setUser, notify, endSession } = useSession();
  const [firstName, setFirstName] = useState(user!.firstName);
  const [lastName, setLastName] = useState(user!.lastName);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');

  const save = useSubmit(() => api.updateMe({ firstName: firstName.trim(), lastName: lastName.trim() }), (u) => { setUser(u); notify('Profile saved'); });
  const pw = useSubmit(() => api.changePassword(current, next),
    // The API ends every session on a password change, so sign in again with the new one.
    () => endSession('Password changed. Sign in with your new password.'));

  return (
    <>
      <PageHeader title="My profile" sub={`${user!.email} · ${ROLE_LABEL[user!.role]}${company ? ` at ${company.name}` : ''} · last sign-in ${fmtDateTime(user!.lastLoginAt)}`} />
      <div className="grid-2">
        <Card title="Name">
          <form onSubmit={save.submit}>
            <Field label="First name" error={save.fieldErrors.firstName}><input value={firstName} onChange={(e) => setFirstName(e.target.value)} required /></Field>
            <Field label="Last name" error={save.fieldErrors.lastName}><input value={lastName} onChange={(e) => setLastName(e.target.value)} required /></Field>
            <ErrorNote error={save.general} />
            <div className="form-actions"><button className="btn primary" disabled={save.busy}>Save</button></div>
          </form>
          <p className="muted small">Your email and role can only be changed by an admin.</p>
        </Card>
        <Card title="Change password">
          <form onSubmit={pw.submit}>
            <Field label="Current password" error={pw.fieldErrors.currentPassword}><input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></Field>
            <Field label="New password" hint="8–72 characters, with a letter and a digit" error={pw.fieldErrors.newPassword}>
              <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
            </Field>
            <ErrorNote error={pw.general} />
            <div className="form-actions"><button className="btn primary" disabled={pw.busy}>Change password</button></div>
          </form>
          <p className="muted small">This signs you out on every device.</p>
        </Card>
      </div>
    </>
  );
}
