<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Password from 'primevue/password';
import Tag from 'primevue/tag';
import { useToast } from 'primevue/usetoast';
import type { ConnectionStatus, RelayConfig } from '../../shared/protocol';
import { normalizeRelayUrl } from '../../shared/relay-url';
import { getConfig, getStatus, setConfig } from '../../shared/storage';
import { formatDateTime } from '../format';

const toast = useToast();

const config = ref<RelayConfig | null>(null);
const status = ref<ConnectionStatus>({ state: 'disconnected', updatedAt: 0 });
const agentId = ref('');
const saving = ref(false);

const form = reactive({
  relayUrl: '',
  token: '',
  agentName: '',
});

const statusLabel = computed(() => {
  switch (status.value.state) {
    case 'connected':
      return '已连接';
    case 'connecting':
      return '连接中';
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

async function load(): Promise<void> {
  const cfg = await getConfig();
  config.value = cfg;
  form.relayUrl = cfg.relayUrl;
  form.token = cfg.token;
  form.agentName = cfg.agentName;
  agentId.value = cfg.agentId;
  status.value = await getStatus();
}

async function save(): Promise<void> {
  const relayUrl = normalizeRelayUrl(form.relayUrl);
  if (!relayUrl) {
    toast.add({ severity: 'error', summary: '保存失败', detail: '请填写 relay 地址', life: 3000 });
    return;
  }
  const token = form.token.trim();
  if (!token) {
    toast.add({
      severity: 'error',
      summary: '保存失败',
      detail: '请填写 Token（需与 relay 启动时配置的 --token 一致）',
      life: 3500,
    });
    return;
  }
  saving.value = true;
  try {
    const next: RelayConfig = {
      relayUrl,
      token,
      agentName: form.agentName.trim() || 'default-agent',
      agentId: agentId.value || crypto.randomUUID(),
    };
    await setConfig(next);
    config.value = next;
    form.relayUrl = next.relayUrl;
    await chrome.runtime.sendMessage({ type: 'ui_reconnect' });
    toast.add({ severity: 'success', summary: '已保存', detail: '正在重新连接 relay', life: 2500 });
  } catch (error) {
    toast.add({
      severity: 'error',
      summary: '保存失败',
      detail: error instanceof Error ? error.message : String(error),
      life: 3000,
    });
  } finally {
    saving.value = false;
  }
}

async function copyAgentId(): Promise<void> {
  try {
    await navigator.clipboard.writeText(agentId.value);
    toast.add({ severity: 'success', summary: '已复制 Agent ID', life: 1800 });
  } catch {
    toast.add({ severity: 'warn', summary: '复制失败，请手动选择复制', life: 2500 });
  }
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
    const cfg = changes.config.newValue as RelayConfig;
    config.value = cfg;
    if (cfg.agentId && !agentId.value) agentId.value = cfg.agentId;
  }
}

onMounted(() => {
  void load();
  chrome.storage.onChanged.addListener(onStorageChanged);
});

onUnmounted(() => {
  chrome.storage.onChanged.removeListener(onStorageChanged);
});
</script>

<template>
  <div>
    <div class="status-grid">
      <div class="status-row">
        <span class="label">连接状态</span>
        <Tag :value="statusLabel" :severity="statusSeverity" />
      </div>
      <div v-if="status.lastError" class="status-row">
        <span class="label">最近错误</span>
        <span style="color: #b91c1c">{{ status.lastError }}</span>
      </div>
      <div class="status-row">
        <span class="label">连接时间</span>
        <span>{{ status.connectedAt ? formatDateTime(status.connectedAt) : '-' }}</span>
      </div>
      <div class="status-row">
        <span class="label">当前配置</span>
        <span class="mono">{{ config?.relayUrl || '未配置' }}</span>
      </div>
    </div>

    <div class="settings-form">
      <div class="field">
        <label for="set-relay">Relay 地址（WebSocket）</label>
        <InputText
          id="set-relay"
          v-model="form.relayUrl"
          placeholder="ws://127.0.0.1:8899/ws/agent"
          class="mono"
          autocomplete="off"
        />
        <span class="hint">
          支持 ws:// 或 wss://；只填主机端口（如 192.168.31.10:8899）会自动补全 ws:// 与 /ws/agent
        </span>
      </div>

      <div class="field">
        <label for="set-token">Token</label>
        <Password
          v-model="form.token"
          input-id="set-token"
          :feedback="false"
          toggleMask
          placeholder="relay 启动时 --token 配置的共享密钥"
          inputClass="mono"
          :inputStyle="{ width: '100%' }"
          style="width: 100%"
        />
        <span class="hint">必须与 relay 的 --token（或 JSRPC_TOKEN）一致，否则握手会被拒绝</span>
      </div>

      <div class="field">
        <label for="set-name">Agent 名称</label>
        <InputText
          id="set-name"
          v-model="form.agentName"
          placeholder="default-agent"
          autocomplete="off"
        />
        <span class="hint">多台测试机同时连接同一 relay 时，可在 SDK 里用 agent 参数按名称/id 路由</span>
      </div>

      <div class="field">
        <label for="set-agent-id">Agent ID（自动生成，唯一标识本连接）</label>
        <div class="copy-row">
          <InputText
            id="set-agent-id"
            :modelValue="agentId"
            readonly
            class="mono grow"
            style="flex: 1"
          />
          <Button
            icon="pi pi-copy"
            severity="secondary"
            outlined
            aria-label="复制 Agent ID"
            @click="copyAgentId"
          />
        </div>
      </div>

      <div>
        <Button label="保存并重连" icon="pi pi-check" :loading="saving" @click="save" />
      </div>
    </div>

    <div class="hint-block">
      在测试机（或中继主机）上启动 relay：<code>jsrpc-relay --listen 0.0.0.0:8899 --token &lt;你的Token&gt;</code>。
      若要让局域网内其它机器经 relay 调用，请把上面的 Relay 地址改成测试机的局域网 IP；公网部署请在 relay 前加
      TLS 反向代理并使用 <code>wss://</code>。
    </div>
  </div>
</template>
