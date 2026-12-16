import type { ConnectionStatus, InvokeLogEntry, Registration, RelayConfig } from './protocol';

export const STORAGE_KEYS = {
  config: 'config',
  registrations: 'registrations',
  invokeLog: 'invokeLog',
  status: 'status',
} as const;

export const MAX_LOGS = 200;

export const DEFAULT_CONFIG: RelayConfig = {
  relayUrl: 'ws://127.0.0.1:8899/ws/agent',
  token: '',
  agentName: 'default-agent',
  agentId: '',
};

export const DEFAULT_STATUS: ConnectionStatus = { state: 'disconnected', updatedAt: 0 };

export async function storageGet<T>(key: string, fallback: T): Promise<T> {
  const bag = await chrome.storage.local.get(key);
  const value = bag[key];
  return value === undefined ? fallback : (value as T);
}

export async function storageSet(key: string, value: unknown): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}

export async function getConfig(): Promise<RelayConfig> {
  const stored = await storageGet<Partial<RelayConfig>>(STORAGE_KEYS.config, {});
  const config: RelayConfig = { ...DEFAULT_CONFIG, ...stored };
  if (!config.agentId) {
    config.agentId = crypto.randomUUID();
    await storageSet(STORAGE_KEYS.config, config);
  }
  return config;
}

export async function setConfig(config: RelayConfig): Promise<void> {
  await storageSet(STORAGE_KEYS.config, config);
}

export async function getRegistrations(): Promise<Registration[]> {
  return storageGet<Registration[]>(STORAGE_KEYS.registrations, []);
}

export async function setRegistrations(list: Registration[]): Promise<void> {
  await storageSet(STORAGE_KEYS.registrations, list);
}

export async function getLogs(): Promise<InvokeLogEntry[]> {
  return storageGet<InvokeLogEntry[]>(STORAGE_KEYS.invokeLog, []);
}

let logChain: Promise<void> = Promise.resolve();

/** Serialized read-modify-write so concurrent invokes never drop log entries. */
export function appendLog(entry: InvokeLogEntry): Promise<void> {
  logChain = logChain
    .then(async () => {
      const logs = await getLogs();
      logs.unshift(entry);
      await storageSet(STORAGE_KEYS.invokeLog, logs.slice(0, MAX_LOGS));
    })
    .catch(() => undefined);
  return logChain;
}

export async function clearLogs(): Promise<void> {
  await storageSet(STORAGE_KEYS.invokeLog, []);
}

export async function getStatus(): Promise<ConnectionStatus> {
  return storageGet<ConnectionStatus>(STORAGE_KEYS.status, { ...DEFAULT_STATUS });
}

export async function setStatus(status: ConnectionStatus): Promise<void> {
  await storageSet(STORAGE_KEYS.status, status);
}
