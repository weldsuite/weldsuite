/** The masking levels against the real rrweb: what a full snapshot of a page keeps and what it hides. */

import { record } from '@rrweb/record';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRecorder, FIXED_MASK, maskInput, recordingOptions, sensitiveInput } from './recorder';
import { resetPage, HOST, TOKEN } from './test/harness';

afterEach(resetPage);

type Level = 'strict' | 'balanced' | 'relaxed';

const PAGE = `
  <p>Visible text</p>
  <p data-panel-mask>Secret text</p>
  <div data-panel-unmask><p>Unmasked text</p><span data-panel-mask>Masked inside unmasked</span></div>
  <input id="pw" type="password" value="hunter2">
  <input data-panel-unmask type="password" value="unmasked-password">
  <input type="email" value="jane@example.com">
  <input data-panel-unmask value="red shoes">
  <input data-panel-mask value="marked sensitive">
  <input autocomplete="cc-number" value="4242424242424242">
  <input data-panel-unmask autocomplete="cc-number" value="5555555555554444">
  <input autocomplete="cc-csc" value="csc-value">
  <input type="hidden" name="csrf" value="csrf-token-value">
  <input type="tel" value="+31612345678">
  <input autocomplete="one-time-code" inputmode="numeric" value="otp-value">
  <label for="acct">IBAN</label><input id="acct" name="field_3" value="NL91ABNA0417164300">
  <input name="burgerservicenummer" value="bsn-value">
  <input data-panel-unmask type="email" value="unmasked@example.com">
  <input name="city" value="Utrecht">
  <div contenteditable="true"><p>typed note</p></div>
  <textarea>draft message</textarea>
  <img src="https://cdn.example.com/photo.png" alt="">
  <div data-panel-block>Blocked content</div>
  <canvas id="c"></canvas>
`;

function fullSnapshot(level: Level): string {
  document.body.innerHTML = PAGE;
  let full = '';
  const stop = record({
    ...recordingOptions(level),
    emit: (e) => {
      if (e.type === 2) full = JSON.stringify(e);
    },
  });
  if (stop) stop();
  expect(full).not.toBe('');
  return full;
}

/** Masked at every level: passwords, card fields (even inside data-panel-unmask), sensitive fields, hidden fields, marked and blocked content. */
const NEVER = [
  'hunter2',
  'unmasked-password',
  '5555555555554444',
  '4242424242424242',
  'csc-value',
  'csrf-token-value',
  '+31612345678',
  'otp-value',
  'NL91ABNA0417164300',
  'bsn-value',
  'jane@example.com',
  'Secret text',
  'Masked inside unmasked',
  'marked sensitive',
  'Blocked content',
];

