import type { ApiErrorBody, Company, LoginResult, Me, Tokens, User } from './types';

/** Thrown for any non-2xx answer. `fieldErrors` holds the backend's validation messages per field. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get fieldErrors(): Record<string, string[]> {
    const d = this.details;
    if (this.code !== 'BAD_REQUEST' || !d || typeof d !== 'object') return {};
    return d as Record<string, string[]>;
  }

  /** One readable line, including the first field error and stock shortfalls. */
  get friendly(): string {
    if (this.code === 'INSUFFICIENT_STOCK') {
      const d = this.details as { available?: string; requested?: string } | undefined;
      // A server message that names the item and warehouse beats the generic one.
      if (this.message && this.message !== 'Insufficient stock') return this.message;
      return `Not enough stock: ${d?.available ?? '0'} available, ${d?.requested ?? '?'} requested.`;
    }
    const first = Object.entries(this.fieldErrors)[0];
    if (first) return `${first[0]}: ${first[1][0]}`;
    return this.message;
  }
}

export interface Request {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Path under /api/v1, or an absolute server path such as /health. */
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  token?: string;
}
export interface Response {
  status: number;
  body: unknown;
}
export type Transport = (req: Request) => Promise<Response>;

export type Backend = { mode: 'demo' } | { mode: 'live'; url: string };

const BACKEND_KEY = 'easyerp:backend';
const envUrl = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

export function defaultBackend(): Backend {
  return envUrl ? { mode: 'live', url: envUrl } : { mode: 'demo' };
}

export function loadBackend(): Backend {
  try {
    const raw = localStorage.getItem(BACKEND_KEY);
    if (raw) {
      const b = JSON.parse(raw) as Backend;
      if (b.mode === 'demo' || (b.mode === 'live' && b.url)) return b;
    }
  } catch { /* use default */ }
  return defaultBackend();
}

export function saveBackend(b: Backend) {
  localStorage.setItem(BACKEND_KEY, JSON.stringify(b));
}

export const backendLabel = (b: Backend) => (b.mode === 'demo' ? 'Demo data (in this browser)' : b.url.replace(/^https?:\/\//, ''));

export function qs(query: Request['query']) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function httpTransport(baseUrl: string): Transport {
  const base = baseUrl.replace(/\/+$/, '');
  return async (req) => {
    const url = (req.path.startsWith('/health') ? base : `${base}/api/v1`) + req.path + qs(req.query);
    let res: globalThis.Response;
    try {
      res = await fetch(url, {
        method: req.method,
        headers: {
          ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(req.token ? { Authorization: `Bearer ${req.token}` } : {}),
        },
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      });
    } catch {
      throw new ApiError(0, 'NETWORK', `Cannot reach the API at ${base}. Check the address, that the server is running, and that its CORS_ORIGIN allows this site.`);
    }
    const text = await res.text();
    let body: unknown = null;
    if (text) {
      try { body = JSON.parse(text); } catch { body = { error: { code: 'BAD_RESPONSE', message: `Unexpected response (${res.status})` } }; }
    }
    return { status: res.status, body };
  };
}

interface Session {
  accessToken: string;
  refreshToken: string;
  user: User;
  /** The user's company with its settings and modules; null for the platform owner. */
  company: Company | null;
}

/**
 * Talks to one backend: keeps the signed-in session, adds the bearer token,
 * and on a 401 rotates the refresh token once and retries.
 */
export class ApiClient {
  private session: Session | null;
  private refreshing: Promise<boolean> | null = null;
  private readonly sessionKey: string;
  /** Called when the session ends without the user asking (expired or revoked). */
  onSignedOut: (() => void) | null = null;

  constructor(private readonly transport: Transport, backendId: string) {
    this.sessionKey = `easyerp:session:${backendId}`;
    try {
      this.session = JSON.parse(localStorage.getItem(this.sessionKey) ?? 'null');
    } catch {
      this.session = null;
    }
  }

  get user() { return this.session?.user ?? null; }
  get company() { return this.session?.company ?? null; }

  private store(s: Session | null) {
    this.session = s;
    if (s) localStorage.setItem(this.sessionKey, JSON.stringify(s));
    else localStorage.removeItem(this.sessionKey);
  }

  setUser(user: User) {
    if (this.session) this.store({ ...this.session, user });
  }

  setCompany(company: Company | null) {
    if (this.session) this.store({ ...this.session, company });
  }

  /** Store what `/auth/me` returned: the user, and their company in full. */
  setMe({ company, ...user }: Me) {
    if (this.session) this.store({ ...this.session, user: { ...user, company: company && { id: company.id, code: company.code, name: company.name } }, company });
  }

  private static unwrap<T>(res: Response): T {
    if (res.status >= 200 && res.status < 300) return res.body as T;
    const e = (res.body as { error?: ApiErrorBody } | null)?.error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? `Request failed (${res.status})`, e?.details);
  }

  async health(): Promise<boolean> {
    const res = await this.transport({ method: 'GET', path: '/health' });
    return res.status === 200;
  }

  async login(email: string, password: string): Promise<{ user: User; company: Company | null }> {
    const r = ApiClient.unwrap<LoginResult>(await this.transport({ method: 'POST', path: '/auth/login', body: { email, password } }));
    // An older backend sends no company; treat that like the platform owner rather than crash.
    const company = r.company ?? null;
    this.store({ accessToken: r.accessToken, refreshToken: r.refreshToken, user: r.user, company });
    return { user: r.user, company };
  }

  async logout() {
    const s = this.session;
    this.store(null);
    if (s) await this.transport({ method: 'POST', path: '/auth/logout', body: { refreshToken: s.refreshToken } }).catch(() => undefined);
  }

  /** Forget the session locally, e.g. after a password change revoked it on the server. */
  endSession() { this.store(null); }

  private refresh(): Promise<boolean> {
    // One refresh at a time: refresh tokens are single-use, so parallel refreshes would sign the user out.
    this.refreshing ??= (async () => {
      const s = this.session;
      if (!s) return false;
      try {
        const t = ApiClient.unwrap<Tokens>(await this.transport({ method: 'POST', path: '/auth/refresh', body: { refreshToken: s.refreshToken } }));
        this.store({ ...s, accessToken: t.accessToken, refreshToken: t.refreshToken });
        return true;
      } catch {
        this.store(null);
        this.onSignedOut?.();
        return false;
      }
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async request<T>(method: Request['method'], path: string, opts: { query?: Request['query']; body?: unknown } = {}): Promise<T> {
    const send = () => this.transport({ method, path, ...opts, token: this.session?.accessToken });
    let res = await send();
    if (res.status === 401 && this.session && (await this.refresh())) res = await send();
    else if (res.status === 401 && this.session) { this.store(null); this.onSignedOut?.(); }
    return ApiClient.unwrap<T>(res);
  }

  get<T>(path: string, query?: Request['query']) { return this.request<T>('GET', path, { query }); }
  post<T>(path: string, body?: unknown) { return this.request<T>('POST', path, { body }); }
  patch<T>(path: string, body: unknown) { return this.request<T>('PATCH', path, { body }); }
  del<T>(path: string) { return this.request<T>('DELETE', path); }
}
