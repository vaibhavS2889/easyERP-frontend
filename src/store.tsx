import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ErpError } from './lib/engine';
import { buildTenant, SCHEMA, tenantList } from './lib/seed';
import type { TenantState } from './lib/types';

/**
 * Each tenant's data lives under its own storage key, standing in for the
 * row-level tenant isolation the backend will enforce.
 */
const key = (tenantId: string) => `easyerp:v${SCHEMA}:tenant:${tenantId}`;
const ACTIVE = 'easyerp:active-tenant';

function load(tenantId: string): TenantState {
  try {
    const raw = localStorage.getItem(key(tenantId));
    if (raw) {
      const s = JSON.parse(raw) as TenantState;
      if (s.schema === SCHEMA) return s;
    }
  } catch { /* fall through to fresh seed */ }
  const s = buildTenant(tenantId);
  save(s);
  return s;
}

function save(s: TenantState) {
  try { localStorage.setItem(key(s.tenantId), JSON.stringify(s)); } catch { /* storage full or blocked: keep in memory */ }
}

interface Toast { id: number; kind: 'ok' | 'error'; text: string }

interface Store {
  s: TenantState;
  tenants: typeof tenantList;
  switchTenant: (id: string) => void;
  /** Run a mutation on a copy; on error nothing changes and the message is shown. Returns success. */
  act: (fn: (draft: TenantState) => void, success?: string | ((draft: TenantState) => string)) => boolean;
  resetTenant: () => void;
  toasts: Toast[];
  notify: (text: string, kind?: Toast['kind']) => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [tenantId, setTenantId] = useState(() => localStorage.getItem(ACTIVE) ?? tenantList[0].id);
  const [s, setS] = useState<TenantState>(() => load(tenantId));
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => { localStorage.setItem(ACTIVE, tenantId); }, [tenantId]);

  const notify = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3000);
  }, []);

  const act = useCallback((fn: (d: TenantState) => void, success?: string | ((d: TenantState) => string)) => {
    const draft = structuredClone(s);
    try {
      fn(draft);
    } catch (e) {
      notify(e instanceof ErpError ? e.message : `Unexpected error: ${(e as Error).message}`, 'error');
      if (!(e instanceof ErpError)) console.error(e);
      return false;
    }
    save(draft);
    setS(draft);
    if (success) notify(typeof success === 'function' ? success(draft) : success);
    return true;
  }, [s, notify]);

  const value = useMemo<Store>(() => ({
    s,
    tenants: tenantList,
    switchTenant: (id) => { setTenantId(id); setS(load(id)); },
    act,
    resetTenant: () => {
      localStorage.removeItem(key(s.tenantId));
      setS(load(s.tenantId));
      notify('Demo data reset');
    },
    toasts,
    notify,
  }), [s, act, toasts, notify]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useStore outside provider');
  return c;
}
