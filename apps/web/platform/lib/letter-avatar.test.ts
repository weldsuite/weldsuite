import { afterEach, describe, expect, it } from 'vitest';
import { parseRuntimeConfig, setRuntimeConfig } from '@/lib/runtime-config';
import { letterAvatarUrl } from './letter-avatar';

const signInWith = (identityProvider?: string) =>
  setRuntimeConfig(parseRuntimeConfig({ auth: { provider: 'oidc', issuer: 'https://id.example.eu', clientId: 'web', identityProvider } }));

/** `{colour}-{letter}` of the avatar's file. */
const file = async (...args: Parameters<typeof letterAvatarUrl>) => /\/avatars\/v1\/(.+)\.svg$/.exec((await letterAvatarUrl(...args)) ?? '')?.[1];

afterEach(() => setRuntimeConfig(null));

describe('letterAvatarUrl', () => {
  // SHA-256 of `usr_1` starts with ac98: the numbers WeldID's own rule gives.
  it('takes the colour from the account id and the letter from the name, as WeldID does', async () => {
    signInWith('weldid');
    expect(await letterAvatarUrl('usr_1', 'ada Lovelace', 'x@example.com')).toBe('https://id.example.eu/avatars/v1/0-41.svg');
    expect(await file('usr_2', 'ada')).toBe('11-41');
  });

  it('reads the first letter or digit of any script, and the email when the name has none', async () => {
    signInWith('weldid');
    const letter = async (name: string, email = 'x@example.com') => (await file('usr_1', name, email))?.split('-')[1];
    expect(await letter('"Zoë"')).toBe('5a');
    expect(await letter('e\u0301lodie')).toBe('c9');
    expect(await letter('жанна')).toBe('416');
    expect(await letter('ßen')).toBe('df');
    expect(await letter('🙂', '_.007@example.com')).toBe('30');
    expect(await letter('🙂', '@')).toBeUndefined();
  });

  it('gives none when people do not sign in with WeldID', async () => {
    signInWith();
    expect(await letterAvatarUrl('usr_1', 'Ada')).toBeUndefined();
    setRuntimeConfig(null);
    expect(await letterAvatarUrl('usr_1', 'Ada')).toBeUndefined();
  });
});
