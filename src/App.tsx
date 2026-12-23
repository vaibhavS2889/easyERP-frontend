import type { ReactElement } from 'react';
import { HashRouter, Link, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { backendLabel } from './api/client';
import { Card } from './components/ui';
import { SessionProvider, useSession } from './session';
import Companies from './pages/Companies';
import CompanySettingsPage from './pages/CompanySettingsPage';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import Movements from './pages/Movements';
import Planned, { PLANNED } from './pages/Planned';
import Products, { ProductDetail } from './pages/Products';
import Profile from './pages/Profile';
import Stock from './pages/Stock';
import Users, { ROLE_LABEL } from './pages/Users';
import Warehouses from './pages/Warehouses';

type Need = 'company' | 'owner' | 'inventory' | 'viewUsers' | 'manageCompany';
// Line icons (24×24 stroke paths), drawn in the nav's text colour.
const ICONS = {
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  stock: 'M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8',
  moves: 'M4 8h14l-4-4M20 16H6l4 4',
  items: 'M4 6h16M4 12h16M4 18h10',
  warehouse: 'M3 21V9l9-6 9 6v12M9 21v-6h6v6',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 3.5a4 4 0 0 1 0 7.5M22 21c0-3-1.5-5-4-5.6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  companies: 'M3 21h18M5 21V5l7-3v19M19 21V9l-7-3M9 9h.01M9 13h.01M9 17h.01M15 13h.01M15 17h.01',
};
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);

const NAV: { path: string; label: string; icon: keyof typeof ICONS; group: string; need?: Need }[] = [
  { path: '/companies', label: 'Companies', icon: 'companies', group: 'Platform', need: 'owner' },
  { path: '/', label: 'Home', icon: 'home', group: '', need: 'company' },
  { path: '/stock', label: 'Stock on hand', icon: 'stock', group: 'Inventory', need: 'inventory' },
  { path: '/movements', label: 'Stock in & out', icon: 'moves', group: 'Inventory', need: 'inventory' },
  { path: '/products', label: 'Items', icon: 'items', group: 'Inventory', need: 'inventory' },
  { path: '/warehouses', label: 'Warehouses', icon: 'warehouse', group: 'Inventory', need: 'inventory' },
  { path: '/users', label: 'Users', icon: 'users', group: 'Team & settings', need: 'viewUsers' },
  { path: '/company', label: 'Company settings', icon: 'settings', group: 'Team & settings', need: 'manageCompany' },
  { path: '/profile', label: 'My profile', icon: 'profile', group: 'Team & settings' },
];

function Shell() {
  const { user, company, backend, logout, toasts, can } = useSession();
  if (!user) return <><Login /><Toasts toasts={toasts} /></>;

  const has: Record<Need, boolean> = {
    company: !can.platformOwner,
    owner: can.platformOwner,
    inventory: can.module.inventory,
    viewUsers: can.viewUsers,
    manageCompany: can.manageCompany,
  };
  const nav = NAV.filter((n) => !n.need || has[n.need]);
  const groups = [...new Set(nav.map((n) => n.group))];
  const guard = (ok: boolean, el: ReactElement) => (ok ? el : <NoAccess />);
  const inventory = (el: ReactElement) => (can.module.inventory ? el : <ModuleOff />);

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand"><span className="logo">e</span><span>easyERP<small>{company?.name ?? 'Platform owner'}</small></span></div>
        <nav>
          {groups.map((g) => (
            <div key={g} className="nav-group">
              {g && <div className="nav-group-label">{g}</div>}
              {nav.filter((n) => n.group === g).map((n) => (
                <NavLink key={n.path} to={n.path} end={n.path === '/'} className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
                  <span className="nav-icon" aria-hidden><Icon d={ICONS[n.icon]} /></span>{n.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        {!can.platformOwner && (
          <div className="sidebar-foot">
            <div className="coming-soon">
              <strong>Coming soon</strong>
              {PLANNED.slice(0, 4).map((p, i) => <span key={p.key}>{i ? ', ' : ''}<Link to={`/planned/${p.key}`}>{p.label}</Link></span>)} and more.
            </div>
          </div>
        )}
      </aside>
      <div className="main">
        <header className="topbar">
          <span className={`conn ${backend.mode}`} title={backend.mode === 'demo' ? 'Built-in demo server: same API contract, data kept in this browser' : 'Connected to easyERP-backend'}>
            <span className={`dot ${backend.mode}`} />{backend.mode === 'demo' ? 'Demo data · in this browser' : `Live API · ${backendLabel(backend)}`}
          </span>
          {company
            ? <span className="company-chip" title={`Company code ${company.code}`}>{company.name}</span>
            : <span className="company-chip owner">Platform owner</span>}
          <div className="spacer" />
          <span className="who">
            <strong>{user.firstName} {user.lastName}</strong>
            <span className="muted small">{user.email} · {ROLE_LABEL[user.role]}</span>
          </span>
          <button type="button" className="btn sm" onClick={logout}>Sign out</button>
        </header>
        <main className="content">
          <Routes>
            <Route path="/" element={can.platformOwner ? <Navigate to="/companies" replace /> : can.module.inventory ? <Dashboard /> : <NoModules />} />
            <Route path="/companies" element={guard(can.platformOwner, <Companies />)} />
            <Route path="/stock" element={inventory(<Stock />)} />
            <Route path="/movements" element={inventory(<Movements />)} />
            <Route path="/products" element={inventory(<Products />)} />
            <Route path="/products/:id" element={inventory(<ProductDetail />)} />
            <Route path="/warehouses" element={inventory(<Warehouses />)} />
            <Route path="/users" element={guard(can.viewUsers, <Users />)} />
            <Route path="/company" element={guard(can.manageCompany, <CompanySettingsPage />)} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/planned/:key" element={<Planned />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </main>
      </div>
      <Toasts toasts={toasts} />
    </div>
  );
}

function Toasts({ toasts }: { toasts: { id: number; kind: 'ok' | 'error'; text: string }[] }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.kind === 'error' ? '✕ ' : '✓ '}{t.text}</div>)}
    </div>
  );
}

function NoAccess() {
  const { user } = useSession();
  return (
    <Card className="empty-state">
      <h2>No access</h2>
      <p className="muted">The {user && ROLE_LABEL[user.role]} role cannot open this page.</p>
    </Card>
  );
}

function ModuleOff() {
  const { can, company } = useSession();
  return (
    <Card className="empty-state">
      <h2>{can.platformOwner ? 'Company data only' : 'Inventory is not switched on'}</h2>
      <p className="muted">{can.platformOwner
        ? 'Inventory belongs to each client company. Sign in as one of its users to see it.'
        : `${company?.name ?? 'Your company'} doesn't have the Inventory module. Ask easyERP to switch it on.`}</p>
    </Card>
  );
}

/** Home page for a company with no modules switched on yet. */
function NoModules() {
  const { user, company, can } = useSession();
  return (
    <Card className="empty-state">
      <h2>Welcome, {user?.firstName}</h2>
      <p className="muted">{company?.name} has no modules switched on yet, so there's nothing to show here. easyERP turns modules on for your company.</p>
      <p className="muted">{can.manageCompany ? 'Meanwhile you can add your team under Users and set your currency and date format under Company settings.' : 'You can update your name and password under My profile.'}</p>
    </Card>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <HashRouter>
        <Shell />
      </HashRouter>
    </SessionProvider>
  );
}
