import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// The real chip pulls in the entity sheet (router, queries); the renderer only needs a placeholder.
vi.mock('../components/entity-mention-chip', () => ({
  EntityMentionChip: ({ type, id, fallbackLabel }: { type: string; id: string; fallbackLabel: string | null }) => (
    <span data-chip={`${type}:${id}`}>{fallbackLabel}</span>
  ),
}));

import { MAX_EMPHASIS_CHARS, messagePlainText, messagePreviewText, renderMessageContent } from './render-message-content';

const html = (text: string, members?: Map<string, string>) =>
  renderToStaticMarkup(<>{renderMessageContent(text, members)}</>);

describe('renderMessageContent', () => {
  it('returns plain text unchanged', () => {
    expect(html('hello world')).toBe('hello world');
  });

  describe('inline formatting', () => {
    it('renders bold, italic, underline, strike and code', () => {
      expect(html('**b**')).toBe('<strong>b</strong>');
      expect(html('*i*')).toBe('<em>i</em>');
      expect(html('_i_')).toBe('<em>i</em>');
      expect(html('__u v__')).toBe('<span class="underline">u v</span>');
      expect(html('~~s~~')).toBe('<span class="line-through">s</span>');
      expect(html('`c`')).toContain('<code');
      expect(html('`c`')).toContain('>c</code>');
    });

    it('does not treat spaced asterisks as emphasis (2 * 3 * 4)', () => {
      expect(html('2 * 3 * 4')).toBe('2 * 3 * 4');
    });

    it('does not trigger on markers inside words', () => {
      expect(html('2*3*4')).toBe('2*3*4');
      expect(html('snake_case_name')).toBe('snake_case_name');
    });

    it('keeps a marker literal unless it opens before and closes after a non-space', () => {
      expect(html('** not bold **')).toBe('** not bold **');
      expect(html('**bold **')).toBe('**bold **');
    });

    it('does not underline a dunder name stuck to code', () => {
      expect(html('call __init__.py now')).toBe('call __init__.py now');
      expect(html('run __init__() first')).toBe('run __init__() first');
      expect(html('read self.__dict__')).toBe('read self.__dict__');
    });

    it('underlines a single __word__, as the composer writes it', () => {
      expect(html('__init__')).toBe('<span class="underline">init</span>');
      expect(html('the __release__ is out')).toBe('the <span class="underline">release</span> is out');
      expect(html('done __today__.')).toBe('done <span class="underline">today</span>.');
    });

    it('still underlines multi-word __text__', () => {
      expect(html('__two words__')).toBe('<span class="underline">two words</span>');
    });

    it('nests bold + italic (***both***)', () => {
      const out = html('***both***');
      expect(out).toContain('<strong>both</strong>');
      expect(out).toContain('<em>');
    });

    it('nests italic inside bold with surrounding text (the composer output for **a *b* c**)', () => {
      expect(html('**a *b* c**')).toBe('<strong>a <em>b</em> c</strong>');
    });

    it('nests bold + italic written as ** and _', () => {
      expect(html('**_x_**')).toBe('<strong><em>x</em></strong>');
    });

    it('handles italic ending a bold run (**a *b***)', () => {
      expect(html('**a *b***')).toBe('<strong>a <em>b</em></strong>');
    });

    it('formats around other text', () => {
      expect(html('say **hi** to *you*')).toBe('say <strong>hi</strong> to <em>you</em>');
    });

    it('does not format inside code spans', () => {
      const out = html('`**x**`');
      expect(out).not.toContain('<strong>');
      expect(out).toContain('**x**');
    });
  });

  describe('links', () => {
    it('links http and https URLs safely', () => {
      const out = html('see https://example.com/a?b=1 now');
      expect(out).toContain('<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer"');
      expect(out).toContain('>https://example.com/a?b=1</a> now');
      expect(html('http://example.com')).toContain('href="http://example.com/"');
    });

    it('opens the parsed URL but shows the text as typed', () => {
      const out = html('see HTTPS://Example.com/Path');
      expect(out).toContain('href="https://example.com/Path"');
      expect(out).toContain('>HTTPS://Example.com/Path</a>');
    });

    it('does not link text that is not a valid URL', () => {
      expect(html('https://[x')).not.toContain('<a');
    });

    it('leaves trailing punctuation outside the link', () => {
      expect(html('go to https://example.com.')).toContain('>https://example.com</a>.');
      expect(html('(https://example.com/x)')).toContain('>https://example.com/x</a>)');
      expect(html('https://example.com/a_(b)')).toContain('href="https://example.com/a_(b)"');
      expect(html('really? https://example.com!')).toContain('>https://example.com</a>!');
    });

    it('does not let emphasis markers swallow the URL end', () => {
      const out = html('**https://example.com**');
      expect(out).toContain('<strong><a href="https://example.com/"');
    });

    it('never links javascript: or other schemes', () => {
      expect(html('javascript:alert(1)')).not.toContain('<a');
      expect(html('click javascript://x%0Aalert(1)')).not.toContain('<a');
      expect(html('ftp://example.com')).not.toContain('<a');
      expect(html('[x](javascript:alert(1))')).not.toContain('<a');
    });

    it('does not link a bare scheme with no host', () => {
      expect(html('https://')).not.toContain('<a');
      expect(html('see https://.')).not.toContain('<a');
      expect(html('https:///path')).not.toContain('<a');
      expect(html('https://?q=1')).not.toContain('<a');
    });

    it('does not link URLs glued to a preceding word', () => {
      expect(html('xhttps://example.com')).not.toContain('<a');
    });
  });

  describe('safety', () => {
    it('keeps HTML escaped', () => {
      const out = html('<img src=x onerror=alert(1)> <script>x</script>');
      expect(out).not.toContain('<img');
      expect(out).not.toContain('<script');
      expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
    });

    it('escapes HTML inside formatting and links', () => {
      expect(html('**<b>x</b>**')).toBe('<strong>&lt;b&gt;x&lt;/b&gt;</strong>');
    });

    it('is not confused by a private-use character in the text', () => {
      const out = html('ab <@u1> c');
      expect(out).toContain('@u1');
      expect(out).toContain('a');
    });
  });

  describe('mentions', () => {
    it('renders user mentions with the member name', () => {
      const members = new Map([['u1', 'Gert']]);
      expect(html('hi <@u1>!', members)).toContain('@Gert');
    });

    it('prefers the name override and falls back to the id', () => {
      expect(html('<@u1:Override>')).toContain('@Override');
      expect(html('<@u2>')).toContain('@u2');
    });

    it('renders @everyone', () => {
      expect(html('<@everyone> hello')).toContain('@everyone');
    });

    it('renders entity tokens as chips', () => {
      const out = html('see <@customer:cus_1|Acme>');
      expect(out).toContain('data-chip="customer:cus_1"');
      expect(out).toContain('Acme');
    });

    it('formats text across a mention', () => {
      const out = html('**hello <@u1>**', new Map([['u1', 'Gert']]));
      expect(out).toContain('<strong>hello ');
      expect(out).toContain('@Gert');
      expect(out).toContain('</strong>');
    });

    it('does not link or format inside a mention token', () => {
      const out = html('<@u1:a*b*c>');
      expect(out).toContain('@a*b*c');
      expect(out).not.toContain('<em>');
    });
  });
  describe('markers next to letters and emoji (what the composer emits)', () => {
    it('formats bold followed by an astral emoji', () => {
      expect(html('**done**\u{1F389}')).toBe('<strong>done</strong>\u{1F389}');
      expect(html('\u{1F389}**done**')).toBe('\u{1F389}<strong>done</strong>');
    });

    it('formats bold inside a word', () => {
      expect(html('**foo**bar')).toBe('<strong>foo</strong>bar');
      expect(html('foo**bar**')).toBe('foo<strong>bar</strong>');
    });

    it('formats **Note:**text', () => {
      expect(html('**Note:**text')).toBe('<strong>Note:</strong>text');
    });

    it('formats adjacent runs', () => {
      expect(html('**a****b**')).toBe('<strong>a</strong><strong>b</strong>');
      expect(html('**a**~~b~~')).toBe('<strong>a</strong><span class="line-through">b</span>');
      expect(html('**a***b*')).toBe('<strong>a</strong><em>b</em>');
    });

    it('formats strike next to letters', () => {
      expect(html('x~~gone~~y')).toBe('x<span class="line-through">gone</span>y');
    });

    it('still leaves spaced and intraword single markers literal', () => {
      expect(html('2 * 3 * 4')).toBe('2 * 3 * 4');
      expect(html('2*3*4')).toBe('2*3*4');
      expect(html('2 ** 3 ** 4')).toBe('2 ** 3 ** 4');
      expect(html('snake_case_name')).toBe('snake_case_name');
      expect(html('a ~~ b ~~ c')).toBe('a ~~ b ~~ c');
    });

    it('treats single * and _ next to an emoji by the word-boundary rule', () => {
      expect(html('*done*\u{1F389}')).toBe('<em>done</em>\u{1F389}');
    });
  });

  describe('mention chips next to URLs', () => {
    it('does not swallow a chip glued to the end of a URL', () => {
      const out = html('see https://example.com/a<@u1> and <@u2>', new Map([['u1', 'Ann'], ['u2', 'Bob']]));
      expect(out).toContain('href="https://example.com/a"');
      expect(out).toContain('@Ann');
      expect(out).toContain('@Bob');
      expect(out.indexOf('@Ann')).toBeLessThan(out.indexOf('@Bob'));
    });

    it('keeps every chip in order when several follow links', () => {
      const out = html('https://a.com<@u1> https://b.com<@u2> <@u3>', new Map([['u1', 'A'], ['u2', 'B'], ['u3', 'C']]));
      expect(out.match(/@[ABC]</g)).toEqual(['@A<', '@B<', '@C<']);
    });
  });

  describe('pathological input', () => {
    const budgetMs = 1500;
    const time = (text: string) => {
      const start = performance.now();
      html(text);
      return performance.now() - start;
    };

    it('renders a 100 KB message of unmatched markers quickly (above the emphasis cap)', () => {
      for (const unit of ['x* ', '**a ', '__a ', '~~a ', '\x60 ', 'h ', '*a ', '(']) {
        const text = unit.repeat(Math.ceil(100_000 / unit.length));
        expect(text.length).toBeGreaterThan(MAX_EMPHASIS_CHARS);
        expect(time(text)).toBeLessThan(budgetMs);
      }
    });

    it('stays linear just under the cap, where emphasis is still parsed', () => {
      for (const unit of ['x* ', '*a ', '**a ', '__a ', '~~a ', '*a** ', '_a_ *a* **a** ']) {
        const text = unit.repeat(Math.floor(MAX_EMPHASIS_CHARS / unit.length));
        expect(time(text)).toBeLessThan(budgetMs);
      }
    });

    it('skips emphasis above the cap but still links and renders mentions', () => {
      const out = html('**bold** https://example.com <@u1> ' + 'x'.repeat(MAX_EMPHASIS_CHARS), new Map([['u1', 'Ann']]));
      expect(out).not.toContain('<strong>');
      expect(out).toContain('href="https://example.com/"');
      expect(out).toContain('@Ann');
    });

    it('does not link an enormous URL', () => {
      const out = html('https://example.com/' + 'a'.repeat(5000));
      expect(out).not.toContain('<a');
    });

    it('does not go quadratic on a long run of closing brackets in a URL', () => {
      expect(time('https://example.com/' + ')'.repeat(2000))).toBeLessThan(budgetMs);
    });
  });
});

