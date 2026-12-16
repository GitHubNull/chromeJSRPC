import type { RelayConfig, UiMessage } from '../shared/protocol';
import { testInvoke } from './dispatcher';
import { RelayConnection } from './ws-client';

const KEEPALIVE_ALARM = 'jsrpc-keepalive';

const connection = new RelayConnection();

async function openApp(): Promise<void> {
  const url = chrome.runtime.getURL('app.html');
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((tab) => tab.url === url);
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId !== undefined) {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url });
}

function ensureAlarm(): void {
  void chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  connection.bootstrap();
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  connection.bootstrap();
});

chrome.action.onClicked.addListener(() => {
  void openApp();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    connection.ensureConnected();
  }
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;
  const msg = message as Partial<UiMessage> & { input?: unknown };
  if (msg.type === 'ui_reconnect') {
    connection
      .reloadConfig()
      .then(() => sendResponse({ ok: true }))
      .catch((error: unknown) =>
        sendResponse({ ok: false, error: String((error as Error)?.message ?? error) }),
      );
    return true;
  }
  if (msg.type === 'ui_test_invoke' && msg.input) {
    testInvoke(msg.input as Parameters<typeof testInvoke>[0])
      .then((outcome) => sendResponse(outcome))
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: { code: 'INTERNAL', message: String((error as Error)?.message ?? error) },
        }),
      );
    return true;
  }
  return false;
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes.registrations) {
    void connection.refreshHello();
  }
  if (changes.config) {
    const oldConfig = (changes.config.oldValue ?? {}) as Partial<RelayConfig>;
    const newConfig = (changes.config.newValue ?? {}) as Partial<RelayConfig>;
    if (
      oldConfig.relayUrl !== newConfig.relayUrl ||
      oldConfig.token !== newConfig.token ||
      oldConfig.agentName !== newConfig.agentName
    ) {
      void connection.reloadConfig();
    }
  }
});

connection.bootstrap();
