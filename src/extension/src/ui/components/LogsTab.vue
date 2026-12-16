<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import Tag from 'primevue/tag';
import { useConfirm } from 'primevue/useconfirm';
import { useToast } from 'primevue/usetoast';
import type { InvokeLogEntry } from '../../shared/protocol';
import { clearLogs, getLogs } from '../../shared/storage';
import { formatDateTime, formatTime, truncate } from '../format';

const toast = useToast();
const confirm = useConfirm();

const logs = ref<InvokeLogEntry[]>([]);
const search = ref('');

async function reload(): Promise<void> {
  logs.value = await getLogs();
}

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return logs.value;
  return logs.value.filter((entry) =>
    [
      entry.functionName,
      entry.errorCode || '',
      entry.errorMessage || '',
      entry.preview || '',
      entry.tabUrl || '',
    ].some((field) => field.toLowerCase().includes(q)),
  );
});

function clearAll(): void {
  confirm.require({
    header: '清空调用记录',
    message: '确定清空所有调用记录吗？',
    icon: 'pi pi-exclamation-triangle',
    rejectProps: { label: '取消', severity: 'secondary', outlined: true },
    acceptProps: { label: '清空', severity: 'danger' },
    accept: async () => {
      await clearLogs();
      await reload();
      toast.add({ severity: 'success', summary: '已清空', life: 2000 });
    },
  });
}

function modeLabel(mode: string): string {
  if (mode === 'path') return '函数路径';
  if (mode === 'expression') return '表达式';
  return mode;
}

function detailText(entry: InvokeLogEntry): string {
  if (entry.ok) return entry.preview || '(无结果预览)';
  return `${entry.errorCode || 'ERROR'}: ${entry.errorMessage || ''}`;
}

function onStorageChanged(
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
): void {
  if (areaName === 'local' && changes.invokeLog) void reload();
}

onMounted(() => {
  void reload();
  chrome.storage.onChanged.addListener(onStorageChanged);
});

onUnmounted(() => {
  chrome.storage.onChanged.removeListener(onStorageChanged);
});
</script>

<template>
  <div>
    <div class="toolbar">
      <IconField class="search-box">
        <InputIcon class="pi pi-search" />
        <InputText v-model="search" placeholder="搜索函数名 / 错误信息 / 结果预览" />
      </IconField>
      <Button icon="pi pi-refresh" label="刷新" severity="secondary" outlined size="small" @click="reload" />
      <Button icon="pi pi-trash" label="清空" severity="danger" text size="small" @click="clearAll" />
      <div class="grow" />
      <span style="color: #64748b; font-size: 12px">最多保留最近 200 条 · 当前 {{ filtered.length }} 条</span>
    </div>

    <DataTable
      :value="filtered"
      dataKey="id"
      size="small"
      stripedRows
      paginator
      :rows="10"
      :rowsPerPageOptions="[10, 25, 50]"
    >
      <Column header="时间" style="width: 96px">
        <template #body="{ data }">
          <span class="nowrap" :title="formatDateTime(data.ts)">{{ formatTime(data.ts) }}</span>
        </template>
      </Column>
      <Column header="来源" style="width: 84px">
        <template #body="{ data }">
          <Tag
            :value="data.source === 'relay' ? 'relay' : '试跑'"
            :severity="data.source === 'relay' ? 'info' : 'secondary'"
          />
        </template>
      </Column>
      <Column header="函数" style="min-width: 120px">
        <template #body="{ data }">
          <span class="fn-name nowrap">{{ data.functionName }}</span>
        </template>
      </Column>
      <Column header="方式" style="width: 96px">
        <template #body="{ data }">
          <span class="nowrap">{{ modeLabel(data.mode) }}</span>
        </template>
      </Column>
      <Column header="条数" style="width: 72px">
        <template #body="{ data }">
          <span class="nowrap">{{ data.itemCount }}</span>
        </template>
      </Column>
      <Column header="耗时" style="width: 92px">
        <template #body="{ data }">
          <span class="nowrap">{{ data.elapsedMs }} ms</span>
        </template>
      </Column>
      <Column header="状态" style="width: 88px">
        <template #body="{ data }">
          <Tag :value="data.ok ? '成功' : '失败'" :severity="data.ok ? 'success' : 'danger'" />
        </template>
      </Column>
      <Column header="详情" style="min-width: 240px">
        <template #body="{ data }">
          <span class="mono cell-ellipsis" :title="detailText(data)">{{ truncate(detailText(data), 100) }}</span>
        </template>
      </Column>
      <template #empty>
        <div class="empty-state">
          <i class="pi pi-history" />
          <p>暂无调用记录</p>
          <span>通过 SDK 远程调用或在注册弹窗里试跑后，记录会出现在这里</span>
        </div>
      </template>
    </DataTable>
  </div>
</template>
