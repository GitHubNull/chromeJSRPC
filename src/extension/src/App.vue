<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import Tabs from 'primevue/tabs';
import TabList from 'primevue/tablist';
import Tab from 'primevue/tab';
import TabPanels from 'primevue/tabpanels';
import TabPanel from 'primevue/tabpanel';
import Tag from 'primevue/tag';
import Toast from 'primevue/toast';
import ConfirmDialog from 'primevue/confirmdialog';
import RegistrationsTab from './ui/components/RegistrationsTab.vue';
import LogsTab from './ui/components/LogsTab.vue';
import SettingsTab from './ui/components/SettingsTab.vue';
import type { ConnectionStatus, RelayConfig } from './shared/protocol';
import { getConfig, getStatus } from './shared/storage';
import { shortId } from './ui/format';

const activeTab = ref('registrations');
const status = ref<ConnectionStatus>({ state: 'disconnected', updatedAt: 0 });
const config = ref<RelayConfig | null>(null);

const statusLabel = computed(() => {
  switch (status.value.state) {
    case 'connected':
      return '已连接 relay';
    case 'connecting':
      return '连接中…';
    default:
      return '未连接';
  }
});

const statusSeverity = computed<'success' | 'warn' | 'danger'>(() => {
  switch (status.value.state) {
    case 'connected':
      return 'success';
    case 'connecting':
      return 'warn';
    default:
      return 'danger';
  }
});

const statusIcon = computed(() => {
  switch (status.value.state) {
    case 'connected':
      return 'pi pi-check-circle';
    case 'connecting':
      return 'pi pi-spin pi-spinner';
    default:
      return 'pi pi-times-circle';
  }
});

async function refresh(): Promise<void> {
  status.value = await getStatus();
  config.value = await getConfig();
}

function onStorageChanged(
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
): void {
  if (areaName !== 'local') return;
  if (changes.status) {
    status.value = (changes.status.newValue as ConnectionStatus) ?? status.value;
  }
  if (changes.config && changes.config.newValue) {
    config.value = changes.config.newValue as RelayConfig;
  }
}

onMounted(() => {
  void refresh();
  chrome.storage.onChanged.addListener(onStorageChanged);
});

onUnmounted(() => {
  chrome.storage.onChanged.removeListener(onStorageChanged);
});
</script>

<template>
  <Toast position="bottom-right" />
  <ConfirmDialog />
  <div class="page">
    <header class="topbar">
      <div class="brand">
        <div class="logo"><i class="pi pi-code" /></div>
        <div>
          <h1>chromeJSRPC 控制台</h1>
          <p class="sub">远程调用目标网页 JS 函数 · 批量加密 / 编码</p>
        </div>
      </div>
      <div class="conn">
        <Tag
          :value="statusLabel"
          :severity="statusSeverity"
          :icon="statusIcon"
          rounded
          :title="status.lastError || undefined"
        />
        <div v-if="config" class="conn-meta">
          <span>{{ config.agentName || 'default-agent' }}</span>
          <span class="dot">·</span>
          <span class="mono" :title="config.agentId">{{ shortId(config.agentId) }}</span>
          <span class="dot">·</span>
          <span class="mono">{{ config.relayUrl || '未配置 relay' }}</span>
        </div>
      </div>
    </header>

    <main class="content">
      <Tabs v-model:value="activeTab">
        <TabList>
          <Tab value="registrations"><i class="pi pi-list-check" style="margin-right: 6px" />函数注册</Tab>
          <Tab value="logs"><i class="pi pi-history" style="margin-right: 6px" />调用记录</Tab>
          <Tab value="settings"><i class="pi pi-cog" style="margin-right: 6px" />连接设置</Tab>
        </TabList>
        <TabPanels>
          <TabPanel value="registrations">
            <RegistrationsTab />
          </TabPanel>
          <TabPanel value="logs">
            <LogsTab />
          </TabPanel>
          <TabPanel value="settings">
            <SettingsTab />
          </TabPanel>
        </TabPanels>
      </Tabs>
    </main>
  </div>
</template>
