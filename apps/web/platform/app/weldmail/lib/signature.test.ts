import { describe, it, expect } from 'vitest';
import {
  applySignature,
  currentSignatureId,
  dataUrlToFile,
  embeddedImageSources,
  pickDefaultSignature,
  quoteWithSignature,
  replaceBodyKeepingSignature,
  replaceImageSources,
  sanitizeComposerHtml,
  sanitizeSignatureHtml,
  signaturePositionIn,
  signaturesForAccount,
  splitSignatureBlock,
  userWrittenText,
  type MailSignature,
} from './signature';
import { isDraftBlank } from './draft-autosave';
import type { ComposeBodies } from './compose-body';

function sig(overrides: Partial<MailSignature> & { id: string }): MailSignature {
  return {
    name: overrides.id,
    content: `<b>${overrides.id}</b>`,
    isDefault: false,
    type: 'personal',
    accountIds: null,
    includeInReplies: true,
    includeInForwards: true,
    ...overrides,
  };
}

function editorWith(html = ''): HTMLDivElement {
  const editor = document.createElement('div');
  editor.innerHTML = html;
  return editor;
}

describe('sanitizeSignatureHtml', () => {
  it('drops scripts, event handlers and javascript: links', () => {
    const html = sanitizeSignatureHtml(
      '<b onclick="x()">Jo</b><script>alert(1)</script><a href="javascript:alert(1)">bad</a><img src="x" onerror="alert(1)">',
    );
    expect(html).not.toMatch(/script|onclick|onerror|javascript:/i);
    expect(html).toContain('<b>Jo</b>');
  });

  it('keeps styling but not positioning that could cover the app', () => {
    const html = sanitizeSignatureHtml('<span style="color: red; position: fixed; z-index: 9">Jo</span>');
    expect(html).toContain('color: red');
    expect(html).not.toMatch(/position|z-index/);
  });

  it('opens links in a new tab', () => {
    expect(sanitizeSignatureHtml('<a href="https://acme.test">site</a>')).toContain('target="_blank"');
  });
});

describe('pickDefaultSignature', () => {
  it('prefers a signature for specific people over the company one, as the server does', () => {
    const company = sig({ id: 'company', type: 'company', isDefault: true });
    const team = sig({ id: 'team', type: 'department', isDefault: true });
    expect(pickDefaultSignature([company, team], 'acc_a', 'new')?.id).toBe('team');
    expect(pickDefaultSignature([team, company], 'acc_a', 'new')?.id).toBe('team');
  });

  const shared = sig({ id: 'company', type: 'company', isDefault: true });
  const mineEverywhere = sig({ id: 'mine', isDefault: true });
  const mineForA = sig({ id: 'mine-a', isDefault: true, accountIds: ['acc_a'] });
  const notDefault = sig({ id: 'other' });

  it('prefers the user’s own, and one for this account over one for every account', () => {
    const all = [shared, mineEverywhere, mineForA, notDefault];
    expect(pickDefaultSignature(all, 'acc_a', 'new')?.id).toBe('mine-a');
    expect(pickDefaultSignature(all, 'acc_b', 'new')?.id).toBe('mine');
    expect(pickDefaultSignature([shared, notDefault], 'acc_b', 'new')?.id).toBe('company');
    expect(pickDefaultSignature([notDefault], 'acc_b', 'new')).toBeNull();
  });

  it('leaves replies and forwards out when the signature says so', () => {
    const newOnly = sig({ id: 'n', isDefault: true, includeInReplies: false, includeInForwards: false });
    expect(pickDefaultSignature([newOnly], 'acc_a', 'reply')).toBeNull();
    expect(pickDefaultSignature([newOnly], 'acc_a', 'forward')).toBeNull();
    expect(pickDefaultSignature([newOnly, shared], 'acc_a', 'reply')?.id).toBe('company');
  });
});

describe('signaturesForAccount', () => {
  it('lists what applies to the account, own signatures first', () => {
    const list = signaturesForAccount(
      [
        sig({ id: 'z-shared', type: 'company' }),
        sig({ id: 'b-mine' }),
        sig({ id: 'a-mine-elsewhere', accountIds: ['acc_b'] }),
        sig({ id: 'a-mine' }),
      ],
      'acc_a',
    );
    expect(list.map((s) => s.id)).toEqual(['a-mine', 'b-mine', 'z-shared']);
  });
});

