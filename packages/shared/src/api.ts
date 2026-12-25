import type {
  Alert,
  AuthConfig,
  SignupIn,
  SignupResult,
  AlertState,
  CollectionSession,
  Device,
  DeviceCreate,
  DeviceUpdate,
  DeviceWithKey,
  Fruit,
  Health,
  Latest,
  ModelCard,
  Overview,
  ReadingFilters,
  ReadingPage,
  SessionCreate,
  Summary,
  TimeBucket,
  Token,
  User,
  UserCreate,
  UserUpdate,
} from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiOptions {
  /** Server origin, e.g. https://enose.example.com — no trailing /api/v1. */
  baseUrl: () => string;
  getToken: () => string | null;
  /** Called on a 401 for a signed-in request, so the app can sign out. */
  onUnauthorized?: () => void;
}

type Query = Record<string, string | number | boolean | undefined | null>;

function qs(q?: Query): string {
  if (!q) return '';
  const parts = Object.entries(q)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

/** FastAPI returns {detail: string} or {detail: [{msg, loc}]} for validation errors. */
function messageFrom(body: unknown, status: number): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.length) {
    const first = detail[0] as { msg?: string; loc?: (string | number)[] };
    const field = first.loc?.filter((p) => p !== 'body').join('.');
    return field ? `${field}: ${first.msg}` : (first.msg ?? 'Invalid input');
  }
  if (status === 0) return 'Cannot reach the server. Check the connection and server address.';
  if (status >= 500) return 'The server had a problem. Try again in a moment.';
  return `Request failed (${status})`;
}

export function normalizeBase(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/api\/v1$/, '');
}

export function createApi(opts: ApiOptions) {
  const root = () => `${normalizeBase(opts.baseUrl())}/api/v1`;

  async function request<T>(method: string, path: string, body?: unknown, query?: Query) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await fetch(`${root()}${path}${qs(query)}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, messageFrom(null, 0));
    }
    if (res.status === 204) return undefined as T;
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 && token) opts.onUnauthorized?.();
      throw new ApiError(res.status, messageFrom(data, res.status));
    }
    return data as T;
  }

  const get = <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query);
  const post = <T>(path: string, body?: unknown, query?: Query) =>
    request<T>('POST', path, body, query);
  const patch = <T>(path: string, body: unknown) => request<T>('PATCH', path, body);
  const del = (path: string) => request<void>('DELETE', path);

  return {
    root,
    health: () => get<Health>('/health'),

    login: (email: string, password: string) => post<Token>('/auth/login', { email, password }),
    me: () => get<User>('/auth/me'),
    authConfig: () => get<AuthConfig>('/auth/config'),
    signup: (body: SignupIn) => post<SignupResult>('/auth/signup', body),
    changePassword: (current_password: string, new_password: string) =>
      post<void>('/auth/change-password', { current_password, new_password }),

    users: () => get<User[]>('/users'),
    createUser: (body: UserCreate) => post<User>('/users', body),
    updateUser: (id: number, body: UserUpdate) => patch<User>(`/users/${id}`, body),

    devices: () => get<Device[]>('/devices'),
    device: (id: number) => get<Device>(`/devices/${id}`),
    createDevice: (body: DeviceCreate) => post<DeviceWithKey>('/devices', body),
    updateDevice: (id: number, body: DeviceUpdate) => patch<Device>(`/devices/${id}`, body),
    rotateKey: (id: number) => post<DeviceWithKey>(`/devices/${id}/rotate-key`),
    deleteDevice: (id: number) => del(`/devices/${id}`),
    /** New fruit went into the chamber: restarts smoothing and closes freshness alerts. Any signed-in user. */
    newBatch: (id: number, fruit?: Fruit) => post<Device>(`/devices/${id}/new-batch`, fruit ? { fruit } : {}),

    overview: () => get<Overview>('/overview'),
    latest: (device_id?: number) => get<Latest[]>('/readings/latest', { device_id }),
    readings: (f: ReadingFilters = {}) => get<ReadingPage>('/readings', { ...f }),
    /** URL for the CSV export; it needs the bearer header, so fetch it with exportCsv. */
    exportCsv: async (f: ReadingFilters = {}) => {
      const token = opts.getToken();
      const res = await fetch(`${root()}/readings/export.csv${qs({ ...f })}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new ApiError(res.status, messageFrom(null, res.status));
      return res.blob();
    },

    summary: (q: { device_id?: number; from?: string; to?: string } = {}) =>
      get<Summary>('/analytics/summary', q),
    timeseries: (
      q: { device_id?: number; from?: string; to?: string; bucket?: 'hour' | 'day' } = {},
    ) => get<TimeBucket[]>('/analytics/timeseries', q),

    alerts: (q: { state?: AlertState; device_id?: number; limit?: number } = {}) =>
      get<Alert[]>('/alerts', q),
    acknowledge: (id: number) => post<Alert>(`/alerts/${id}/acknowledge`),
    acknowledgeAll: (device_id?: number) =>
      post<void>('/alerts/acknowledge-all', undefined, { device_id }),

    sessions: (device_id?: number) => get<CollectionSession[]>('/sessions', { device_id }),
    startSession: (body: SessionCreate) => post<CollectionSession>('/sessions', body),
    stopSession: (id: number) => post<CollectionSession>(`/sessions/${id}/stop`),

    model: () => get<ModelCard>('/model'),
  };
}

export type Api = ReturnType<typeof createApi>;

/** Query keys shared by both clients, so invalidation works the same way. */
export const keys = {
  health: ['health'] as const,
  me: ['me'] as const,
  authConfig: ['auth-config'] as const,
  overview: ['overview'] as const,
  latest: (id?: number) => ['latest', id ?? 'all'] as const,
  readings: (f: ReadingFilters) => ['readings', f] as const,
  devices: ['devices'] as const,
  device: (id: number) => ['devices', id] as const,
  alerts: (state: AlertState) => ['alerts', state] as const,
  sessions: ['sessions'] as const,
  summary: (q: object) => ['summary', q] as const,
  timeseries: (q: object) => ['timeseries', q] as const,
  users: ['users'] as const,
  model: ['model'] as const,
};

/** How often live data refreshes. The ESP32 posts every few seconds. */
export const POLL_MS = { live: 5_000, overview: 10_000, alerts: 15_000 } as const;
