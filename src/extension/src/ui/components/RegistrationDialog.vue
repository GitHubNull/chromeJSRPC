<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import Fieldset from 'primevue/fieldset';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import SelectButton from 'primevue/selectbutton';
import Textarea from 'primevue/textarea';
import { useToast } from 'primevue/usetoast';
import type { Registration } from '../../shared/protocol';
import { getRegistrations, setRegistrations } from '../../shared/storage';
import { cleanRegistration, validateRegistration } from '../../shared/validation';
import { truncate } from '../format';

const props = defineProps<{
  visible: boolean;
  registration: Registration | null;
}>();

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void;
  (e: 'saved'): void;
}>();

const toast = useToast();

const visibleProxy = computed({
  get: () => props.visible,
  set: (value: boolean) => emit('update:visible', value),
});

const form = reactive({
  name: '',
  urlPattern: '',
  mode: 'path' as 'path' | 'expression',
  path: '',
  code: '',
  description: '',
});

const errors = ref<string[]>([]);
const modeOptions = [
  { label: '全局函数路径', value: 'path' },
  { label: 'JS 函数表达式', value: 'expression' },
];

interface TabOption {
  id: number;
  url: string;
  label: string;
}

const tabs = ref<TabOption[]>([]);
const selectedTabId = ref<number | null>(null);
const argsText = ref('[]');
const testing = ref(false);
const testResult = ref<{ ok: boolean; text: string } | null>(null);

function resetForm(): void {
  const reg = props.registration;
  form.name = reg?.name ?? '';
  form.urlPattern = reg?.urlPattern ?? '';
  form.mode = reg?.mode ?? 'path';
  form.path = reg?.path ?? '';
  form.code = reg?.code ?? '';
  form.description = reg?.description ?? '';
  errors.value = [];
  argsText.value = '[]';
  testResult.value = null;
}

async function loadTabs(): Promise<void> {
  try {
    const all = await chrome.tabs.query({});
    const list: TabOption[] = [];
    for (const tab of all) {
      if (typeof tab.id !== 'number') continue;
      if (typeof tab.url !== 'string') continue;
      if (!/^(https?|file):/i.test(tab.url)) continue;
      list.push({
        id: tab.id,
        url: tab.url,
        label: `${tab.title || '(无标题)'} — ${truncate(tab.url, 70)}`,
      });
    }
    tabs.value = list;
    if (
      selectedTabId.value === null ||
      !list.some((item) => item.id === selectedTabId.value)
    ) {
      selectedTabId.value = list.length > 0 ? list[0].id : null;
    }
  } catch {
    tabs.value = [];
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      resetForm();
      void loadTabs();
    }
  },
);

function parseArgs(): unknown[] | null {
  const text = argsText.value.trim() || '[]';
  try {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error('参数必须是 JSON 数组');
    return parsed;
  } catch (error) {
    testResult.value = {
      ok: false,
      text: `参数 JSON 解析失败: ${error instanceof Error ? error.message : String(error)}`,
    };
    return null;
  }
}

interface TestResponse {
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string };
}

