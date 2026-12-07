import { describe, expect, it } from 'vitest';
import { emptyDocument } from '../../editor/document-ops';
import { defaultForm, formsEqual, joinEmail, slugify, splitEmail, stepForCheck, toCreateInput, toUpdateInput } from './form';

describe('campaign form', () => {
  it('starts from the workspace defaults', () => {
    const form = defaultForm({
      id: 'bset_1',
      fromName: 'Acme',
      fromEmail: 'news@acme.eu',
      replyTo: null,
      postalAddress: null,
      footerText: null,
      doubleOptIn: true,
      trackOpens: false,
      trackClicks: true,
      brandLogoUrl: null,
      brandColor: null,
      locale: null,
      createdAt: '',
      updatedAt: '',
    });
    expect(form).toMatchObject({ fromName: 'Acme', fromEmail: 'news@acme.eu', replyTo: '', trackOpens: false, trackClicks: true });
  });

  it('sends empty text as null and drops an empty utm', () => {
    const form = { ...defaultForm(undefined, 'btop_1'), name: '  Spring  ', preheader: ' ' };
    const input = toCreateInput(form);
    expect(input.name).toBe('Spring');
    expect(input.preheader).toBeNull();
    expect(input.utm).toBeNull();
    expect(input.topicId).toBe('btop_1');
  });

  it('keeps only the filled utm fields', () => {
    const form = { ...defaultForm(undefined), utm: { source: 'weldbound', medium: ' ', campaign: 'spring', term: '', content: '' } };
    expect(toCreateInput(form).utm).toEqual({ source: 'weldbound', campaign: 'spring' });
  });

  it('leaves subject, preheader and content out of an update while paused', () => {
    const form = { ...defaultForm(undefined, 't'), name: 'x', subject: 'Hi', document: emptyDocument() };
    const draft = toUpdateInput(form, 'draft');
    const paused = toUpdateInput(form, 'paused');
    expect(draft).toHaveProperty('subject', 'Hi');
    expect(draft).toHaveProperty('document');
    expect(paused).not.toHaveProperty('subject');
    expect(paused).not.toHaveProperty('preheader');
    expect(paused).not.toHaveProperty('templateId');
    expect(paused).not.toHaveProperty('document');
    expect(paused).toHaveProperty('name', 'x');
  });

  it('compares forms by value', () => {
    const a = defaultForm(undefined);
    expect(formsEqual(a, { ...a })).toBe(true);
    expect(formsEqual(a, { ...a, subject: 'x' })).toBe(false);
  });
});

describe('email helpers', () => {
  it('splits and joins an address', () => {
    expect(splitEmail('News@Acme.eu')).toEqual({ local: 'News', domain: 'acme.eu' });
    expect(splitEmail('plain')).toEqual({ local: 'plain', domain: '' });
    expect(joinEmail(' news ', 'acme.eu')).toBe('news@acme.eu');
    expect(joinEmail('', '')).toBe('');
  });
});

describe('slugify', () => {
  it('makes a url-safe campaign name', () => {
    expect(slugify('Spring Sale 2026!')).toBe('spring-sale-2026');
    expect(slugify('Café  à la carte')).toBe('cafe-a-la-carte');
  });
});

describe('stepForCheck', () => {
  it('points each check at the step that fixes it', () => {
    expect(stepForCheck('topic')).toBe('audience');
    expect(stepForCheck('subject')).toBe('content');
    expect(stepForCheck('mergeTags')).toBe('content');
    expect(stepForCheck('sender')).toBe('settings');
    expect(stepForCheck('dmarc')).toBeNull();
  });
});

describe('formsEqual key order', () => {
  it('ignores the key order of the document', () => {
    const a = defaultForm(undefined);
    const doc = { version: 1, settings: {}, blocks: [{ id: 'b', type: 'heading', props: { text: 'x', level: 2 } }] };
    const reordered = { blocks: [{ props: { level: 2, text: 'x' }, type: 'heading', id: 'b' }], settings: {}, version: 1 };
    expect(formsEqual({ ...a, document: doc as never }, { ...a, document: reordered as never })).toBe(true);
  });
});
