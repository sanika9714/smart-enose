import { createApi, normalizeBase } from '@enose/shared';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const TOKEN_KEY = 'enose.token';
const SERVER_KEY = 'enose.server';

/** A phone can't reach "localhost" on the computer, so in development guess the
 * computer's LAN address from the Metro host and assume the API is on :8000. */
function defaultServer(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return normalizeBase(fromEnv);
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (host) return `http://${host}:8000`;
  return Platform.OS === 'android' ? 'http://10.0.2.2:8000' : 'http://localhost:8000';
}

// Read once at start-up (hydrate), then kept in memory so requests stay synchronous.
let token: string | null = null;
let server = defaultServer();
let unauthorized: (() => void) | null = null;

const store = {
  get: (k: string) => (Platform.OS === 'web' ? Promise.resolve(localStorage.getItem(k)) : SecureStore.getItemAsync(k)),
  set: (k: string, v: string) =>
    Platform.OS === 'web' ? Promise.resolve(localStorage.setItem(k, v)) : SecureStore.setItemAsync(k, v),
  del: (k: string) =>
    Platform.OS === 'web' ? Promise.resolve(localStorage.removeItem(k)) : SecureStore.deleteItemAsync(k),
};

export const session = {
  async hydrate() {
    const [t, s] = await Promise.all([store.get(TOKEN_KEY), store.get(SERVER_KEY)]);
    token = t;
    if (s) server = s;
    return { token, server };
  },
  token: () => token,
  server: () => server,
  defaultServer,
  async setToken(t: string | null) {
    token = t;
    await (t ? store.set(TOKEN_KEY, t) : store.del(TOKEN_KEY));
  },
  async setServer(url: string) {
    server = normalizeBase(url);
    await store.set(SERVER_KEY, server);
  },
  onUnauthorized(fn: () => void) {
    unauthorized = fn;
  },
};

export const api = createApi({
  baseUrl: () => server,
  getToken: () => token,
  onUnauthorized: () => unauthorized?.(),
});