describe('applySignature', () => {
  it('gives a blank editor a line to write on above the signature', () => {
    const editor = editorWith('');
    applySignature(editor, sig({ id: 'one' }));
    expect(editor.firstElementChild?.outerHTML).toBe('<div><br></div>');
    expect(currentSignatureId(editor)).toBe('one');
    expect(userWrittenText(editor.innerHTML)).toBe('');
  });

  it('swaps the signature without touching the text, and removes it', () => {
    const editor = editorWith('<div>Hello</div>');
    applySignature(editor, sig({ id: 'one' }));
    applySignature(editor, sig({ id: 'two' }));
    expect(editor.querySelectorAll('[data-weld-signature]')).toHaveLength(1);
    expect(currentSignatureId(editor)).toBe('two');
    expect(editor.textContent).toContain('Hello');

    applySignature(editor, null);
    expect(currentSignatureId(editor)).toBeNull();
    expect(editor.innerHTML).toBe('<div>Hello</div>');
  });

  it('sanitizes the signature it inserts', () => {
    const editor = editorWith('');
    applySignature(editor, { id: 'x', content: '<img src="x" onerror="alert(1)">Jo' });
    expect(editor.innerHTML).not.toContain('onerror');
  });
});

describe('replaceBodyKeepingSignature', () => {
  it('keeps the signature below a rewritten body', () => {
    const editor = editorWith('<div>old</div>');
    applySignature(editor, sig({ id: 'one' }));
    replaceBodyKeepingSignature(editor, '<p>new</p>');
    expect(editor.textContent).not.toContain('old');
    expect(editor.firstElementChild?.outerHTML).toBe('<p>new</p>');
    expect(currentSignatureId(editor)).toBe('one');
  });

  it('keeps the signature the new HTML brings instead of adding a second one', () => {
    const editor = editorWith('<div>old</div>');
    applySignature(editor, sig({ id: 'one' }));
    replaceBodyKeepingSignature(editor, '<p>draft</p><div data-weld-signature="two">Two</div>');
    expect(editor.querySelectorAll('[data-weld-signature]')).toHaveLength(1);
    expect(currentSignatureId(editor)).toBe('two');
  });
});

describe('the body written into the editor', () => {
  it('holds no scripts, event handlers, page styles or forms', () => {
    const editor = editorWith('');
    replaceBodyKeepingSignature(
      editor,
      '<style>body{display:none}</style><script>x()</script><img src="x" onerror="x()">' +
        '<a href="javascript:x()">a</a><form><input name="p"></form>' +
        '<div style="position: fixed; color: red" class="fixed inset-0" id="root">b</div>',
    );
    expect(editor.innerHTML).not.toMatch(/<style|<script|onerror|javascript:|<form|<input|position|class=|id=/i);
    expect(editor.textContent).toContain('b');
    expect(editor.innerHTML).toContain('color: red');
  });

  it('keeps what a composed mail is made of', () => {
    const html =
      '<div data-weld-signature="msig_1"><font size="2">Jo</font></div>' +
      '<p><img src="cid:logo@acme"><img src="data:image/png;base64,AAAA"><img src="https://acme.test/a.png"></p>' +
      '<div class="gmail_quote"><blockquote class="gmail_quote" style="margin: 0px;">' +
      '<table bgcolor="#ffffff"><tbody><tr><td>cell</td></tr></tbody></table></blockquote></div>';
    expect(sanitizeComposerHtml(html)).toBe(html);
  });
});

describe('userWrittenText', () => {
  it('ignores the signature, so a signature-only body is blank', () => {
    const editor = editorWith('');
    applySignature(editor, sig({ id: 'one', content: 'Jo Smith<br>ACME' }));
    expect(userWrittenText(editor.innerHTML)).toBe('');

    editor.firstElementChild!.textContent = 'Hi there';
    expect(userWrittenText(editor.innerHTML)).toBe('Hi there');
  });

  it('makes a signature-only form a blank draft', () => {
    const editor = editorWith('');
    applySignature(editor, sig({ id: 'one', content: 'Jo Smith' }));
    const fields = {
      subject: '',
      to: [],
      cc: [],
      bcc: [],
      body: 'Jo Smith',
      htmlBody: editor.innerHTML,
      contentText: userWrittenText(editor.innerHTML),
    };
    expect(isDraftBlank(fields)).toBe(true);
    expect(isDraftBlank({ ...fields, contentText: undefined })).toBe(false);
  });
});

