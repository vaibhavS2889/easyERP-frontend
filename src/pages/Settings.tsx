import { useState } from 'react';
import { Card, Field, PageHeader } from '../components/ui';
import { ALL_MODULES, ErpError, PLAN_LIMITS, ROLE_ACTIONS, ROLE_MODULES, STATE_NAMES, uid, updateConfig, validateGstin } from '../lib/engine';
import { money } from '../lib/format';
import type { Plan, Role } from '../lib/types';
import { useStore } from '../store';

const ROLES: Role[] = ['Owner', 'Accountant', 'Sales', 'Store'];

export default function Settings() {
  const { s, act, resetTenant } = useStore();
  const [c, setC] = useState(s.company);
  const [nu, setNu] = useState({ name: '', email: '', role: 'Sales' as Role });
  const limits = PLAN_LIMITS[s.company.plan];

  return (
    <>
      <PageHeader title="Settings" sub="Company profile, users and roles, plan" />
      <div className="grid-2">
        <Card title="Company">
          <div className="grid-2">
            <Field label="Legal name"><input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></Field>
            <Field label="GSTIN"><input value={c.gstin} onChange={(e) => setC({ ...c, gstin: e.target.value.toUpperCase() })} maxLength={15} /></Field>
            <Field label="State" hint="Decides CGST+SGST vs IGST on every document"><select value={c.state} onChange={(e) => setC({ ...c, state: e.target.value })}>{STATE_NAMES.map((n) => <option key={n}>{n}</option>)}</select></Field>
            <Field label="Industry"><input value={c.industry} onChange={(e) => setC({ ...c, industry: e.target.value })} /></Field>
          </div>
          <Field label="Address"><input value={c.address} onChange={(e) => setC({ ...c, address: e.target.value })} /></Field>
          <div className="form-actions"><button className="btn primary" onClick={() => act((x) => updateConfig(x, 'Updated company profile', (d) => {
            const err = validateGstin(c.gstin, c.state);
            if (err) throw new ErpError(err);
            d.company = { ...d.company, name: c.name, gstin: c.gstin, state: c.state, address: c.address, industry: c.industry };
          }), 'Company saved')}>Save</button></div>
        </Card>

        <Card title="Plan">
          <div className="plans">
            {(Object.keys(PLAN_LIMITS) as Plan[]).map((p) => (
              <button key={p} className={p === s.company.plan ? 'plan on' : 'plan'} onClick={() => act((x) => updateConfig(x, `Plan changed to ${p}`, (d) => {
                if (d.users.length > PLAN_LIMITS[p].users) throw new ErpError(`${p} allows ${PLAN_LIMITS[p].users} users; remove users first.`);
                d.company.plan = p;
              }), `Now on ${p}`)}>
                <strong>{p}</strong>
                <span className="big">{money(PLAN_LIMITS[p].price).replace('.00', '')}<span className="muted small">/month</span></span>
                <span className="small">{PLAN_LIMITS[p].users} users · {PLAN_LIMITS[p].warehouses} warehouses</span>
                <span className="small">{PLAN_LIMITS[p].approvalRules} approval rules · {PLAN_LIMITS[p].customFields} custom fields</span>
              </button>
            ))}
          </div>
          <p className="muted small">Placeholder prices for the prototype; discovery sets real tiers. Onboarding is a separate fixed-price package.</p>
        </Card>
      </div>

      <Card title={`Users (${s.users.length} of ${limits.users})`}>
        <table className="compact">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>MFA</th><th /></tr></thead>
          <tbody>{s.users.map((u) => (
            <tr key={u.id}><td>{u.name}</td><td>{u.email}</td>
              <td><select value={u.role} disabled={u.id === 'u1'} onChange={(e) => act((x) => updateConfig(x, `Changed ${u.name}'s role to ${e.target.value}`, (d) => { d.users.find((y) => y.id === u.id)!.role = e.target.value as Role; }), 'Role updated')}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></td>
              <td><span className="muted small">Enforced at login (backend)</span></td>
              <td>{u.id !== 'u1' && u.id !== s.currentUserId && <button className="link small" onClick={() => act((x) => updateConfig(x, `Removed user ${u.name}`, (d) => { d.users = d.users.filter((y) => y.id !== u.id); }), 'User removed')}>Remove</button>}</td></tr>
          ))}</tbody>
        </table>
        <div className="row gap end-items">
          <Field label="Name"><input value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} /></Field>
          <Field label="Email"><input type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></Field>
          <Field label="Role"><select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></Field>
          <button className="btn" onClick={() => act((x) => updateConfig(x, `Invited ${nu.name} as ${nu.role}`, (d) => {
            if (!nu.name.trim() || !nu.email.includes('@')) throw new ErpError('Name and a valid email are required.');
            if (d.users.length >= PLAN_LIMITS[d.company.plan].users) throw new ErpError(`${d.company.plan} plan allows ${PLAN_LIMITS[d.company.plan].users} users. Upgrade to add more.`);
            d.users.push({ id: uid('u'), ...nu });
          }), 'User invited') && setNu({ name: '', email: '', role: 'Sales' })}>Invite user</button>
        </div>
      </Card>

      <Card title="Role permissions">
        <div className="table-scroll"><table className="compact matrix">
          <thead><tr><th>Module / action</th>{ROLES.map((r) => <th key={r}>{r}</th>)}</tr></thead>
          <tbody>
            {ALL_MODULES.map((m) => <tr key={m}><td>Open {m}</td>{ROLES.map((r) => <td key={r}>{ROLE_MODULES[r].includes(m) ? '✓' : '—'}</td>)}</tr>)}
            {[...new Set(Object.values(ROLE_ACTIONS).flat())].map((a) => <tr key={a}><td className="muted">{a}</td>{ROLES.map((r) => <td key={r}>{ROLE_ACTIONS[r].includes(a) ? '✓' : '—'}</td>)}</tr>)}
          </tbody>
        </table></div>
      </Card>

      <Card title="Demo data">
        <p className="muted">Everything is stored in this browser, separately per company. Resetting regenerates six months of history for <strong>{s.company.name}</strong> only.</p>
        <button className="btn danger" onClick={() => confirm(`Reset all demo data for ${s.company.name}?`) && resetTenant()}>Reset demo data</button>
      </Card>
    </>
  );
}
