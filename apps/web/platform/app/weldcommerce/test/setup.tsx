/** What the screens of the assistant share in their tests: English copy and a plain router link. */
import type { ReactNode } from 'react';

export async function i18nMock() {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
}

export function LinkStub({ href, children, ...rest }: { href: string; children: ReactNode }) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

/** A hook's answer with data in it. */
export function loaded<T>(data: T) {
  return { data, isPending: false, isError: false, isFetching: false, refetch: () => undefined };
}

export function mutation() {
  return { mutate: () => undefined, mutateAsync: () => Promise.resolve(undefined), isPending: false, isError: false };
}
