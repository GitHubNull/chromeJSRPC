import { describe, expect, it } from 'vitest';
import { buildAgentUrl, normalizeRelayUrl } from '../src/shared/relay-url';

describe('normalizeRelayUrl', () => {
  it('returns empty string for blank input', () => {
    expect(normalizeRelayUrl('')).toBe('');
    expect(normalizeRelayUrl('   ')).toBe('');
  });

  it('implies ws:// when scheme is missing', () => {
    expect(normalizeRelayUrl('127.0.0.1:8899')).toBe('ws://127.0.0.1:8899');
    expect(normalizeRelayUrl('192.168.31.10:8899/ws/agent')).toBe('ws://192.168.31.10:8899/ws/agent');
  });

  it('converts http(s) schemes to ws(s)', () => {
    expect(normalizeRelayUrl('http://127.0.0.1:8899')).toBe('ws://127.0.0.1:8899');
    expect(normalizeRelayUrl('https://relay.example.com')).toBe('wss://relay.example.com');
  });

  it('keeps ws/wss untouched', () => {
    expect(normalizeRelayUrl('ws://127.0.0.1:8899/ws/agent')).toBe('ws://127.0.0.1:8899/ws/agent');
    expect(normalizeRelayUrl('  wss://relay.example.com/ws/agent  ')).toBe(
      'wss://relay.example.com/ws/agent',
    );
  });
});

describe('buildAgentUrl', () => {
  const config = {
    relayUrl: 'ws://127.0.0.1:8899',
    token: 'secret',
    agentName: 'test-agent',
    agentId: 'agent-1',
  };

  it('appends /ws/agent when no path is given', () => {
    const url = new URL(buildAgentUrl(config, '0.1.0'));
    expect(url.pathname).toBe('/ws/agent');
    expect(url.searchParams.get('token')).toBe('secret');
    expect(url.searchParams.get('agent_id')).toBe('agent-1');
    expect(url.searchParams.get('name')).toBe('test-agent');
    expect(url.searchParams.get('version')).toBe('0.1.0');
  });

  it('keeps an explicit path', () => {
    const url = new URL(buildAgentUrl({ ...config, relayUrl: 'ws://host:1/custom' }, '1.0.0'));
    expect(url.pathname).toBe('/custom');
  });

  it('normalizes bare host:port relay urls', () => {
    const url = new URL(buildAgentUrl({ ...config, relayUrl: '10.0.0.2:8899' }, '0.1.0'));
    expect(url.protocol).toBe('ws:');
    expect(url.host).toBe('10.0.0.2:8899');
    expect(url.pathname).toBe('/ws/agent');
  });

  it('falls back for empty agentName/version', () => {
    const url = new URL(
      buildAgentUrl({ ...config, agentName: '' }, ''),
    );
    expect(url.searchParams.get('name')).toBe('agent');
    expect(url.searchParams.get('version')).toBe('0.0.0');
  });

  it('throws when relay url is empty', () => {
    expect(() => buildAgentUrl({ ...config, relayUrl: '' }, '0.1.0')).toThrow();
  });
});
