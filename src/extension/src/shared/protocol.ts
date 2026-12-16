export type RegistrationMode = 'path' | 'expression';

export interface Registration {
  id: string;
  name: string;
  mode: RegistrationMode;
  /** Global function path, e.g. "AppCrypto.encrypt" (mode === 'path'). */
  path?: string;
  /** JS function expression source, e.g. "async (data, key) => ..." (mode === 'expression'). */
  code?: string;
  /** Chrome match pattern of the target page, e.g. "https://example.com/*". */
  urlPattern: string;
  description: string;
  updatedAt: string;
}

export interface RelayConfig {
  relayUrl: string;
  token: string;
  agentName: string;
  agentId: string;
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected';

export interface ConnectionStatus {
  state: ConnectionState;
  lastError?: string;
  connectedAt?: number;
  updatedAt: number;
}

export interface InvokeLogEntry {
  id: string;
  ts: number;
  functionName: string;
  source: 'relay' | 'test';
  mode: RegistrationMode | 'unknown';
  itemCount: number;
  ok: boolean;
  elapsedMs: number;
  tabId?: number;
  tabUrl?: string;
  errorCode?: string;
  errorMessage?: string;
  preview?: string;
}

export interface FunctionInfo {
  name: string;
  description: string;
  url_pattern: string;
}

export interface InvokeError {
  code: string;
  message: string;
}

export type ItemResult =
  | { ok: true; value: unknown }
  | { ok: false; error: InvokeError };

// ---- Relay -> Agent messages ----

export interface InvokeMessage {
  type: 'invoke';
  id: string;
  function: string;
  args?: unknown[];
  items?: unknown[][];
  tab_id?: number | null;
  timeout_ms: number;
}

export interface PongMessage {
  type: 'pong';
}

export type RelayToAgent = InvokeMessage | PongMessage;

// ---- Agent -> Relay messages ----

export interface HelloMessage {
  type: 'hello';
  agent_id: string;
  name: string;
  version: string;
  functions: FunctionInfo[];
}

export interface PingMessage {
  type: 'ping';
}

export interface ResultOkSingle {
  type: 'result';
  id: string;
  ok: true;
  result: unknown;
}

export interface ResultOkBatch {
  type: 'result';
  id: string;
  ok: true;
  results: ItemResult[];
}

export interface ResultErr {
  type: 'result';
  id: string;
  ok: false;
  error: InvokeError;
}

export type ResultReply = ResultOkSingle | ResultOkBatch | ResultErr;

export type AgentToRelay = HelloMessage | PingMessage | ResultReply;

// ---- UI <-> Background runtime messages ----

export interface UiReconnectMessage {
  type: 'ui_reconnect';
}

export interface UiTestInvokeInput {
  registration: {
    name?: string;
    mode: RegistrationMode;
    path?: string;
    code?: string;
    urlPattern?: string;
  };
  tabId: number;
  args: unknown[];
  timeoutMs?: number;
}

export interface UiTestInvokeMessage {
  type: 'ui_test_invoke';
  input: UiTestInvokeInput;
}

export type UiMessage = UiReconnectMessage | UiTestInvokeMessage;
