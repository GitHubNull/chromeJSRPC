function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Convert a Chrome match pattern (e.g. "https://*.example.com/*", "<all_urls>")
 * into a RegExp. Returns null when the pattern is malformed.
 *
 * Supported subset of Chrome match patterns:
 *   <scheme>://<host><path>
 *   scheme: * | http | https | file | ftp
 *   host:   * | *.domain | host | "" (for file)
 *   path:   must start with "/" and may contain "*"
 * Ports in the tested URL are ignored (patterns never contain ports).
 */
export function matchPatternToRegExp(pattern: string): RegExp | null {
  const trimmed = (pattern || '').trim();
  if (!trimmed) return null;
  if (trimmed === '<all_urls>') {
    return /^(https?|file|ftp):\/\//i;
  }
  const match = /^(\*|https?|file|ftp):\/\/([^/]*)(\/.*)$/.exec(trimmed);
  if (!match) return null;
  const [, scheme, host, path] = match;

  let source = '^';
  source += scheme === '*' ? 'https?' : escapeRegExp(scheme);
  source += ':\\/\\/';

  if (host === '*') {
    source += '[^/]*';
  } else if (host.startsWith('*.')) {
    source += '(?:[^/]+\\.)?' + escapeRegExp(host.slice(2));
  } else {
    source += escapeRegExp(host);
  }
  source += '(?::\\d+)?';

  const pathParts = path.split('*').map(escapeRegExp);
  source += pathParts.join('.*');
  source += '$';

  try {
    return new RegExp(source, 'i');
  } catch {
    return null;
  }
}

export function matchUrlPattern(pattern: string, url: string): boolean {
  const re = matchPatternToRegExp(pattern);
  if (!re) return false;
  return re.test(url);
}

/** Returns an error message when the pattern is invalid, otherwise null. */
export function validatePattern(pattern: string): string | null {
  const trimmed = (pattern || '').trim();
  if (!trimmed) return '请填写目标页面 URL 匹配模式';
  if (matchPatternToRegExp(trimmed) === null) {
    return 'URL 匹配模式格式不正确，示例：https://example.com/* 或 <all_urls>';
  }
  return null;
}
