import { describe, expect, it } from 'vitest';
import { matchPatternToRegExp, matchUrlPattern, validatePattern } from '../src/shared/url-match';

describe('matchPatternToRegExp', () => {
  it('parses basic scheme/host/path patterns', () => {
    expect(matchPatternToRegExp('https://example.com/*')).toBeInstanceOf(RegExp);
    expect(matchPatternToRegExp('<all_urls>')).toBeInstanceOf(RegExp);
    expect(matchPatternToRegExp('not a pattern')).toBeNull();
    expect(matchPatternToRegExp('')).toBeNull();
  });

  it('matches hosts and paths case-insensitively', () => {
    expect(matchUrlPattern('https://example.com/*', 'https://example.com/a/b?x=1')).toBe(true);
    expect(matchUrlPattern('https://EXAMPLE.com/*', 'https://example.com/')).toBe(true);
    expect(matchUrlPattern('https://example.com/app/*', 'https://example.com/other')).toBe(false);
    expect(matchUrlPattern('https://example.com/app/*', 'https://example.com/app/page')).toBe(true);
  });

  it('supports wildcard subdomains', () => {
    expect(matchUrlPattern('*://*.example.com/*', 'https://api.example.com/v1')).toBe(true);
    expect(matchUrlPattern('*://*.example.com/*', 'http://example.com/')).toBe(true);
    expect(matchUrlPattern('*://*.example.com/*', 'https://example.org/')).toBe(false);
    expect(matchUrlPattern('*://*.example.com/*', 'https://badexample.com/')).toBe(false);
  });

  it('ignores ports in tested urls', () => {
    expect(matchUrlPattern('http://127.0.0.1/*', 'http://127.0.0.1:8080/index.html')).toBe(true);
  });

  it('handles <all_urls>', () => {
    expect(matchUrlPattern('<all_urls>', 'https://foo.bar/x')).toBe(true);
    expect(matchUrlPattern('<all_urls>', 'file:///tmp/x.html')).toBe(true);
    expect(matchUrlPattern('<all_urls>', 'chrome://extensions')).toBe(false);
  });

  it('supports file scheme with empty host', () => {
    expect(matchUrlPattern('file:///*', 'file:///home/user/page.html')).toBe(true);
    expect(matchUrlPattern('file:///*', 'https://example.com/')).toBe(false);
  });

  it('supports * scheme limited to http/https', () => {
    expect(matchUrlPattern('*://example.com/*', 'http://example.com/x')).toBe(true);
    expect(matchUrlPattern('*://example.com/*', 'https://example.com/x')).toBe(true);
    expect(matchUrlPattern('*://example.com/*', 'ftp://example.com/x')).toBe(false);
  });
});

describe('validatePattern', () => {
  it('requires a non-empty pattern', () => {
    expect(validatePattern('')).toContain('请填写');
    expect(validatePattern('   ')).toContain('请填写');
  });

  it('rejects malformed patterns', () => {
    expect(validatePattern('example.com')).not.toBeNull();
    expect(validatePattern('https://example.com')).not.toBeNull();
  });

  it('accepts valid patterns', () => {
    expect(validatePattern('https://example.com/*')).toBeNull();
    expect(validatePattern('<all_urls>')).toBeNull();
    expect(validatePattern('*://*.example.com/app/*')).toBeNull();
  });
});