describe('masking levels', () => {
  it('strict: all text and every input masked, images blocked; data-panel-unmask shows text and fields', () => {
    const snap = fullSnapshot('strict');
    for (const hidden of [...NEVER, 'Visible text', 'Utrecht', 'typed note', 'draft message', 'photo.png']) {
      expect(snap).not.toContain(hidden);
    }
    for (const shown of ['Unmasked text', 'red shoes', 'unmasked@example.com']) expect(snap).toContain(shown);
  });

  it('balanced: page text visible; every input and editable text masked', () => {
    const snap = fullSnapshot('balanced');
    for (const hidden of [...NEVER, 'Utrecht', 'typed note', 'draft message']) expect(snap).not.toContain(hidden);
    for (const shown of ['Visible text', 'Unmasked text', 'red shoes', 'unmasked@example.com', 'photo.png']) {
      expect(snap).toContain(shown);
    }
  });

  it('relaxed: other inputs visible; passwords, card, sensitive and marked fields still masked', () => {
    const snap = fullSnapshot('relaxed');
    for (const hidden of NEVER) expect(snap).not.toContain(hidden);
    for (const shown of ['Visible text', 'Utrecht', 'typed note', 'draft message', 'red shoes', 'unmasked@example.com']) {
      expect(snap).toContain(shown);
    }
  });

  it('a password field stays masked after a show-password toggle', async () => {
    document.body.innerHTML = '<input id="pw" type="password" value="hunter2">';
    const events: string[] = [];
    const stop = record({ ...recordingOptions('relaxed'), emit: (e) => void events.push(JSON.stringify(e)) });
    const input = document.getElementById('pw') as HTMLInputElement;
    input.type = 'text';
    // rrweb sees the type change (and marks the field) through its MutationObserver.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(input.hasAttribute('data-rr-is-password')).toBe(true);
    input.value = 'hunter3';
    record.takeFullSnapshot();
    if (stop) stop();
    expect(events.filter((e) => e.startsWith('{"type":2'))).toHaveLength(2);
    expect(events.join()).not.toMatch(/hunter[23]/);
  });

  it('typing into sensitive fields records only the fixed mask, at every level', async () => {
    for (const level of ['strict', 'balanced', 'relaxed'] as const) {
      document.body.innerHTML = `
        <input id="iban" name="iban">
        <input id="mail" type="email">
        <input id="city" name="city">
      `;
      const events: string[] = [];
      const stop = record({ ...recordingOptions(level), emit: (e) => void events.push(JSON.stringify(e)) });
      const type = (id: string, value: string) => {
        const input = document.getElementById(id) as HTMLInputElement;
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      type('iban', 'NL91ABNA0417164300');
      type('mail', 'jane@example.com');
      type('city', 'Utrecht');
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (stop) stop();
      const all = events.join();
      expect(all).not.toContain('NL91ABNA0417164300');
      expect(all).not.toContain('jane@example.com');
      expect(all).toContain(`"text":"${FIXED_MASK}"`);
      if (level === 'relaxed') expect(all).toContain('"text":"Utrecht"');
      else expect(all).toContain('"text":"*******"');
    }
  });
});

describe('sensitive fields', () => {
  const field = (html: string): HTMLElement => {
    document.body.innerHTML = html;
    return document.querySelector('input,textarea,select') as HTMLElement;
  };

  it.each([
    ['<input type="email">'],
    ['<input type="tel">'],
    ['<input type="hidden">'],
    ['<input type="file">'],
    ['<input type="password">'],
    ['<input autocomplete="username webauthn">'],
    ['<input autocomplete="section-pay billing cc-number">'],
    ['<input autocomplete="cc-csc" inputmode="numeric">'],
    ['<input autocomplete="one-time-code" inputmode="numeric">'],
    ['<input autocomplete="shipping tel-national">'],
    ['<input autocomplete="bday">'],
    ['<input inputmode="email">'],
    ['<input name="iban">'],
    ['<input name="customer[ibanNr]">'],
    ['<input id="cardNumber">'],
    ['<input name="cvc2">'],
    ['<input name="bsn">'],
    ['<input name="user_pin">'],
    ['<input placeholder="E-mailadres">'],
    ['<input aria-label="Telefoonnummer">'],
    ['<input name="wachtwoord">'],
    ['<input name="date_of_birth">'],
    ['<label for="f">Rekeningnummer</label><input id="f" name="field_12">'],
    ['<label>Verification code <input name="v"></label>'],
  ])('%s is sensitive', (html) => {
    expect(sensitiveInput(field(html))).toBe(true);
  });

  it.each([
    ['<input name="city">'],
    ['<input type="number" name="quantity">'],
    ['<input type="search" placeholder="Search products">'],
    ['<input name="spinner">'],
    ['<input name="promo">'],
    ['<input name="company" autocomplete="organization">'],
    ['<textarea name="message"></textarea>'],
  ])('%s is not', (html) => {
    expect(sensitiveInput(field(html))).toBe(false);
  });

  it('masks passwords and sensitive fields with a fixed length, other fields with their own', () => {
    expect(maskInput('hunter2', field('<input type="password">'), 'balanced')).toBe(FIXED_MASK);
    expect(maskInput('a-much-longer-password', field('<input type="password">'), 'balanced')).toBe(FIXED_MASK);
    expect(maskInput('NL91ABNA0417164300', field('<input name="iban">'), 'relaxed')).toBe(FIXED_MASK);
    expect(maskInput('Utrecht', field('<input name="city">'), 'balanced')).toBe('*******');
    expect(maskInput('Utrecht', field('<input name="city">'), 'relaxed')).toBe('Utrecht');
    expect(maskInput('', field('<input type="password">'), 'balanced')).toBe('');
  });

  it('data-panel-unmask shows a sensitive field, never a password or card field', () => {
    expect(maskInput('jane@example.com', field('<input data-panel-unmask type="email">'), 'balanced')).toBe('jane@example.com');
    expect(maskInput('hunter2', field('<input data-panel-unmask name="password">'), 'relaxed')).toBe(FIXED_MASK);
    expect(maskInput('4242424242424242', field('<div data-panel-unmask><input name="card_number"></div>'), 'strict')).toBe(FIXED_MASK);
  });
});

/** What the recording plugin sends, gunzipped, for a session on a page with sign-in, card and IBAN fields. */
async function recordedPayload(level: Level): Promise<string> {
  const bodies: ArrayBuffer[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: string, init: RequestInit) => {
      bodies.push(init.body as ArrayBuffer);
      return { ok: true, status: 204 } as Response;
    }),
  );
  history.replaceState(null, '', '/checkout?token=tok-secret-123&utm_source=mail#access_token=hash-secret-456');
  document.body.innerHTML = `
    <form id="sign-in">
      <input id="email" type="email" name="email" autocomplete="username">
      <input id="password" type="password" name="password" autocomplete="current-password">
      <button type="submit">Sign in</button>
    </form>
    <form id="card">
      <input id="cc-number" name="cc-number" autocomplete="cc-number" inputmode="numeric">
      <input id="cc-exp" name="cc-exp" autocomplete="cc-exp">
      <input id="cc-csc" name="cc-csc" autocomplete="cc-csc" inputmode="numeric">
      <input type="hidden" name="payment_token" value="pm-token-789">
    </form>
    <label for="iban">IBAN</label><input id="iban" name="account">
  `;
  const recorder = createRecorder({ host: HOST, token: TOKEN, maskingLevel: level });
  recorder.start('s_masking');
  const type = (id: string, value: string) => {
    const input = document.getElementById(id) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  type('email', 'jane@example.com');
  type('password', 'hunter2-secret');
  type('cc-number', '4242 4242 4242 4242');
  type('cc-exp', '12 / 29');
  type('cc-csc', 'csc-321');
  type('iban', 'NL91 ABNA 0417 1643 00');
  await new Promise((resolve) => setTimeout(resolve, 0));
  recorder.stop();
  await vi.waitFor(() => expect(bodies.length).toBeGreaterThan(0));
  const texts = await Promise.all(
    bodies.map((body) => {
      const stream = new DecompressionStream('gzip');
      const writer = stream.writable.getWriter();
      void writer.write(new Uint8Array(body));
      void writer.close();
      return new Response(stream.readable).text();
    }),
  );
  return texts.join('\n');
}

describe('a recorded session (the stored payload)', () => {
  it.each(['strict', 'balanced', 'relaxed'] as const)('%s: no typed credential, card, IBAN or token reaches the collector', async (level) => {
    const payload = await recordedPayload(level);
    for (const plain of [
      'jane@example.com',
      'hunter2-secret',
      '4242 4242 4242 4242',
      '12 / 29',
      'csc-321',
      'NL91 ABNA 0417 1643 00',
      'pm-token-789',
      'tok-secret-123',
      'hash-secret-456',
    ]) {
      expect(payload).not.toContain(plain);
    }
    // The page's address is kept, without the sensitive values.
    expect(payload).toContain('/checkout?token=*&utm_source=mail#access_token=*');
  });
});
