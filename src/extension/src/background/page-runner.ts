export interface RunnerPayload {
  mode: 'path' | 'expression';
  path?: string;
  code?: string;
  calls: unknown[][];
}

export type RunnerItemOutcome =
  | { ok: true; value: unknown }
  | { ok: false; error: { code: string; message: string } };

/**
 * Executed inside the target page's MAIN world via chrome.scripting.executeScript.
 * MUST stay fully self-contained: no references to outer modules or imports.
 *
 * Returns a JSON string: {"results":[{ok:true,value:...}|{ok:false,error:{code,message}},...]}
 */
export async function pageRunner(payload: RunnerPayload): Promise<string> {
  const results: string[] = [];

  function messageOf(e: unknown): string {
    if (e && typeof e === 'object') {
      const anyErr = e as { name?: unknown; message?: unknown };
      const name = typeof anyErr.name === 'string' ? anyErr.name : '';
      const message = typeof anyErr.message === 'string' ? anyErr.message : '';
      if (name && message) return name + ': ' + message;
      if (message) return message;
      if (name) return name;
    }
    try {
      return String(e);
    } catch (_err) {
      return 'unknown error';
    }
  }

  function errorItem(code: string, message: string): string {
    return JSON.stringify({ ok: false, error: { code: code, message: message } });
  }

  function serializeValue(value: unknown): { json?: string; error?: string } {
    try {
      if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
        return { json: 'null' };
      }
      const json = JSON.stringify(value, function (_key, val) {
        if (typeof val === 'bigint') return val.toString();
        return val;
      });
      return { json: json === undefined ? 'null' : json };
    } catch (e) {
      return { error: messageOf(e) };
    }
  }

  let resolveFn: (() => (...args: unknown[]) => unknown) | null = null;
  let setupError: { code: string; message: string } | null = null;

  if (payload.mode === 'path') {
    const path = (payload.path || '').trim();
    if (!path) {
      setupError = { code: 'INVALID_CODE', message: '函数路径为空' };
    } else {
      try {
        const cleaned = path.replace(/^(?:window|globalThis)\./, '');
        const segments = cleaned.split('.').filter(Boolean);
        let parent: unknown = globalThis;
        let current: unknown = globalThis;
        for (let i = 0; i < segments.length; i += 1) {
          parent = current;
          current =
            current == null
              ? undefined
              : (current as Record<string, unknown>)[segments[i]];
        }
        if (typeof current !== 'function') {
          setupError = { code: 'FUNCTION_NOT_FOUND', message: '页面上找不到函数路径: ' + path };
        } else {
          const bound = (current as (...args: unknown[]) => unknown).bind(parent);
          resolveFn = function () {
            return bound;
          };
        }
      } catch (e) {
        setupError = { code: 'FUNCTION_NOT_FOUND', message: '解析函数路径失败: ' + messageOf(e) };
      }
    }
  } else {
    const code = (payload.code || '').trim();
    if (!code) {
      setupError = { code: 'INVALID_CODE', message: '函数表达式为空' };
    } else {
      try {
        const fn = new Function('return (' + code + ');')();
        if (typeof fn !== 'function') {
          setupError = { code: 'INVALID_CODE', message: '表达式不是一个函数' };
        } else {
          const target = fn as (...args: unknown[]) => unknown;
          resolveFn = function () {
            return target;
          };
        }
      } catch (e) {
        setupError = {
          code: 'INVALID_CODE',
          message: '函数表达式无法编译（页面可能限制了 unsafe-eval）: ' + messageOf(e),
        };
      }
    }
  }

  const calls = Array.isArray(payload.calls) ? payload.calls : [];
  if (setupError || !resolveFn) {
    const err = setupError || { code: 'INVALID_CODE', message: '无法解析目标函数' };
    for (let i = 0; i < calls.length; i += 1) {
      results.push(errorItem(err.code, err.message));
    }
    return '{"results":[' + results.join(',') + ']}';
  }

  let fn: (...args: unknown[]) => unknown;
  try {
    fn = resolveFn();
  } catch (e) {
    for (let i = 0; i < calls.length; i += 1) {
      results.push(errorItem('INVALID_CODE', messageOf(e)));
    }
    return '{"results":[' + results.join(',') + ']}';
  }

  for (let i = 0; i < calls.length; i += 1) {
    const callArgs = Array.isArray(calls[i]) ? calls[i] : [];
    try {
      const value = await fn.apply(undefined, callArgs);
      const serialized = serializeValue(value);
      if (serialized.error !== undefined) {
        results.push(errorItem('PAGE_SERIALIZATION', '返回值无法 JSON 序列化: ' + serialized.error));
      } else {
        results.push('{"ok":true,"value":' + serialized.json + '}');
      }
    } catch (e) {
      results.push(errorItem('PAGE_ERROR', messageOf(e)));
    }
  }
  return '{"results":[' + results.join(',') + ']}';
}

export async function invokeInPage(
  tabId: number,
  payload: RunnerPayload,
): Promise<RunnerItemOutcome[]> {
  const injection = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: pageRunner,
    args: [payload],
  });
  const text = injection[0]?.result;
  if (typeof text !== 'string') {
    throw new Error('页面执行器未返回有效结果');
  }
  const parsed = JSON.parse(text) as { results?: RunnerItemOutcome[] };
  return Array.isArray(parsed.results) ? parsed.results : [];
}
