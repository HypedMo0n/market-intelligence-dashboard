import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import 'react-native-url-polyfill/auto';

/**
 * Supabase client.
 *
 * Session tokens go in the platform keychain/keystore via expo-secure-store,
 * not AsyncStorage. SecureStore has a 2048-byte limit per item and a Supabase
 * session can exceed it, so the adapter below chunks large values rather than
 * silently falling back to unencrypted storage — a fallback that would be
 * invisible in testing and catastrophic on a stolen device.
 */

const CHUNK_SIZE = 1800;
const CHUNK_COUNT_SUFFIX = '__chunks';

/** Only characters SecureStore accepts in a key. */
function safeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, '_');
}

const secureStorageAdapter = {
  async getItem(key: string): Promise<string | null> {
    const base = safeKey(key);
    const countRaw = await SecureStore.getItemAsync(`${base}${CHUNK_COUNT_SUFFIX}`);
    if (!countRaw) return SecureStore.getItemAsync(base);

    const count = Number(countRaw);
    if (!Number.isFinite(count) || count <= 0) return null;

    const parts: string[] = [];
    for (let i = 0; i < count; i++) {
      const part = await SecureStore.getItemAsync(`${base}__${i}`);
      // A missing chunk means a partially-written session. Treat it as absent
      // and force a fresh sign-in rather than returning a corrupt token.
      if (part === null) return null;
      parts.push(part);
    }
    return parts.join('');
  },

  async setItem(key: string, value: string): Promise<void> {
    const base = safeKey(key);
    await this.removeItem(key);

    if (value.length <= CHUNK_SIZE) {
      await SecureStore.setItemAsync(base, value, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      return;
    }

    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK_SIZE) {
      chunks.push(value.slice(i, i + CHUNK_SIZE));
    }
    for (let i = 0; i < chunks.length; i++) {
      await SecureStore.setItemAsync(`${base}__${i}`, chunks[i], {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    }
    await SecureStore.setItemAsync(`${base}${CHUNK_COUNT_SUFFIX}`, String(chunks.length), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },

  async removeItem(key: string): Promise<void> {
    const base = safeKey(key);
    const countRaw = await SecureStore.getItemAsync(`${base}${CHUNK_COUNT_SUFFIX}`);
    if (countRaw) {
      const count = Number(countRaw);
      for (let i = 0; i < count; i++) {
        await SecureStore.deleteItemAsync(`${base}__${i}`);
      }
      await SecureStore.deleteItemAsync(`${base}${CHUNK_COUNT_SUFFIX}`);
    }
    await SecureStore.deleteItemAsync(base);
  },
};

/** SecureStore does not exist on web; there we fall back to AsyncStorage. */
const storage = Platform.OS === 'web' ? AsyncStorage : secureStorageAdapter;

export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export function isSupabaseConfigured(): boolean {
  return SUPABASE_URL.length > 0 && SUPABASE_ANON_KEY.length > 0;
}

let client: SupabaseClient | null = null;

/**
 * Returns the client, or `null` when the project is not configured.
 *
 * Returning null rather than throwing lets the app boot and show a clear
 * "not configured" screen, which is far more useful to someone setting the
 * project up than a white screen and a stack trace.
 */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (client) return client;

  client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      storage,
      autoRefreshToken: true,
      persistSession: true,
      // React Native has no URL bar, so there is no callback URL to parse.
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
    global: {
      headers: { 'x-trace-client': 'mobile' },
    },
  });

  return client;
}

/** Test seam. */
export function __setSupabaseClient(next: SupabaseClient | null): void {
  client = next;
}

export { secureStorageAdapter };
