import { describe, expect, it } from 'vitest';
import { isSecretParam, scrubUrl, SECRET_SUFFIXES, SECRET_WORDS } from './scrub';

/** The collector's source, read with Node's fs (the SDK's own types are the browser's only). */
async function collectorUrlSource(): Promise<string> {
  const [fsModule, urlModule, pathModule] = ['node:fs', 'node:url', 'node:path'];
  const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync(path: string, encoding: 'utf8'): string };
  const { fileURLToPath } = (await import(/* @vite-ignore */ urlModule)) as { fileURLToPath(url: string): string };
  const { dirname, resolve } = (await import(/* @vite-ignore */ pathModule)) as {
    dirname(path: string): string;
    resolve(...paths: string[]): string;
  };
  // Paths, not URL objects: under jsdom `URL` is jsdom's, which Node doesn't take.
  return readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../rust/modules/panel/src/collector/url.rs'), 'utf8');
}

describe('scrubUrl', () => {
  it('leaves an address without sensitive parameters untouched, character for character', () => {
    for (const url of [
      'https://shop.example.com/',
      'https://shop.example.com/products?page=2&sort=price%20asc&q=red+shoes',
      'https://shop.example.com/?utm_source=mail&utm_campaign=winter&lang=nl&card=12&mobile=1',
      'https://shop.example.com/#/orders/42',
      'https://shop.example.com/#section',
    ]) {
      expect(scrubUrl(url)).toBe(url);
    }
  });

  it('scrubs secrets and personal data in the query, keeping the names', () => {
    expect(scrubUrl('https://app.example.com/reset?token=abc123&email=jane%40example.com&step=2')).toBe(
      'https://app.example.com/reset?token=*&email=*&step=2',
    );
    expect(scrubUrl('https://app.example.com/cb?code=4%2F0Ab&state=xyz')).toBe('https://app.example.com/cb?code=*&state=xyz');
    expect(scrubUrl('https://s3.example.com/f.pdf?X-Amz-Credential=a&X-Amz-Signature=deadbeef&X-Amz-Expires=60')).toBe(
      'https://s3.example.com/f.pdf?X-Amz-Credential=*&X-Amz-Signature=*&X-Amz-Expires=60',
    );
    expect(scrubUrl('https://example.com/?api_key=k&apiKey=k&password=p&otp=1&sessionId=s&phone=0612345678&iban=NL91&cardNumber=4242&bsn=1')).toBe(
      'https://example.com/?api_key=*&apiKey=*&password=*&otp=*&sessionId=*&phone=*&iban=*&cardNumber=*&bsn=*',
    );
  });

  it('scrubs any value that holds an email address, whatever its name', () => {
    expect(scrubUrl('https://example.com/invite?u=jane%40example.com&ref=a')).toBe('https://example.com/invite?u=*&ref=a');
    expect(scrubUrl('https://example.com/invite?u=jane@example.com')).toBe('https://example.com/invite?u=*');
  });

  it('scrubs parameters in the hash (OAuth implicit flow, hash routers)', () => {
    expect(scrubUrl('https://app.example.com/cb#access_token=abc&token_type=bearer&expires_in=3600')).toBe(
      'https://app.example.com/cb#access_token=*&token_type=*&expires_in=3600',
    );
    expect(scrubUrl('https://app.example.com/#/verify?otp=123456&next=%2F')).toBe('https://app.example.com/#/verify?otp=*&next=%2F');
  });

  it('drops a user name and password before the host', () => {
    expect(scrubUrl('https://jane:hunter2@example.com/admin?x=1')).toBe('https://example.com/admin?x=1');
  });

  it('is idempotent', () => {
    const once = scrubUrl('https://example.com/?token=a&email=b%40c.nl#id_token=x');
    expect(scrubUrl(once)).toBe(once);
  });
});

describe('isSecretParam', () => {
  it('matches the collector: words, run-together suffixes and email values', () => {
    for (const name of ['resetToken', 'api_key', 'access-token', 'apikey', 'code', 'Email', 'phoneNumber', 'telephone', 'iban', 'customer_bsn', 'cardNumber', 'cc_number', 'cvc', 'pin']) {
      expect(isSecretParam(name, 'x'), name).toBe(true);
    }
    for (const name of ['keyword', 'author', 'lang', 'utm_source', 'card', 'mobile', 'spinner']) {
      expect(isSecretParam(name, 'x'), name).toBe(false);
    }
    expect(isSecretParam('ref', 'jane@acme.com.')).toBe(true);
    expect(isSecretParam('q', 'contact jane@acme.com please')).toBe(true);
    for (const value of ['@weldsuite', 'a@b', 'a@.com', 'a@b.']) expect(isSecretParam('ref', value), value).toBe(false);
  });

  it("has the collector's lists (rust/modules/panel/src/collector/url.rs)", async () => {
    const rust = await collectorUrlSource();
    const list = (name: string): string[] => {
      const body = new RegExp(`const ${name}: &\\[&str\\] = &\\[([^\\]]*)\\];`).exec(rust);
      expect(body, name).not.toBeNull();
      return (body![1].match(/"([^"]*)"/g) || []).map((s) => s.slice(1, -1));
    };
    expect(SECRET_WORDS).toEqual(list('SECRET_WORDS'));
    expect(SECRET_SUFFIXES).toEqual(list('SECRET_SUFFIXES'));
  });
});
