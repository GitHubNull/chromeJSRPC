import { describe, expect, it } from 'vitest';
import { cleanRegistration, validateRegistration } from '../src/shared/validation';

describe('validateRegistration', () => {
  it('accepts a valid path registration', () => {
    expect(
      validateRegistration({
        name: 'aesEncrypt',
        mode: 'path',
        path: 'window.AppCrypto.encrypt',
        urlPattern: 'https://example.com/*',
      }),
    ).toEqual([]);
  });

  it('accepts a valid expression registration', () => {
    expect(
      validateRegistration({
        name: 'my-func_1',
        mode: 'expression',
        code: '(a, b) => a + b',
        urlPattern: '<all_urls>',
      }),
    ).toEqual([]);
  });

  it('reports missing and malformed names', () => {
    const empty = validateRegistration({
      name: '  ',
      mode: 'path',
      path: 'A.b',
      urlPattern: '<all_urls>',
    });
    expect(empty.some((e) => e.includes('请填写函数名称'))).toBe(true);

    const bad = validateRegistration({
      name: '1abc',
      mode: 'path',
      path: 'A.b',
      urlPattern: '<all_urls>',
    });
    expect(bad.some((e) => e.includes('函数名称只能包含'))).toBe(true);
  });

  it('reports missing or malformed paths', () => {
    const missing = validateRegistration({
      name: 'f',
      mode: 'path',
      path: '',
      urlPattern: '<all_urls>',
    });
    expect(missing.some((e) => e.includes('请填写页面函数路径'))).toBe(true);

    const bad = validateRegistration({
      name: 'f',
      mode: 'path',
      path: 'window..x',
      urlPattern: '<all_urls>',
    });
    expect(bad.some((e) => e.includes('函数路径格式不正确'))).toBe(true);
  });

  it('reports missing expression code', () => {
    const errors = validateRegistration({
      name: 'f',
      mode: 'expression',
      code: '   ',
      urlPattern: '<all_urls>',
    });
    expect(errors.some((e) => e.includes('请填写 JS 函数表达式'))).toBe(true);
  });

  it('reports invalid url patterns', () => {
    const errors = validateRegistration({
      name: 'f',
      mode: 'path',
      path: 'A.b',
      urlPattern: 'nonsense',
    });
    expect(errors.some((e) => e.includes('URL 匹配模式格式不正确'))).toBe(true);
  });

  it('collects multiple errors', () => {
    const errors = validateRegistration({
      name: '',
      mode: 'path',
      path: '',
      urlPattern: '',
    });
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe('cleanRegistration', () => {
  it('trims fields and keeps only mode-relevant payload', () => {
    const reg = cleanRegistration(
      {
        name: '  aes  ',
        mode: 'path',
        path: '  App.enc  ',
        code: 'ignored',
        urlPattern: ' https://example.com/* ',
        description: '  desc  ',
      },
      { id: 'id-1' },
    );
    expect(reg).toMatchObject({
      id: 'id-1',
      name: 'aes',
      mode: 'path',
      path: 'App.enc',
      urlPattern: 'https://example.com/*',
      description: 'desc',
    });
    expect(reg.code).toBeUndefined();
    expect(Number.isNaN(Date.parse(reg.updatedAt))).toBe(false);
  });

  it('keeps code and drops path for expression mode', () => {
    const reg = cleanRegistration(
      {
        name: 'expr',
        mode: 'expression',
        path: 'ignored',
        code: ' (x) => x ',
        urlPattern: '<all_urls>',
      },
      { id: 'id-2' },
    );
    expect(reg.code).toBe('(x) => x');
    expect(reg.path).toBeUndefined();
    expect(reg.description).toBe('');
  });
});
