import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiClient, ApiError, httpTransport, loadBackend, saveBackend, type Backend } from './api/client';
import { endpoints, type Api } from './api/endpoints';
import { DemoServer } from './api/mock';
import type { Company, ModuleName, Role, User } from './api/types';
import { applyCompanySettings } from './lib/format';

interface Toast { id: number; kind: 'ok' | 'error'; text: string }

interface Session {
  backend: Backend;
  setBackend: (b: Backend) => void;
  client: ApiClient;
  api: Api;
  user: User | null;
  setUser: (u: User) => void;
  /** The user's company with settings and modules; null for the platform owner (and when signed out). */
  company: Company | null;
  setCompany: (c: Company) => void;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Sign out locally after the server ended the session (e.g. password change). */
  endSession: (message?: string) => void;
  resetDemo: (() => void) | null;
  can: Capabilities;
  toasts: Toast[];
  notify: (text: string, kind?: Toast['kind']) => void;
  /** Show an error from any API call as a toast. */
  fail: (e: unknown) => void;
}

/** What the backend lets each role do (see easyERP-backend routes), given the company's modules. */
export interface Capabilities {
  /** The platform owner: manages client companies, has no company data of their own. */
  platformOwner: boolean;
  /** The company has this module switched on. */
  module: Record<ModuleName, boolean>;
  manageInventory: boolean;
  adjustStock: boolean;
  viewUsers: boolean;
  manageUsers: boolean;
  /** Change the company's own name and settings. */
  manageCompany: boolean;
  /** Purchase or sales is switched on (only the in-browser demo serves them so far). */
  trade: boolean;
  /** Approve POs, record bills and invoices, payments, cancel orders, add vendors and customers. */
  manageTrade: boolean;
  /** Bills of materials, create, release, close and cancel work orders, approve production entries. */
  manageProduction: boolean;
}
export const capabilities = (role: Role | undefined, company: Company | null): Capabilities => {
  const has = (m: ModuleName) => !!company?.enabledModules.includes(m);
  const inventory = has('inventory');
  const purchase = inventory && has('purchase');
  const sales = inventory && has('sales');
  const production = inventory && has('production');
  const companyStaff = role === 'ADMIN' || role === 'MANAGER';
  return {
    platformOwner: role === 'SUPER_ADMIN',
    module: { inventory, purchase, sales, production },
    manageInventory: inventory && companyStaff,
    adjustStock: inventory && companyStaff,
    viewUsers: role === 'SUPER_ADMIN' || companyStaff,
    manageUsers: role === 'SUPER_ADMIN' || role === 'ADMIN',
    manageCompany: role === 'ADMIN' && !!company,
    trade: purchase || sales,
    manageTrade: (purchase || sales) && companyStaff,
    manageProduction: production && companyStaff,
  };
};

const Ctx = createContext<Session | null>(null);
let demo: DemoServer | null = null;

function makeClient(b: Backend) {
  if (b.mode === 'demo') {
    demo ??= new DemoServer();
    return new ApiClient(demo.transport, 'demo');
  }
  return new ApiClient(httpTransport(b.url), `live:${b.url}`);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [backend, setBackendState] = useState<Backend>(loadBackend);
  const client = useMemo(() => makeClient(backend), [backend]);
  const api = useMemo(() => endpoints(client), [client]);
  const [user, setUserState] = useState<User | null>(client.user);
  const [company, setCompanyState] = useState<Company | null>(client.company);
  // Formatting helpers read the settings directly, so set them before children render.
  applyCompanySettings(company?.settings);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const notify = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3000);
  }, []);

  const fail = useCallback((e: unknown) => {
    notify(e instanceof ApiError ? e.friendly : `Unexpected error: ${(e as Error).message}`, 'error');
    if (!(e instanceof ApiError)) console.error(e);
  }, [notify]);

  useEffect(() => {
    setUserState(client.user);
    setCompanyState(client.company);
    client.onSignedOut = () => { setUserState(null); setCompanyState(null); notify('Your session ended. Please sign in again.', 'error'); };
    // Pick up role, name, module or settings changes made since the last visit.
    if (client.user) {
      endpoints(client).me().then((me) => { client.setMe(me); setUserState(client.user); setCompanyState(client.company); }).catch(() => undefined);
    }
    return () => { client.onSignedOut = null; };
  }, [client, notify]);

  const signedOut = () => { setUserState(null); setCompanyState(null); };

  const value = useMemo<Session>(() => ({
    backend,
    setBackend: (b) => { saveBackend(b); setBackendState(b); },
    client,
    api,
    user,
    setUser: (u) => { client.setUser(u); setUserState(u); },
    company,
    setCompany: (c) => {
      client.setCompany(c);
      if (client.user) client.setUser({ ...client.user, company: { id: c.id, code: c.code, name: c.name } });
      setCompanyState(c);
      setUserState(client.user);
    },
    login: async (email, password) => {
      const r = await client.login(email, password);
      setCompanyState(r.company);
      setUserState(r.user);
    },
    // The next person to sign in starts on the home page, not wherever the last one was.
    logout: async () => { await client.logout(); signedOut(); window.location.hash = '#/'; },
    endSession: (message) => { client.endSession(); signedOut(); if (message) notify(message); },
    resetDemo: backend.mode === 'demo' ? () => { demo?.reset(); client.endSession(); signedOut(); notify('Demo data reset'); } : null,
    can: capabilities(user?.role, company),
    toasts,
    notify,
    fail,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [backend, client, api, user, company, toasts, notify, fail]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSession outside provider');
  return c;
}

/**
 * Load data from the API. Re-runs when `deps` change; `reload()` fetches again.
 * Errors are kept in `error` for the page to show.
 */
export function useLoad<T>(fn: (api: Api) => Promise<T>, deps: unknown[]) {
  const { api } = useSession();
  const [state, setState] = useState<{ data: T | null; error: ApiError | Error | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    fn(api).then(
      (data) => live && setState({ data, error: null, loading: false }),
      (error) => live && setState((s) => ({ data: s.data, error, loading: false })),
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, tick, ...deps]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

/** Debounce a fast-changing value, e.g. a search box. */
export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
