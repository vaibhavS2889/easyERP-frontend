import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiClient, ApiError, httpTransport, loadBackend, saveBackend, type Backend } from './api/client';
import { endpoints, type Api } from './api/endpoints';
import { DemoServer } from './api/mock';
import type { Role, User } from './api/types';

interface Toast { id: number; kind: 'ok' | 'error'; text: string }

interface Session {
  backend: Backend;
  setBackend: (b: Backend) => void;
  client: ApiClient;
  api: Api;
  user: User | null;
  setUser: (u: User) => void;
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

/** What the backend lets each role do (see easyERP-backend routes). */
export interface Capabilities {
  manageInventory: boolean;
  adjustStock: boolean;
  viewUsers: boolean;
  manageUsers: boolean;
}
export const capabilities = (role: Role | undefined): Capabilities => ({
  manageInventory: role === 'ADMIN' || role === 'MANAGER',
  adjustStock: role === 'ADMIN' || role === 'MANAGER',
  viewUsers: role === 'ADMIN' || role === 'MANAGER',
  manageUsers: role === 'ADMIN',
});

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
    client.onSignedOut = () => { setUserState(null); notify('Your session ended. Please sign in again.', 'error'); };
    // Pick up role or name changes made by an admin since the last visit.
    if (client.user) client.get<User>('/auth/me').then((u) => { client.setUser(u); setUserState(u); }).catch(() => undefined);
    return () => { client.onSignedOut = null; };
  }, [client, notify]);

  const value = useMemo<Session>(() => ({
    backend,
    setBackend: (b) => { saveBackend(b); setBackendState(b); },
    client,
    api,
    user,
    setUser: (u) => { client.setUser(u); setUserState(u); },
    login: async (email, password) => { setUserState(await client.login(email, password)); },
    logout: async () => { await client.logout(); setUserState(null); },
    endSession: (message) => { client.endSession(); setUserState(null); if (message) notify(message); },
    resetDemo: backend.mode === 'demo' ? () => { demo?.reset(); client.endSession(); setUserState(null); notify('Demo data reset'); } : null,
    can: capabilities(user?.role),
    toasts,
    notify,
    fail,
  }), [backend, client, api, user, toasts, notify, fail]);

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
