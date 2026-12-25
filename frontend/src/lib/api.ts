import { createApi } from '@enose/shared';

const TOKEN_KEY = 'enose.token';

let unauthorizedHandler: (() => void) | null = null;

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export function onUnauthorized(fn: () => void) {
  unauthorizedHandler = fn;
}

// Empty VITE_API_URL means same origin: the dev server and production host proxy /api.
export const api = createApi({
  baseUrl: () => import.meta.env.VITE_API_URL || window.location.origin,
  getToken: tokenStore.get,
  onUnauthorized: () => unauthorizedHandler?.(),
});
