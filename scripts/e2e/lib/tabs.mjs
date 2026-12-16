import { sleep, waitFor } from './harness.mjs';

async function queryTabs(appPage) {
  return appPage.evaluate(() => chrome.tabs.query({}));
}

async function activateTab(appPage, tabId) {
  await appPage.evaluate((id) => chrome.tabs.update(id, { active: true }), tabId);
}

function findTabId(tabs, fragment) {
  const tab = tabs.find((item) => typeof item.url === 'string' && item.url.includes(fragment));
  if (!tab || typeof tab.id !== 'number') throw new Error(`找不到标签页: ${fragment}`);
  return tab.id;
}

export async function prepareTabSelection(appPage, log) {
  let tabs = await queryTabs(appPage);
  const ids = {
    red: findTabId(tabs, '/tabs-active?slot=red'),
    blue: findTabId(tabs, '/tabs-active?slot=blue'),
    green: findTabId(tabs, '/tabs-order?slot=green'),
    yellow: findTabId(tabs, '/tabs-order?slot=yellow'),
  };

  await activateTab(appPage, ids.yellow);
  await sleep(150);
  await activateTab(appPage, ids.red);

  await waitFor(
    async () => {
      tabs = await queryTabs(appPage);
      const byId = new Map(tabs.map((tab) => [tab.id, tab]));
      const red = byId.get(ids.red);
      const blue = byId.get(ids.blue);
      const green = byId.get(ids.green);
      const yellow = byId.get(ids.yellow);
      if (!red || !blue || !green || !yellow) return false;
      if (!red.active || blue.active || green.active || yellow.active) return false;
      const greenAccess = green.lastAccessed ?? 0;
      const yellowAccess = yellow.lastAccessed ?? 0;
      return yellowAccess > greenAccess;
    },
    5000,
    120,
    '标签页 active / lastAccessed 状态',
  );

  log(`tabs prepared: red(active)=${ids.red}, blue=${ids.blue}, green=${ids.green}, yellow=${ids.yellow}`);
  return ids;
}
