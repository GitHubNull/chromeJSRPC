import type {
  InvokeError,
  InvokeLogEntry,
  InvokeMessage,
  ItemResult,
  Registration,
  RegistrationMode,
  ResultReply,
  UiTestInvokeInput,
} from '../shared/protocol';
import { appendLog, getRegistrations } from '../shared/storage';
import { matchPatternToRegExp } from '../shared/url-match';
import { invokeInPage, type RunnerItemOutcome, type RunnerPayload } from './page-runner';

export const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 600_000;
const MIN_TIMEOUT_MS = 100;

type ExecutableRegistration = Pick<
  Registration,
  'name' | 'mode' | 'path' | 'code' | 'urlPattern'
>;

export interface InvokeOutcome {
  ok: boolean;
  result?: unknown;
  results?: RunnerItemOutcome[];
  error?: InvokeError;
}

export interface RunInvokeOptions {
  functionName: string;
  args?: unknown[];
  items?: unknown[][];
  tabId?: number | null;
  timeoutMs?: number;
  source: 'relay' | 'test';
}

class DispatchError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function clampTimeout(value: number | undefined): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(n)));
}

function previewOf(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    if (text === undefined) return 'null';
    return text.length > 160 ? text.slice(0, 157) + '...' : text;
  } catch {
    return String(value);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new DispatchError('TIMEOUT', `页面执行超时（${ms} ms）`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function pickTab(urlPattern: string, tabId: number | null): Promise<chrome.tabs.Tab> {
  if (tabId !== null && tabId !== undefined) {
    try {
      return await chrome.tabs.get(tabId);
    } catch {
      throw new DispatchError('TAB_NOT_FOUND', `标签页 ${tabId} 不存在`);
    }
  }
  const matcher = matchPatternToRegExp(urlPattern);
  if (!matcher) {
    throw new DispatchError('INVALID_PATTERN', `无效的 URL 匹配模式: ${urlPattern || '(空)'}`);
  }
  const tabs = await chrome.tabs.query({});
  const candidates = tabs.filter(
    (tab) => typeof tab.url === 'string' && matcher.test(tab.url),
  );
  if (candidates.length === 0) {
    throw new DispatchError('NO_MATCHING_TAB', `没有标签页匹配 URL 模式 ${urlPattern}`);
  }
  candidates.sort((a, b) => {
    const activeA = a.active ? 1 : 0;
    const activeB = b.active ? 1 : 0;
    if (activeA !== activeB) return activeB - activeA;
    const lastA = (a as chrome.tabs.Tab & { lastAccessed?: number }).lastAccessed ?? 0;
    const lastB = (b as chrome.tabs.Tab & { lastAccessed?: number }).lastAccessed ?? 0;
    return lastB - lastA;
  });
  return candidates[0];
}

async function execute(
  reg: ExecutableRegistration,
  opts: RunInvokeOptions,
  startedAt: number,
): Promise<InvokeOutcome> {
  const isBatch = opts.items !== undefined;
  const calls: unknown[][] = isBatch ? (opts.items as unknown[][]) : [opts.args ?? []];
  const timeoutMs = clampTimeout(opts.timeoutMs);
  const baseLog = {
    ts: startedAt,
    functionName: opts.functionName,
    source: opts.source,
    mode: (reg.mode || 'unknown') as RegistrationMode | 'unknown',
    itemCount: calls.length,
  };

  const finishError = async (
    code: string,
    message: string,
    extra?: { tabId?: number; tabUrl?: string },
  ): Promise<InvokeOutcome> => {
    await appendLog({
      id: crypto.randomUUID(),
      ...baseLog,
      ok: false,
      elapsedMs: Date.now() - startedAt,
      tabId: extra?.tabId,
      tabUrl: extra?.tabUrl,
      errorCode: code,
      errorMessage: message,
    });
    return { ok: false, error: { code, message } };
  };

  let tab: chrome.tabs.Tab;
  try {
    tab = await pickTab(reg.urlPattern, opts.tabId ?? null);
  } catch (error) {
    if (error instanceof DispatchError) return finishError(error.code, error.message);
    return finishError('TAB_NOT_FOUND', messageOf(error));
  }
  const tabId = tab.id;
  if (tabId === undefined) {
    return finishError('TAB_NOT_FOUND', '目标标签页没有有效 id');
  }

  const payload: RunnerPayload =
    reg.mode === 'path'
      ? { mode: 'path', path: reg.path || '', calls }
      : { mode: 'expression', code: reg.code || '', calls };

  const work = invokeInPage(tabId, payload);
  work.catch(() => undefined);
  let pageResults: RunnerItemOutcome[];
  try {
    pageResults = await withTimeout(work, timeoutMs);
  } catch (error) {
    if (error instanceof DispatchError) {
      return finishError(error.code, error.message, { tabId, tabUrl: tab.url });
    }
    return finishError('EXECUTE_FAILED', `页面注入执行失败: ${messageOf(error)}`, {
      tabId,
      tabUrl: tab.url,
    });
  }

  if (isBatch) {
    const allOk = pageResults.every((item) => item.ok);
    const firstBad = pageResults.find((item) => !item.ok);
    await appendLog({
      id: crypto.randomUUID(),
      ...baseLog,
      ok: allOk,
      elapsedMs: Date.now() - startedAt,
      tabId,
      tabUrl: tab.url,
      errorCode: firstBad && !firstBad.ok ? firstBad.error.code : undefined,
      errorMessage: firstBad && !firstBad.ok ? firstBad.error.message : undefined,
      preview: previewOf(pageResults.map((item) => (item.ok ? item.value : { error: item.error }))),
    });
    return { ok: true, results: pageResults };
  }

  const item: RunnerItemOutcome = pageResults[0] ?? {
    ok: false,
    error: { code: 'EXECUTE_FAILED', message: '页面执行器未返回结果' },
  };
  if (item.ok) {
    await appendLog({
      id: crypto.randomUUID(),
      ...baseLog,
      ok: true,
      elapsedMs: Date.now() - startedAt,
      tabId,
      tabUrl: tab.url,
      preview: previewOf(item.value),
    });
    return { ok: true, result: item.value ?? null };
  }
  await appendLog({
    id: crypto.randomUUID(),
    ...baseLog,
    ok: false,
    elapsedMs: Date.now() - startedAt,
    tabId,
    tabUrl: tab.url,
    errorCode: item.error.code,
    errorMessage: item.error.message,
  });
  return { ok: false, error: item.error };
}

export async function runInvoke(opts: RunInvokeOptions): Promise<InvokeOutcome> {
  const startedAt = Date.now();
  const isBatch = opts.items !== undefined;
  const itemCount = isBatch ? (opts.items as unknown[][]).length : 1;
  const registrations = await getRegistrations();
  const reg = registrations.find((item) => item.name === opts.functionName);
  if (!reg) {
    const message = `未找到名为「${opts.functionName}」的注册函数`;
    await appendLog({
      id: crypto.randomUUID(),
      ts: startedAt,
      functionName: opts.functionName,
      source: opts.source,
      mode: 'unknown',
      itemCount,
      ok: false,
      elapsedMs: Date.now() - startedAt,
      errorCode: 'FUNCTION_NOT_FOUND',
      errorMessage: message,
    });
    return { ok: false, error: { code: 'FUNCTION_NOT_FOUND', message } };
  }
  return execute(reg, opts, startedAt);
}

export async function testInvoke(input: UiTestInvokeInput): Promise<InvokeOutcome> {
  const startedAt = Date.now();
  const reg: ExecutableRegistration = {
    name: input.registration.name?.trim() || '(test)',
    mode: input.registration.mode,
    path: input.registration.path,
    code: input.registration.code,
    urlPattern: input.registration.urlPattern || '<all_urls>',
  };
  return execute(
    reg,
    {
      functionName: reg.name,
      args: input.args,
      tabId: input.tabId,
      timeoutMs: input.timeoutMs ?? 15_000,
      source: 'test',
    },
    startedAt,
  );
}

export async function handleRelayInvoke(msg: InvokeMessage): Promise<ResultReply> {
  const isBatch = Array.isArray(msg.items);
  const outcome = await runInvoke({
    functionName: msg.function,
    args: msg.args,
    items: msg.items,
    tabId: msg.tab_id ?? null,
    timeoutMs: msg.timeout_ms,
    source: 'relay',
  });
  if (outcome.ok) {
    if (isBatch) {
      return {
        type: 'result',
        id: msg.id,
        ok: true,
        results: (outcome.results ?? []) as ItemResult[],
      };
    }
    return { type: 'result', id: msg.id, ok: true, result: outcome.result ?? null };
  }
  return {
    type: 'result',
    id: msg.id,
    ok: false,
    error: outcome.error ?? { code: 'INTERNAL', message: '未知错误' },
  };
}
