import { spawn } from 'node:child_process';
import { existsSync, openSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor(check, timeoutMs, intervalMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`等待超时 (${label})${lastErr ? `: ${lastErr}` : ''}`);
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export async function httpJson(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text };
  }
}

export function createLogger(logFile) {
  writeFileSync(logFile, '');
  return function log(message) {
    const line = `[${new Date().toISOString()}] ${message}`;
    console.log(line);
    try {
      writeFileSync(logFile, `${line}\n`, { flag: 'a' });
    } catch {
      /* ignore log write failures */
    }
  };
}

export function findRelayBinary(repoRoot) {
  const candidates = [
    join(repoRoot, 'src', 'relay', 'target', 'release', 'jsrpc-relay'),
    join(repoRoot, 'src', 'relay', 'target', 'debug', 'jsrpc-relay'),
  ];
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  throw new Error('找不到 jsrpc-relay 二进制，请先在 src/relay 执行 cargo build --release');
}

export function findChrome() {
  if (process.env.E2E_CHROME && existsSync(process.env.E2E_CHROME)) return process.env.E2E_CHROME;
  const cacheRoot = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(cacheRoot)) {
    const dirs = readdirSync(cacheRoot)
      .map((name) => ({ name, match: /^chromium-(\d+)$/.exec(name) }))
      .filter((d) => d.match)
      .sort((a, b) => Number(b.match[1]) - Number(a.match[1]));
    for (const dir of dirs) {
      for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const candidate = join(cacheRoot, dir.name, rel);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  for (const candidate of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('找不到 Chrome/Chromium，可用环境变量 E2E_CHROME 指定');
}

function spawnWithLog(command, args, logFile, label) {
  writeFileSync(logFile, '');
  const fd = openSync(logFile, 'a');
  const child = spawn(command, args, { stdio: ['ignore', fd, fd], env: { ...process.env } });
  return child;
}

export function startRelay({ bin, port, token, logFile, log }) {
  const child = spawnWithLog(
    bin,
    ['--listen', `127.0.0.1:${port}`, '--token', token, '--call-timeout-ms', '20000'],
    logFile,
    'relay',
  );
  child.on('error', (err) => log(`[relay] spawn error: ${err.message}`));
  return child;
}

export function startRangeServer({ repoRoot, port, logFile, log }) {
  const testDir = join(repoRoot, 'test');
  const serverScript = join(testDir, 'server.py');
  if (!existsSync(serverScript)) {
    throw new Error('test/server.py 不存在：请先执行 git submodule update --init（靶场子模块）');
  }
  const args = [
    'run',
    '--project',
    testDir,
    'python',
    serverScript,
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
  ];
  const child = spawnWithLog('uv', args, logFile, 'range');
  child.on('error', (err) => log(`[range] spawn error: ${err.message}`));
  return child;
}

export function stopChild(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}