async function runTest(): Promise<void> {
  if (selectedTabId.value === null) {
    testResult.value = { ok: false, text: '请选择一个目标标签页（需已打开目标网页）' };
    return;
  }
  const args = parseArgs();
  if (args === null) return;
  testing.value = true;
  testResult.value = null;
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'ui_test_invoke',
      input: {
        registration: {
          name: form.name,
          mode: form.mode,
          path: form.path,
          code: form.code,
          urlPattern: form.urlPattern || '<all_urls>',
        },
        tabId: selectedTabId.value,
        args,
        timeoutMs: 15000,
      },
    })) as TestResponse | undefined;
    if (!response) {
      testResult.value = { ok: false, text: '后台服务没有响应，请重新打开本页面后再试' };
    } else if (response.ok) {
      testResult.value = { ok: true, text: JSON.stringify(response.result ?? null, null, 2) };
    } else {
      const err = response.error ?? { code: 'UNKNOWN', message: '未知错误' };
      testResult.value = { ok: false, text: `${err.code}: ${err.message}` };
    }
  } catch (error) {
    testResult.value = {
      ok: false,
      text: `试跑失败: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    testing.value = false;
  }
}

async function save(): Promise<void> {
  const draft = {
    name: form.name,
    mode: form.mode,
    path: form.path,
    code: form.code,
    urlPattern: form.urlPattern,
    description: form.description,
  };
  const found = validateRegistration(draft);
  const list = await getRegistrations();
  const name = form.name.trim();
  if (list.some((item) => item.name === name && item.id !== props.registration?.id)) {
    found.push(`函数名称「${name}」已存在`);
  }
  if (found.length > 0) {
    errors.value = found;
    return;
  }
  errors.value = [];
  let next: Registration[];
  if (props.registration) {
    const updated = cleanRegistration(draft, { id: props.registration.id });
    next = list.map((item) => (item.id === updated.id ? updated : item));
    await setRegistrations(next);
    toast.add({ severity: 'success', summary: '已保存', detail: updated.name, life: 2000 });
  } else {
    const created = cleanRegistration(draft, { id: crypto.randomUUID() });
    next = [...list, created];
    await setRegistrations(next);
    toast.add({ severity: 'success', summary: '已创建', detail: created.name, life: 2000 });
  }
  emit('saved');
  visibleProxy.value = false;
}
</script>

<template>
  <Dialog
    v-model:visible="visibleProxy"
    modal
    :draggable="false"
    :style="{ width: '760px', maxWidth: '95vw' }"
    :header="registration ? '编辑注册函数' : '新增注册函数'"
  >
    <div class="dialog-form">
      <div class="field-row">
        <div class="field grow">
          <label for="reg-name">函数名称</label>
          <InputText
            id="reg-name"
            v-model="form.name"
            placeholder="例如 aesEncrypt"
            autocomplete="off"
          />
          <span class="hint">SDK 调用时使用的名字（注册表中唯一）</span>
        </div>
        <div class="field grow">
          <label for="reg-pattern">目标页面 URL 匹配模式</label>
          <InputText
            id="reg-pattern"
            v-model="form.urlPattern"
            placeholder="https://example.com/*"
            autocomplete="off"
          />
          <span class="hint">Chrome match pattern：https://host/*、*://*.domain/* 或 &lt;all_urls&gt;</span>
        </div>
      </div>

      <div class="field">
        <label>调用方式</label>
        <SelectButton
          v-model="form.mode"
          :options="modeOptions"
          optionLabel="label"
          optionValue="value"
          :allowEmpty="false"
        />
        <span v-if="form.mode === 'path'" class="hint">
          按点分路径从页面全局对象取值并调用，无需 eval，兼容严格 CSP 的页面。
        </span>
        <span v-else class="hint">
          任意 JS 函数表达式，收到的参数即 SDK 传入的 args；可写多步组合逻辑。依赖页面允许 unsafe-eval。
        </span>
      </div>

      <div v-if="form.mode === 'path'" class="field">
        <label for="reg-path">页面函数路径</label>
        <InputText
          id="reg-path"
          v-model="form.path"
          placeholder="AppCrypto.encrypt"
          class="mono"
          autocomplete="off"
        />
        <span class="hint">例如 AppCrypto.encrypt 或 window.AppCrypto.encrypt（方法调用会保留 this 绑定）</span>
      </div>
      <div v-else class="field">
        <label for="reg-code">JS 函数表达式</label>
        <Textarea
          id="reg-code"
          v-model="form.code"
          rows="6"
          class="mono"
          placeholder="async (data, key) => { return window.AppCrypto.encrypt(data, key); }"
        />
        <span class="hint">必须是一个函数表达式（普通函数或 async 函数），参数个数与 SDK 的 args 对应</span>
      </div>

      <div class="field">
        <label for="reg-desc">描述（可选）</label>
        <InputText
          id="reg-desc"
          v-model="form.description"
          placeholder="例如：AES 加密，参数 (明文, 密钥)"
          autocomplete="off"
        />
      </div>

      <div v-if="errors.length" class="error-list">
        <div v-for="(err, idx) in errors" :key="idx">{{ err }}</div>
      </div>

      <Fieldset legend="试跑（不经过 relay，直接用当前表单配置在页面上执行）">
        <div class="test-grid">
          <div class="field">
            <label>目标标签页</label>
            <div class="tab-row">
              <Select
                v-model="selectedTabId"
                :options="tabs"
                optionLabel="label"
                optionValue="id"
                placeholder="请先打开目标网页"
                filter
                class="grow"
              />
              <Button
                icon="pi pi-refresh"
                severity="secondary"
                outlined
                aria-label="刷新标签页列表"
                @click="loadTabs"
              />
            </div>
          </div>
          <div class="field">
            <label for="test-args">参数（JSON 数组，对应函数位置参数）</label>
            <InputText
              id="test-args"
              v-model="argsText"
              placeholder='["hello", "key"]'
              class="mono"
              autocomplete="off"
            />
          </div>
          <div class="test-actions">
            <Button
              label="试跑"
              icon="pi pi-play"
              severity="secondary"
              :loading="testing"
              @click="runTest"
            />
          </div>
          <pre v-if="testResult" class="test-result" :class="{ failed: !testResult.ok }">{{ testResult.text }}</pre>
        </div>
      </Fieldset>
    </div>

    <template #footer>
      <Button label="取消" severity="secondary" text @click="visibleProxy = false" />
      <Button label="保存" icon="pi pi-check" @click="save" />
    </template>
  </Dialog>
</template>
