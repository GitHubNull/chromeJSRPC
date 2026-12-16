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
import RegistrationDialog from './RegistrationDialog.vue';
import type { Registration } from '../../shared/protocol';
import { getRegistrations, setRegistrations } from '../../shared/storage';
import { formatDateTime, truncate } from '../format';

const toast = useToast();
const confirm = useConfirm();

const registrations = ref<Registration[]>([]);
const search = ref('');
const dialogVisible = ref(false);
const editing = ref<Registration | null>(null);

async function reload(): Promise<void> {
  registrations.value = await getRegistrations();
}

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return registrations.value;
  return registrations.value.filter((reg) =>
    [reg.name, reg.description || '', reg.urlPattern, reg.path || '', reg.code || ''].some(
      (field) => field.toLowerCase().includes(q),
    ),
  );
});

function openCreate(): void {
  editing.value = null;
  dialogVisible.value = true;
}

function openEdit(reg: Registration): void {
  editing.value = reg;
  dialogVisible.value = true;
}

function removeRegistration(reg: Registration): void {
  confirm.require({
    header: '删除确认',
    message: `确定删除注册函数「${reg.name}」吗？删除后远端将无法再调用它。`,
    icon: 'pi pi-exclamation-triangle',
    rejectProps: { label: '取消', severity: 'secondary', outlined: true },
    acceptProps: { label: '删除', severity: 'danger' },
    accept: async () => {
      const list = await getRegistrations();
      await setRegistrations(list.filter((item) => item.id !== reg.id));
      await reload();
      toast.add({ severity: 'success', summary: '已删除', detail: reg.name, life: 2200 });
    },
  });
}

function modeLabel(mode: string): string {
  if (mode === 'path') return '函数路径';
  if (mode === 'expression') return '表达式';
  return mode;
}

function onStorageChanged(
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
): void {
  if (areaName === 'local' && changes.registrations) void reload();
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
        <InputText v-model="search" placeholder="搜索函数名 / 描述 / URL 模式" />
      </IconField>
      <Button label="新增注册" icon="pi pi-plus" @click="openCreate" />
      <div class="grow" />
      <Button
        icon="pi pi-refresh"
        severity="secondary"
        text
        rounded
        aria-label="刷新"
        @click="reload"
      />
    </div>

    <DataTable :value="filtered" dataKey="id" size="small" stripedRows>
      <Column header="函数名称" style="min-width: 140px">
        <template #body="{ data }">
          <span class="fn-name">{{ data.name }}</span>
        </template>
      </Column>
      <Column header="调用方式" style="width: 110px">
        <template #body="{ data }">
          <Tag
            :value="modeLabel(data.mode)"
            :severity="data.mode === 'path' ? 'info' : 'warn'"
          />
        </template>
      </Column>
      <Column header="URL 匹配模式" style="min-width: 190px">
        <template #body="{ data }">
          <span class="mono cell-ellipsis" :title="data.urlPattern">{{ data.urlPattern }}</span>
        </template>
      </Column>
      <Column header="目标 / 描述" style="min-width: 220px">
        <template #body="{ data }">
          <div
            class="cell-ellipsis"
            :title="(data.mode === 'path' ? data.path : data.code) + (data.description ? '\\n' + data.description : '')"
          >
            <span class="mono">{{ data.mode === 'path' ? data.path : truncate(data.code || '') }}</span>
            <span v-if="data.description" class="desc-inline"> · {{ data.description }}</span>
          </div>
        </template>
      </Column>
      <Column header="更新时间" style="width: 150px">
        <template #body="{ data }">{{ formatDateTime(data.updatedAt) }}</template>
      </Column>
      <Column header="操作" style="width: 160px">
        <template #body="{ data }">
          <Button label="编辑" text size="small" icon="pi pi-pencil" @click="openEdit(data)" />
          <Button
            label="删除"
            text
            size="small"
            severity="danger"
            icon="pi pi-trash"
            @click="removeRegistration(data)"
          />
        </template>
      </Column>
      <template #empty>
        <div class="empty-state">
          <i class="pi pi-inbox" />
          <p>{{ search ? '没有匹配的注册函数' : '还没有注册任何函数' }}</p>
          <span v-if="!search">
            点击「新增注册」，把目标页面里的加密 / 编码函数挂出来供远程调用
          </span>
        </div>
      </template>
    </DataTable>

    <RegistrationDialog
      v-model:visible="dialogVisible"
      :registration="editing"
      @saved="dialogVisible = false"
    />
  </div>
</template>
