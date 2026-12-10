/** `passkey-page.js`: the page-world script (ADR PASS-013). See `passkey-page.ts`. */

import { installPasskeyProvider } from './passkey-page';

installPasskeyProvider(window as unknown as Parameters<typeof installPasskeyProvider>[0]);
