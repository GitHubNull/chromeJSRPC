import type { Registration } from './protocol';
import { validatePattern } from './url-match';

export interface RegistrationDraft {
  name: string;
  mode: 'path' | 'expression';
  path?: string;
  code?: string;
  urlPattern: string;
  description?: string;
}

const NAME_RE = /^[A-Za-z_$][\w$-]{0,63}$/;
const PATH_RE = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/;

/** Validate a registration draft; returns a list of human readable errors. */
export function validateRegistration(draft: RegistrationDraft): string[] {
  const errors: string[] = [];
  const name = (draft.name || '').trim();
  if (!name) {
    errors.push('请填写函数名称');
  } else if (!NAME_RE.test(name)) {
    errors.push('函数名称只能包含字母、数字、下划线、$、-，且以字母/下划线/$ 开头（最长 64 字符）');
  }

  const patternError = validatePattern(draft.urlPattern);
  if (patternError) errors.push(patternError);

  if (draft.mode === 'path') {
    const path = (draft.path || '').trim();
    if (!path) {
      errors.push('请填写页面函数路径，例如 AppCrypto.encrypt');
    } else if (!PATH_RE.test(path.replace(/^(window|globalThis)\./, ''))) {
      errors.push('函数路径格式不正确，应为点分路径，例如 AppCrypto.encrypt');
    }
  } else if (draft.mode === 'expression') {
    const code = (draft.code || '').trim();
    if (!code) {
      errors.push('请填写 JS 函数表达式，例如 (data, key) => window.AppCrypto.encrypt(data, key)');
    }
  } else {
    errors.push('未知的调用方式');
  }
  return errors;
}

/** Strip whitespace and keep only persisted fields. */
export function cleanRegistration(draft: RegistrationDraft, base: Pick<Registration, 'id'>): Registration {
  return {
    id: base.id,
    name: draft.name.trim(),
    mode: draft.mode,
    path: draft.mode === 'path' ? (draft.path || '').trim() : undefined,
    code: draft.mode === 'expression' ? (draft.code || '').trim() : undefined,
    urlPattern: draft.urlPattern.trim(),
    description: (draft.description || '').trim(),
    updatedAt: new Date().toISOString(),
  };
}
