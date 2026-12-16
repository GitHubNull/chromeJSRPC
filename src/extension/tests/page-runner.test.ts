import { afterEach, describe, expect, it } from 'vitest';
import { pageRunner, type RunnerItemOutcome, type RunnerPayload } from '../src/background/page-runner';

async function run(payload: RunnerPayload): Promise<RunnerItemOutcome[]> {
  const text = await pageRunner(payload);
  return (JSON.parse(text) as { results: RunnerItemOutcome[] }).results;
}

describe('pageRunner', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).__jsrpcTest;
  });

  it('calls a global function by dotted path', async () => {
    (globalThis as Record<string, unknown>).__jsrpcTest = {
      add: (a: number, b: number) => a + b,
    };
    const results = await run({
      mode: 'path',
      path: '__jsrpcTest.add',
      calls: [[2, 3]],
    });
    expect(results).toEqual([{ ok: true, value: 5 }]);
  });

  it('strips a leading window./globalThis. prefix', async () => {
    (globalThis as Record<string, unknown>).__jsrpcTest = { echo: (x: unknown) => x };
    const results = await run({
      mode: 'path',
      path: 'globalThis.__jsrpcTest.echo',
      calls: [['hi']],
    });
    expect(results).toEqual([{ ok: true, value: 'hi' }]);
  });

  it('preserves this binding for object methods', async () => {
    (globalThis as Record<string, unknown>).__jsrpcTest = {
      prefix: 'k:',
      encrypt(this: { prefix: string }, data: string) {
        return this.prefix + data;
      },
    };
    const results = await run({
      mode: 'path',
      path: '__jsrpcTest.encrypt',
      calls: [['abc']],
    });
    expect(results).toEqual([{ ok: true, value: 'k:abc' }]);
  });

  it('awaits async functions', async () => {
    (globalThis as Record<string, unknown>).__jsrpcTest = {
      later: async (v: number) => {
        await Promise.resolve();
        return v * 2;
      },
    };
    const results = await run({
      mode: 'path',
      path: '__jsrpcTest.later',
      calls: [[21]],
    });
    expect(results).toEqual([{ ok: true, value: 42 }]);
  });

  it('returns FUNCTION_NOT_FOUND when path is missing or not a function', async () => {
    (globalThis as Record<string, unknown>).__jsrpcTest = { value: 1 };
    const missing = await run({
      mode: 'path',
      path: '__jsrpcTest.nope',
      calls: [[1]],
    });
    expect(missing[0]).toMatchObject({ ok: false, error: { code: 'FUNCTION_NOT_FOUND' } });

    const notFn = await run({
      mode: 'path',
      path: '__jsrpcTest.value',
      calls: [[1]],
    });
    expect(notFn[0]).toMatchObject({ ok: false, error: { code: 'FUNCTION_NOT_FOUND' } });
  });

  it('runs expression mode via new Function', async () => {
    const results = await run({
      mode: 'expression',
      code: 'async (a, b) => a * b',
      calls: [
        [6, 7],
        [2, 3],
      ],
    });
    expect(results).toEqual([
      { ok: true, value: 42 },
      { ok: true, value: 6 },
    ]);
  });

  it('returns INVALID_CODE for empty or non-function expressions', async () => {
    const empty = await run({ mode: 'expression', code: '  ', calls: [[]] });
    expect(empty[0]).toMatchObject({ ok: false, error: { code: 'INVALID_CODE' } });

    const nonFn = await run({ mode: 'expression', code: '123', calls: [[]] });
    expect(nonFn[0]).toMatchObject({ ok: false, error: { code: 'INVALID_CODE' } });

    const syntax = await run({ mode: 'expression', code: '(((', calls: [[]] });
    expect(syntax[0]).toMatchObject({ ok: false, error: { code: 'INVALID_CODE' } });
  });

  it('returns INVALID_CODE for empty path', async () => {
    const results = await run({ mode: 'path', path: '  ', calls: [[]] });
    expect(results[0]).toMatchObject({ ok: false, error: { code: 'INVALID_CODE' } });
  });

  it('isolates per-item errors and preserves order in batch', async () => {
    (globalThis as Record<string, unknown>).__jsrpcTest = {
      maybe: (x: number) => {
        if (x < 0) throw new Error('negative: ' + x);
        return x + 1;
      },
    };
    const results = await run({
      mode: 'path',
      path: '__jsrpcTest.maybe',
      calls: [[1], [-5], [2]],
    });
    expect(results[0]).toEqual({ ok: true, value: 2 });
    expect(results[1]).toMatchObject({ ok: false, error: { code: 'PAGE_ERROR' } });
    expect(JSON.stringify(results[1])).toContain('negative: -5');
    expect(results[2]).toEqual({ ok: true, value: 3 });
  });

  it('propagates setup errors to every call', async () => {
    const results = await run({
      mode: 'expression',
      code: '(() => { let x = ; })',
      calls: [[], [], []],
    });
    expect(results).toHaveLength(3);
    for (const item of results) {
      expect(item).toMatchObject({ ok: false, error: { code: 'INVALID_CODE' } });
    }
  });

  it('serializes bigint to string and undefined to null', async () => {
    (globalThis as Record<string, unknown>).__jsrpcTest = {
      big: () => 12345678901234567890n,
      nothing: () => undefined,
      nested: () => ({ a: 1n, b: undefined }),
    };
    const big = await run({ mode: 'path', path: '__jsrpcTest.big', calls: [[]] });
    expect(big).toEqual([{ ok: true, value: '12345678901234567890' }]);

    const nothing = await run({ mode: 'path', path: '__jsrpcTest.nothing', calls: [[]] });
    expect(nothing).toEqual([{ ok: true, value: null }]);

    const nested = await run({ mode: 'path', path: '__jsrpcTest.nested', calls: [[]] });
    expect(nested).toEqual([{ ok: true, value: { a: '1' } }]);
  });

  it('returns PAGE_SERIALIZATION for circular results', async () => {
    (globalThis as Record<string, unknown>).__jsrpcTest = {
      circular: () => {
        const obj: Record<string, unknown> = {};
        obj.self = obj;
        return obj;
      },
    };
    const results = await run({ mode: 'path', path: '__jsrpcTest.circular', calls: [[]] });
    expect(results[0]).toMatchObject({ ok: false, error: { code: 'PAGE_SERIALIZATION' } });
  });

  it('handles empty calls list', async () => {
    (globalThis as Record<string, unknown>).__jsrpcTest = { noop: () => 1 };
    const results = await run({ mode: 'path', path: '__jsrpcTest.noop', calls: [] });
    expect(results).toEqual([]);
  });
});
