import type { ReactElement } from 'react';
import { HashRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { backendLabel } from './api/client';
import { Card } from './components/ui';
import { SessionProvider, useSession } from './session';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import Movements from './pages/Movements';
import Planned, { PLANNED } from './pages/Planned';
import Products, { ProductDetail } from './pages/Products';
import Profile from './pages/Profile';
import Stock from './pages/Stock';
import Users, { ROLE_LABEL } from './pages/Users';
import Warehouses from './pages/Warehouses';

const NAV = [
  { path: '/', label: 'Dashboard', icon: '◧', group: 'Overview' },
  { path: '/stock', label: 'Stock', icon: '▦', group: 'Inventory' },
  { path: '/movements', label: 'Movements', icon: '⇄', group: 'Inventory' },
  { path: '/products', label: 'Products', icon: '☰', group: 'Inventory' },
  { path: '/warehouses', label: 'Warehouses', icon: '⌂', group: 'Inventory' },
  { path: '/users', label: 'Users', icon: '👥', group: 'Admin', need: 'viewUsers' as const },
  { path: '/profile', label: 'My profile', icon: '◉', group: 'Admin' },
];

function Shell() {
  const { user, backend, logout, toasts, can } = useSession();
  if (!user) return <><Login /><Toasts toasts={toasts} /></>;

  const nav = NAV.filter((n) => !n.need || can[n.need]);
  const groups = [...new Set(nav.map((n) => n.group))];
  const guard = (ok: boolean, el: ReactElement) => (ok ? el : <NoAccess />);

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand"><span className="logo">e</span>easyERP</div>
        <nav>
          {groups.map((g) => (
            <div key={g} className="nav-group">
              <div className="nav-group-label">{g}</div>
              {nav.filter((n) => n.group === g).map((n) => (
                <NavLink key={n.path} to={n.path} end={n.path === '/'} className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
                  <span className="nav-icon" aria-hidden>{n.icon}</span>{n.label}
                </NavLink>
              ))}
            </div>
          ))}
          <div className="nav-group">
            <div className="nav-group-label">Planned · not in API yet</div>
            {PLANNED.map((p) => (
              <NavLink key={p.key} to={`/planned/${p.key}`} className={({ isActive }) => (isActive ? 'nav-item planned active' : 'nav-item planned')}>
                <span className="nav-icon" aria-hidden>{p.icon}</span>{p.label}
              </NavLink>
            ))}
          </div>
        </nav>
        <div className="sidebar-foot muted small">easyERP-backend API v1</div>
      </aside>
      <div className="main">
        <header className="topbar">
          <span className={`conn ${backend.mode}`} title={backend.mode === 'demo' ? 'Built-in demo server: same API contract, data kept in this browser' : 'Connected to easyERP-backend'}>
            <span className={`dot ${backend.mode}`} />{backend.mode === 'demo' ? 'Demo data · in this browser' : `Live API · ${backendLabel(backend)}`}
          </span>
          <div className="spacer" />
          <span className="who">
            <strong>{user.firstName} {user.lastName}</strong>
            <span className="muted small">{user.email} · {ROLE_LABEL[user.role]}</span>
          </span>
          <button type="button" className="btn sm" onClick={logout}>Sign out</button>
        </header>
        <main className="content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/stock" element={<Stock />} />
            <Route path="/movements" element={<Movements />} />
            <Route path="/products" element={<Products />} />
            <Route path="/products/:id" element={<ProductDetail />} />
            <Route path="/warehouses" element={<Warehouses />} />
            <Route path="/users" element={guard(can.viewUsers, <Users />)} />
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
      <p className="muted">The {user && ROLE_LABEL[user.role]} role cannot open this page. Sign in as an admin or manager.</p>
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
