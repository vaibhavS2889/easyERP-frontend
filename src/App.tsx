import type { ReactElement } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HashRouter, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { backendLabel } from './api/client';
import { Card } from './components/ui';
import { SessionProvider, useSession } from './session';
import Companies from './pages/Companies';
import CompanySettingsPage from './pages/CompanySettingsPage';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import Movements from './pages/Movements';
import Planned, { PLANNED } from './pages/Planned';
import TradeList, { InvoicePrint, OrderDetail } from './pages/Trade';
import ProductionPage, { WorkOrderDetail } from './pages/Production';
import Products, { ProductDetail } from './pages/Products';
import Profile from './pages/Profile';
import Stock from './pages/Stock';
import Users, { ROLE_LABEL } from './pages/Users';
import Warehouses from './pages/Warehouses';
import DataImport from './pages/Import';
import TallyExport from './pages/Accounts';
import UnitTransfers, { UnitTransferDetail } from './pages/UnitTransfers';
import { useUnits } from './pages/shared';

type Need = 'company' | 'owner' | 'inventory' | 'units' | 'purchase' | 'sales' | 'production' | 'viewUsers' | 'manageCompany' | 'tally' | 'import';
const NAV: { path: string; label: string; icon: string; group: string; need?: Need }[] = [
  { path: '/companies', label: 'Companies', icon: '🏢', group: 'Platform', need: 'owner' },
  { path: '/', label: 'Dashboard', icon: '◧', group: 'Overview', need: 'company' },
  { path: '/stock', label: 'Stock', icon: '▦', group: 'Inventory', need: 'inventory' },
  { path: '/movements', label: 'Movements', icon: '⇄', group: 'Inventory', need: 'inventory' },
  { path: '/products', label: 'Products', icon: '☰', group: 'Inventory', need: 'inventory' },
  { path: '/warehouses', label: 'Warehouses', icon: '⌂', group: 'Inventory', need: 'inventory' },
  { path: '/transfers', label: 'Unit transfers', icon: '⇆', group: 'Inventory', need: 'units' },
  { path: '/purchase', label: 'Purchase', icon: '↙', group: 'Buy & sell', need: 'purchase' },
  { path: '/sales', label: 'Sales', icon: '↗', group: 'Buy & sell', need: 'sales' },
  { path: '/production', label: 'Production', icon: '⚒', group: 'Make', need: 'production' },
  { path: '/accounts/tally', label: 'Tally export', icon: '₹', group: 'Accounts', need: 'tally' },
  { path: '/import', label: 'Import data', icon: '⇪', group: 'Admin', need: 'import' },
  { path: '/users', label: 'Users', icon: '👥', group: 'Admin', need: 'viewUsers' },
  { path: '/company', label: 'Company settings', icon: '⚙', group: 'Admin', need: 'manageCompany' },
  { path: '/profile', label: 'My profile', icon: '◉', group: 'Admin' },
];

function Shell() {
  const { user, company, backend, logout, toasts, can } = useSession();
  const here = useLocation().pathname;
  const units = useUnits(!!user && can.module.inventory);
  if (!user) return <><Login /><Toasts toasts={toasts} /></>;

  const has: Record<Need, boolean> = {
    company: !can.platformOwner,
    owner: can.platformOwner,
    inventory: can.module.inventory,
    units: can.module.inventory && units.enabled,
    purchase: can.module.purchase,
    sales: can.module.sales,
    production: can.module.production,
    viewUsers: can.viewUsers,
    manageCompany: can.manageCompany,
    tally: can.manageTrade,
    import: can.manageInventory,
  };
  const nav = NAV.filter((n) => !n.need || has[n.need]);
  const groups = [...new Set(nav.map((n) => n.group))];
  const guard = (ok: boolean, el: ReactElement) => (ok ? el : <NoAccess />);
  const inventory = (el: ReactElement) => (can.module.inventory ? el : <ModuleOff />);
  const trade = (m: 'purchase' | 'sales', el: ReactElement) => (can.module[m] ? el : <Navigate to={`/planned/${m}`} replace />);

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
          {!can.platformOwner && <div className="nav-group">
            <div className="nav-group-label">Planned · not in API yet</div>
            {PLANNED.filter((p) => !((p.key === 'sales' && can.module.sales) || (p.key === 'purchase' && can.module.purchase) || (p.key === 'import' && can.manageInventory))).map((p) => (
              <NavLink key={p.key} to={`/planned/${p.key}`} className={({ isActive }) => (isActive ? 'nav-item planned active' : 'nav-item planned')}>
                <span className="nav-icon" aria-hidden>{p.icon}</span>{p.label}
              </NavLink>
            ))}
          </div>}
        </nav>
        <div className="sidebar-foot muted small">easyERP-backend API v1</div>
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
          <ErrorBoundary resetKey={here}>
          <Routes>
            <Route path="/" element={can.platformOwner ? <Navigate to="/companies" replace /> : can.module.inventory ? <Dashboard /> : <NoModules />} />
            <Route path="/companies" element={guard(can.platformOwner, <Companies />)} />
            <Route path="/stock" element={inventory(<Stock />)} />
            <Route path="/movements" element={inventory(<Movements />)} />
            <Route path="/products" element={inventory(<Products />)} />
            <Route path="/products/:id" element={inventory(<ProductDetail />)} />
            <Route path="/warehouses" element={inventory(<Warehouses />)} />
            <Route path="/transfers" element={inventory(<UnitTransfers />)} />
            <Route path="/transfers/:id" element={inventory(<UnitTransferDetail />)} />
            <Route path="/purchase" element={trade('purchase', <TradeList key="p" kind="PURCHASE" />)} />
            <Route path="/purchase/:id" element={trade('purchase', <OrderDetail key="p" kind="PURCHASE" />)} />
            <Route path="/sales" element={trade('sales', <TradeList key="s" kind="SALE" />)} />
            <Route path="/sales/:id" element={trade('sales', <OrderDetail key="s" kind="SALE" />)} />
            <Route path="/sales/:id/invoice" element={trade('sales', <InvoicePrint />)} />
            <Route path="/production" element={can.module.production ? <ProductionPage /> : <Navigate to="/" replace />} />
            <Route path="/production/:id" element={can.module.production ? <WorkOrderDetail /> : <Navigate to="/" replace />} />
            <Route path="/accounts/tally" element={guard(can.manageTrade, <TallyExport />)} />
            <Route path="/import" element={guard(can.manageInventory, <DataImport />)} />
            <Route path="/users" element={guard(can.viewUsers, <Users />)} />
            <Route path="/company" element={guard(can.manageCompany, <CompanySettingsPage />)} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/planned/:key" element={<Planned />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
          </ErrorBoundary>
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
