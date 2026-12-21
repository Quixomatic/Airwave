/**
 * Credentials live in the OS credential store (Windows Credential Manager, macOS Keychain, libsecret) via Bun.secrets,
 * under one service name. An env var (e.g. from a gitignored .env.local) overrides the stored value. Values are only
 * ever read here, on the server; nothing returns them to the browser or logs them.
 */
const SERVICE = "airwave-build-dashboard";

export const SECRETS = {
  "github-token": { env: "BUILD_DASHBOARD_GITHUB_TOKEN" },
  "expo-token": { env: "BUILD_DASHBOARD_EXPO_TOKEN" },
  /** JSON {keyId, issuerId, privateKey} (privateKey = the .p8 PEM). */
  "asc-key": { env: "BUILD_DASHBOARD_ASC_KEY" },
  /** JSON {clientEmail, privateKey, tokenUri}: only the fields token exchange needs, to fit Credential Manager. */
  "play-service-account": { env: "BUILD_DASHBOARD_PLAY_SERVICE_ACCOUNT" },
} as const;

/** Windows Credential Manager rejects generic credentials over 2,560 bytes. */
export const MAX_SECRET_BYTES = 2500;

export type SecretName = keyof typeof SECRETS;

export interface SecretValue {
  value: string;
  source: "keychain" | "env";
}

export interface SecretStore {
  get(name: SecretName): Promise<SecretValue | null>;
  set(name: SecretName, value: string): Promise<void>;
  delete(name: SecretName): Promise<void>;
}

export const osSecretStore: SecretStore = {
  async get(name) {
    const fromEnv = process.env[SECRETS[name].env]?.trim();
    if (fromEnv) return { value: fromEnv, source: "env" };
    try {
      const value = await Bun.secrets.get({ service: SERVICE, name });
      return value ? { value, source: "keychain" } : null;
    } catch {
      return null;
    }
  },
  async set(name, value) {
    if (new TextEncoder().encode(value).length > MAX_SECRET_BYTES) throw new Error(`The ${name} value is too large for the credential store`);
    await Bun.secrets.set({ service: SERVICE, name, value });
  },
  async delete(name) {
    await Bun.secrets.delete({ service: SERVICE, name });
  },
};

/** For tests: an in-memory store. */
export function memorySecretStore(initial: Partial<Record<SecretName, string>> = {}): SecretStore {
  const values = new Map<SecretName, string>(Object.entries(initial) as [SecretName, string][]);
  return {
    async get(name) {
      const value = values.get(name);
      return value ? { value, source: "keychain" } : null;
    },
    async set(name, value) {
      values.set(name, value);
    },
    async delete(name) {
      values.delete(name);
    },
  };
}
