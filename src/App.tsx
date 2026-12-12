import { HashRouter, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { currentUser, ROLE_MODULES } from './lib/engine';
import type { ModuleKey } from './lib/types';
import { StoreProvider, useStore } from './store';
import Dashboard from './pages/Dashboard';
import Masters from './pages/Masters';
import Sales from './pages/Sales';
import Purchase from './pages/Purchase';
import Inventory from './pages/Inventory';
import Accounting from './pages/Accounting';
import Approvals from './pages/Approvals';
import Customise from './pages/Customise';
import ImportPage from './pages/Import';
import Settings from './pages/Settings';
import Audit from './pages/Audit';
import InvoicePrint from './pages/InvoicePrint';

const NAV: { key: ModuleKey; path: string; label: string; icon: string; group: string }[] = [
  { key: 'dashboard', path: '/', label: 'Dashboard', icon: '◧', group: 'Overview' },
  { key: 'approvals', path: '/approvals', label: 'Approvals', icon: '✓', group: 'Overview' },
  { key: 'sales', path: '/sales', label: 'Sales', icon: '↗', group: 'Operations' },
  { key: 'purchase', path: '/purchase', label: 'Purchase', icon: '↙', group: 'Operations' },
  { key: 'inventory', path: '/inventory', label: 'Inventory', icon: '▦', group: 'Operations' },
  { key: 'masters', path: '/masters', label: 'Masters', icon: '☰', group: 'Operations' },
  { key: 'accounting', path: '/accounting', label: 'Accounts & GST', icon: '₹', group: 'Finance' },
  { key: 'customise', path: '/customise', label: 'Customise', icon: '✎', group: 'Platform' },
  { key: 'import', path: '/import', label: 'Data import', icon: '⇪', group: 'Platform' },
  { key: 'audit', path: '/audit', label: 'Audit trail', icon: '⌚', group: 'Platform' },
  { key: 'settings', path: '/settings', label: 'Settings', icon: '⚙', group: 'Platform' },
];

function Shell() {
  const { s, tenants, switchTenant, act, toasts } = useStore();
  const user = currentUser(s);
  const allowed = ROLE_MODULES[user.role];
  const loc = useLocation();
  const pending = s.approvals.filter((a) => a.status === 'Pending' && (a.approverRole === user.role || user.role === 'Owner')).length;
  const guard = (key: ModuleKey, el: React.ReactElement) => (allowed.includes(key) ? el : <NoAccess />);

  if (loc.pathname.endsWith('/print')) {
    return <Routes><Route path="/sales/invoice/:id/print" element={<InvoicePrint />} /></Routes>;
  }

  const groups = [...new Set(NAV.map((n) => n.group))];
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand"><span className="logo">e</span>easyERP</div>
        <nav>
          {groups.map((g) => (
            <div key={g} className="nav-group">
              <div className="nav-group-label">{g}</div>
              {NAV.filter((n) => n.group === g && allowed.includes(n.key)).map((n) => (
                <NavLink key={n.key} to={n.path} end={n.path === '/'} className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
                  <span className="nav-icon" aria-hidden>{n.icon}</span>{n.label}
                  {n.key === 'approvals' && pending > 0 && <span className="nav-count">{pending}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot muted small">Prototype · data stays in this browser</div>
      </aside>
      <div className="main">
        <header className="topbar">
          <label className="topbar-select">
            <span className="muted small">Company (tenant)</span>
            <select value={s.tenantId} onChange={(e) => switchTenant(e.target.value)}>
              {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <span className="pill">{s.company.plan} plan</span>
          {s.company.lockDate && <span className="pill">🔒 Books locked to {s.company.lockDate}</span>}
          <div className="spacer" />
          <label className="topbar-select">
            <span className="muted small">Signed in as (switch to test roles)</span>
            <select value={s.currentUserId} onChange={(e) => act((d) => { d.currentUserId = e.target.value; })}>
              {s.users.map((u) => <option key={u.id} value={u.id}>{u.name} — {u.role}</option>)}
            </select>
          </label>
        </header>
        <main className="content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/approvals" element={guard('approvals', <Approvals />)} />
            <Route path="/sales/*" element={guard('sales', <Sales />)} />
            <Route path="/purchase/*" element={guard('purchase', <Purchase />)} />
            <Route path="/inventory" element={guard('inventory', <Inventory />)} />
            <Route path="/masters" element={guard('masters', <Masters />)} />
            <Route path="/accounting" element={guard('accounting', <Accounting />)} />
            <Route path="/customise" element={guard('customise', <Customise />)} />
            <Route path="/import" element={guard('import', <ImportPage />)} />
            <Route path="/audit" element={guard('audit', <Audit />)} />
            <Route path="/settings" element={guard('settings', <Settings />)} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </main>
      </div>
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.kind === 'error' ? '✕ ' : '✓ '}{t.text}</div>)}
      </div>
    </div>
  );
}

function NoAccess() {
  const { s } = useStore();
  return (
    <div className="card empty-state">
      <h2>No access</h2>
      <p className="muted">The {currentUser(s).role} role cannot open this module. Switch user at the top right.</p>
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <HashRouter>
        <Shell />
      </HashRouter>
    </StoreProvider>
  );
}
