import { useState } from 'react';
import { backendLabel, defaultBackend, httpTransport, ApiClient } from '../api/client';
import { ErrorNote, Field, useSubmit } from '../components/ui';
import { useSession } from '../session';

const OWNER_ACCOUNT = { email: 'owner@easyerp.local', password: 'Owner1234!', role: 'Platform owner', note: 'manages client companies' };
const DEMO_ACCOUNTS = [
  { email: 'admin@easyerp.local', password: 'ChangeMe123!', role: 'Admin', note: 'Demo Company: full access' },
  { email: 'manager@easyerp.local', password: 'Demo1234!', role: 'Manager', note: 'manages inventory, views users' },
  { email: 'employee@easyerp.local', password: 'Demo1234!', role: 'Employee', note: 'goods in, goods out, transfers' },
  { email: 'inactive@easyerp.local', password: 'Demo1234!', role: 'Deactivated', note: 'sign-in is refused' },
];

export default function Login() {
  const { login, backend, setBackend, resetDemo } = useSession();
  // Prefill the admin only for demo data; a live server may not have the seed accounts.
  const [email, setEmail] = useState(backend.mode === 'demo' ? DEMO_ACCOUNTS[0].email : '');
  const [password, setPassword] = useState(backend.mode === 'demo' ? DEMO_ACCOUNTS[0].password : '');
  const [editing, setEditing] = useState(false);
  const { busy, submit, fieldErrors, general } = useSubmit(() => login(email.trim(), password), () => undefined);

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="brand dark"><span className="logo">e</span>easyERP</div>
        <h1>Sign in</h1>
        <p className="muted">Inventory and user management for your company, connected to the easyERP API.</p>

        <form onSubmit={submit}>
          <Field label="Email" error={fieldErrors.email}>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Password" error={fieldErrors.password}>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <ErrorNote error={general} />
          <button className="btn primary block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>

        <div className="demo-accounts">
          <div className="field-label">Test accounts from the backend seed (when SEED_DEMO=true): click to fill</div>
          {/* The live platform owner has a private password, so only the demo offers that account. */}
          {[...(backend.mode === 'demo' ? [OWNER_ACCOUNT] : []), ...DEMO_ACCOUNTS].map((a) => (
            <button key={a.email} type="button" className="demo-account" onClick={() => { setEmail(a.email); setPassword(a.password); }}>
              <strong>{a.role}</strong> <span className="mono">{a.email}</span>
              <span className="muted small">{a.note}</span>
            </button>
          ))}
        </div>

        <div className="server-box">
          <div className="row between">
            <div>
              <div className="field-label">Server</div>
              <div><span className={`dot ${backend.mode}`} />{backendLabel(backend)}</div>
            </div>
            <button type="button" className="link small" onClick={() => setEditing(!editing)}>{editing ? 'Close' : 'Change'}</button>
          </div>
          {editing && <ServerPicker onPick={(b) => { setBackend(b); setEditing(false); }} />}
          {resetDemo && !editing && <button type="button" className="link small" onClick={resetDemo}>Reset demo data</button>}
        </div>
      </div>
    </div>
  );
}

function ServerPicker({ onPick }: { onPick: (b: { mode: 'demo' } | { mode: 'live'; url: string }) => void }) {
  const { backend } = useSession();
  const def = defaultBackend();
  const [url, setUrl] = useState(backend.mode === 'live' ? backend.url : def.mode === 'live' ? def.url : 'http://localhost:4000');
  const [status, setStatus] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle');
  const [msg, setMsg] = useState('');

  const check = async () => {
    setStatus('checking');
    try {
      const ok = await new ApiClient(httpTransport(url.trim()), 'probe').health();
      setStatus(ok ? 'ok' : 'fail');
      setMsg(ok ? 'API and database are up.' : 'The API answered, but its health check failed (database down?).');
    } catch (e) {
      setStatus('fail');
      setMsg((e as Error).message);
    }
  };

  return (
    <div className="server-picker">
      <Field label="Live API base URL" hint="The easyERP-backend address, without /api/v1">
        <input value={url} onChange={(e) => { setUrl(e.target.value); setStatus('idle'); }} placeholder="https://api.example.com" />
      </Field>
      {status !== 'idle' && <div className={`note ${status === 'fail' ? 'bad' : ''}`}>{status === 'checking' ? 'Checking…' : msg}</div>}
      <div className="row gap wrap">
        <button type="button" className="btn sm" onClick={check} disabled={!url.trim()}>Test connection</button>
        <button type="button" className="btn primary sm" onClick={() => onPick({ mode: 'live', url: url.trim().replace(/\/+$/, '') })} disabled={!/^https?:\/\/\S+$/.test(url.trim())}>Use this API</button>
        <button type="button" className="btn ghost sm" onClick={() => onPick({ mode: 'demo' })}>Use demo data</button>
      </div>
    </div>
  );
}