describe('text typed into the signature', () => {
  const jo = sig({ id: 'typed', content: 'Jo Smith<br>ACME' });
  const other = sig({ id: 'typed-other', content: '<p>Regards</p><p>Jo</p>' });
  const typeInto = (html: string) => editorWith(`<div><br></div>${html}`);

  // What Chrome makes of a click under the signature, typing, and Enter.
  const typedBelow = typeInto(
    '<div data-weld-signature="typed"><br>Jo Smith<br>ACMEHello there</div><div data-weld-signature="typed">Second line</div>',
  ).innerHTML;

  it('counts as written', () => {
    applySignature(editorWith(''), jo);
    expect(userWrittenText(typedBelow)).toBe('Hello there\nSecond line');
  });

  it('stays when another signature is picked, or none', () => {
    applySignature(editorWith(''), jo);
    const editor = editorWith(typedBelow);
    applySignature(editor, other);
    expect(currentSignatureId(editor)).toBe('typed-other');
    expect(editor.querySelectorAll('[data-weld-signature]')).toHaveLength(1);
    expect(editor.innerHTML).toMatch(/<div>Hello there<\/div><div>Second line<\/div>$/);
    expect(editor.textContent).not.toContain('ACME');

    applySignature(editor, null);
    expect(editor.textContent).toBe('Hello thereSecond line');
  });

  it('is found in nested lines and on the empty line above the signature', () => {
    applySignature(editorWith(''), other);
    const below = '<div data-weld-signature="typed-other"><br><p>Regards</p><p>Jo</p><p>Hi <b>you</b></p></div>';
    expect(userWrittenText(below)).toBe('Hi you');
    const editor = typeInto('<div data-weld-signature="typed-other">Dear all<p>Regards</p><p>Jo</p></div>');
    applySignature(editor, jo);
    expect(editor.textContent).toBe('Dear allJo SmithACME');
  });

  it('leaves a corrected signature a signature', () => {
    applySignature(editorWith(''), jo);
    const editor = typeInto('<div data-weld-signature="typed"><br>Jo Smyth<br>ACME</div>');
    expect(userWrittenText(editor.innerHTML)).toBe('');
  });

  it('is replaced together with the rest by a rewrite', () => {
    applySignature(editorWith(''), jo);
    const editor = editorWith(typedBelow);
    replaceBodyKeepingSignature(editor, '<p>new</p>');
    expect(editor.textContent).toBe('newJo SmithACME');
  });
});

describe('signature position in replies', () => {
  const quote = (bodies: ComposeBodies): ComposeBodies => ({
    body: `${bodies.body}\n\n> original`,
    htmlBody: `${bodies.htmlBody}<blockquote>original</blockquote>`,
  });
  const reply = '<div>Thanks!</div><div data-weld-signature="one"><br><b>Jo</b></div>';

  it('reads the position of the signature in the editor, above when unknown', () => {
    expect(signaturePositionIn(reply, [{ id: 'one', position: 'below' }])).toBe('below');
    expect(signaturePositionIn(reply, [{ id: 'other', position: 'below' }])).toBe('above');
    expect(signaturePositionIn('<div>Thanks!</div>', [{ id: 'one', position: 'below' }])).toBe('above');
  });

  it('splits the signature block from what was written', () => {
    const { body, block } = splitSignatureBlock(reply);
    expect(body).toBe('<div>Thanks!</div>');
    expect(block).toContain('data-weld-signature="one"');
    expect(splitSignatureBlock('<p>no signature</p>')).toEqual({ body: '<p>no signature</p>', block: null });
  });

  it('keeps the signature above the quote by default', () => {
    const { htmlBody } = quoteWithSignature(reply, 'above', quote);
    expect(htmlBody.indexOf('data-weld-signature')).toBeLessThan(htmlBody.indexOf('<blockquote>'));
  });

  it('moves the signature under the quote when set to below', () => {
    const { body, htmlBody } = quoteWithSignature(reply, 'below', quote);
    expect(htmlBody.indexOf('<blockquote>')).toBeLessThan(htmlBody.indexOf('data-weld-signature'));
    expect(body.indexOf('> original')).toBeLessThan(body.indexOf('Jo'));
    expect(body.startsWith('Thanks!')).toBe(true);
  });
});

describe('embedded signature images', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';

  it('finds data: images once each, and leaves hosted ones alone', () => {
    const html = `<img src="${png}"><img src="${png}"><img src="https://acme.test/logo.png">`;
    expect(embeddedImageSources(html)).toEqual([png]);
    expect(embeddedImageSources('<img src="https://acme.test/logo.png">')).toEqual([]);
  });

  it('points images at their hosted copies', () => {
    const html = replaceImageSources(`<p>Jo</p><img src="${png}" alt="logo">`, new Map([[png, 'https://cdn.test/a.png']]));
    expect(html).toContain('src="https://cdn.test/a.png"');
    expect(html).toContain('alt="logo"');
  });

  it('turns a data: URL into an image file to upload', () => {
    const file = dataUrlToFile(png, 'logo');
    expect(file?.name).toBe('logo.png');
    expect(file?.type).toBe('image/png');
    expect(file?.size).toBeGreaterThan(0);
    expect(dataUrlToFile('data:text/html;base64,PGI+')).toBeNull();
  });
});