describe('messagePlainText', () => {
  const members = new Map([['user_1', 'Ann Lee']]);

  it('names mentions, hides internal tokens and keeps the line breaks', () => {
    const text = messagePlainText('Looks good <@user_1>\n\nsee <@file:att_1> line 3', members);
    expect(text).toBe(messagePlainText(text, members));
    expect(text).toContain('Looks good @Ann Lee\n\nsee');
    expect(text).not.toMatch(/<@/);
  });

  it('is empty for a message that only holds an attachment', () => {
    expect(messagePlainText('<@file:att_1>')).toBe('');
  });
});

describe('messagePreviewText', () => {
  const members = new Map([['user_1', 'Ann Lee']]);

  it('names mentions and record chips instead of printing their tokens', () => {
    expect(
      messagePreviewText('hey <@user_1> see <@task:task_9|Design homepage mockup> and <@user_2:Bob>', members),
    ).toBe('hey @Ann Lee see @Design homepage mockup and @Bob');
  });

  it('drops formatting markers by the message-body rules', () => {
    expect(messagePreviewText('***both*** **bold** _it_ ~~gone~~ `code`')).toBe('both bold it gone code');
    expect(messagePreviewText('plain 2 * 3 * 4 and __init__.py')).toBe('plain 2 * 3 * 4 and __init__.py');
    expect(messagePreviewText('the __release__ is out')).toBe('the release is out');
  });

  it('keeps unmatched markers and URLs as typed', () => {
    expect(messagePreviewText('a **b https://example.com/x_y')).toBe('a **b https://example.com/x_y');
  });

  it('collapses line breaks into one line', () => {
    expect(messagePreviewText('first line\n\n  second <@user_1>', members)).toBe('first line second @Ann Lee');
  });

  it('returns an empty string for an empty body', () => {
    expect(messagePreviewText('')).toBe('');
  });
});

describe('inline files (<@file:id>)', () => {
  const files = {
    render: (id: string, key: string) => (id === 'att_1' ? <i key={key} data-file="att_1" /> : null),
  };
  const withFiles = (text: string) => renderToStaticMarkup(<>{renderMessageContent(text, undefined, files)}</>);

  it('renders the attachment where the text places it', () => {
    expect(withFiles('before <@file:att_1> after')).toBe(
      'before <i data-file="att_1"></i> after',
    );
  });

  it('keeps formatting around an inline file', () => {
    expect(withFiles('**look <@file:att_1>**')).toBe(
      '<strong>look <i data-file="att_1"></i></strong>',
    );
  });

  it('shows nothing for a file the message does not have, or without a renderer', () => {
    expect(withFiles('a <@file:att_missing> b')).toBe('a  b');
    expect(html('a <@file:att_1> b')).toBe('a  b');
    expect(html('<@file:att_1>')).toBe('');
  });

  it('leaves the file out of one-line previews', () => {
    expect(messagePreviewText('look <@file:att_1> here')).toBe('look here');
    expect(messagePreviewText('<@file:att_1>')).toBe('');
  });
});
