import type { RelayConfig } from './protocol';

/**
 * Normalize a user-entered relay address and append the agent WebSocket query
 * parameters (token / agent_id / name / version).
 * Accepts "ws://host:port", "ws://host:port/ws/agent", "host:port" (ws:// is implied).
 */
export function normalizeRelayUrl(input: string): string {
  let raw = (input || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) {
    raw = raw.replace(/^http/i, 'ws');
  } else if (!/^wss?:\/\//i.test(raw)) {
    raw = `ws://${raw}`;
  }
  return raw;
}

export function buildAgentUrl(config: RelayConfig, version: string): string {
  const raw = normalizeRelayUrl(config.relayUrl);
  if (!raw) throw new Error('relay 地址为空');
  const url = new URL(raw);
  if (url.pathname === '/' || url.pathname === '') {
    url.pathname = '/ws/agent';
  }
  url.searchParams.set('token', config.token);
  url.searchParams.set('agent_id', config.agentId);
  url.searchParams.set('name', config.agentName || 'agent');
  url.searchParams.set('version', version || '0.0.0');
  return url.toString();
}
