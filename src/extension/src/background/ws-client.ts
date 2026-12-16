import type {
  AgentToRelay,
  FunctionInfo,
  InvokeMessage,
  RelayConfig,
} from '../shared/protocol';
import { buildAgentUrl } from '../shared/relay-url';
import { getConfig, getRegistrations, setStatus } from '../shared/storage';
import { handleRelayInvoke } from './dispatcher';

export const PING_INTERVAL_MS = 20_000;
const MAX_BACKOFF_MS = 30_000;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Owns the WebSocket connection to the relay. The agent sits behind NAT and
 * cannot be dialed directly, so it always dials out to relayUrl.
 */
export class RelayConnection {
  private ws: WebSocket | null = null;
  private config: RelayConfig | null = null;
  private generation = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private attempt = 0;
  private started = false;
  private connecting = false;

  bootstrap(): void {
    if (this.started) {
      this.ensureConnected();
      return;
    }
    this.started = true;
    void this.reloadConfig();
  }

  async reloadConfig(): Promise<void> {
    this.config = await getConfig();
    this.reconnectNow();
  }

  reconnectNow(): void {
    this.clearTimers();
    this.attempt = 0;
    this.closeSocket();
    void this.connect();
  }

  /** Called by the periodic alarm to revive the connection after SW suspension. */
  ensureConnected(): void {
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.sendPing();
        return;
      }
      if (this.ws.readyState === WebSocket.CONNECTING) return;
    }
    if (this.reconnectTimer || this.connecting) return;
    void this.connect();
  }

  /** Push an updated function list after registrations change. */
  async refreshHello(): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.config) return;
    await this.sendHello();
  }

  private async loadFunctions(): Promise<FunctionInfo[]> {
    const registrations = await getRegistrations();
    return registrations.map((reg) => ({
      name: reg.name,
      description: reg.description || '',
      url_pattern: reg.urlPattern || '',
    }));
  }

  private closeSocket(): void {
    this.generation += 1;
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPing();
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.sendPing();
    }, PING_INTERVAL_MS);
  }

  private sendPing(): void {
    this.send({ type: 'ping' });
  }

  private async connect(): Promise<void> {
    if (this.connecting) return;
    this.connecting = true;
    try {
      this.reconnectTimer = null;
      const config = await getConfig();
      this.config = config;
      if (!config.relayUrl || !config.token || !config.agentId) {
        await setStatus({
          state: 'disconnected',
          lastError: '请先在「连接设置」中填写 relay 地址和 Token',
          updatedAt: Date.now(),
        });
        return;
      }
      let url: string;
      try {
        url = buildAgentUrl(config, chrome.runtime.getManifest().version);
      } catch (error) {
        await setStatus({
          state: 'disconnected',
          lastError: `relay 地址无效: ${errorMessage(error)}`,
          updatedAt: Date.now(),
        });
        return;
      }
      const gen = ++this.generation;
      await setStatus({ state: 'connecting', updatedAt: Date.now() });
      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch (error) {
        await this.scheduleReconnect(gen, `无法创建 WebSocket: ${errorMessage(error)}`);
        return;
      }
      this.ws = socket;
      socket.onopen = () => {
        if (gen !== this.generation) return;
        this.attempt = 0;
        void setStatus({ state: 'connected', connectedAt: Date.now(), updatedAt: Date.now() });
        void this.sendHello();
        this.startPing();
      };
      socket.onmessage = (event) => {
        if (gen !== this.generation) return;
        if (typeof event.data === 'string') void this.onMessage(event.data);
      };
      socket.onerror = () => {
        // onclose always follows; status/reconnect handled there.
      };
      socket.onclose = () => {
        if (gen !== this.generation) return;
        this.stopPing();
        if (this.ws === socket) this.ws = null;
        void this.scheduleReconnect(gen, '与 relay 的连接已断开');
      };
    } finally {
      this.connecting = false;
    }
  }

  private async scheduleReconnect(gen: number, message: string): Promise<void> {
    if (gen !== this.generation) return;
    await setStatus({ state: 'disconnected', lastError: message, updatedAt: Date.now() });
    if (this.reconnectTimer) return;
    const delay =
      Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(this.attempt, 5)) +
      Math.floor(Math.random() * 250);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private async sendHello(): Promise<void> {
    const config = this.config;
    if (!config) return;
    const functions = await this.loadFunctions();
    this.send({
      type: 'hello',
      agent_id: config.agentId,
      name: config.agentName || 'agent',
      version: chrome.runtime.getManifest().version,
      functions,
    });
  }

  private async onMessage(text: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    const msg = parsed as { type?: string };
    if (msg.type === 'invoke') {
      const reply = await handleRelayInvoke(parsed as InvokeMessage);
      this.send(reply);
    }
    // 'pong' and unknown message types are ignored.
  }

  private send(message: AgentToRelay): boolean {
    const socket = this.ws;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }
}
