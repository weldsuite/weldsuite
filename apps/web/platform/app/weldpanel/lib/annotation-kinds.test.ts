import { describe, expect, it } from 'vitest';
import { annotationKind, markKind } from './annotation-kinds';

const kind = (label: string) => annotationKind({ label });

describe('annotation kinds', () => {
  it('reads the kind from the words of the label', () => {
    expect(kind('Product Hunt launch')).toBe('release');
    expect(kind('WeldCRM import released')).toBe('release');
    expect(kind('Black Friday campaign starts')).toBe('campaign');
    expect(kind('Newsletter sent')).toBe('campaign');
    expect(kind('Launched new pricing page')).toBe('pricing');
    expect(kind('Trial length moved to 30 days')).toBe('pricing');
    expect(kind('Fixed sign-up bug')).toBe('fix');
    expect(kind('Outage in the EU region')).toBe('incident');
    expect(kind('Tracking paused for 3 hours')).toBe('incident');
  });

  it('calls anything it does not recognise a note', () => {
    expect(kind('Cookie banner updated')).toBe('note');
    expect(kind('')).toBe('note');
  });

  it('reads Dutch, Spanish and French too, accents included', () => {
    expect(kind('Storing bij de betaalprovider')).toBe('incident');
    expect(kind('Nieuwsbrief verstuurd')).toBe('campaign');
    expect(kind('Nouvelle page de tarifs')).toBe('pricing');
    expect(kind('Bug corrigé dans le panier')).toBe('fix');
    expect(kind('Caída del servidor')).toBe('incident');
    expect(kind('Lanzamiento de la app')).toBe('release');
  });

  it('matches whole words, or the start of one, never the middle', () => {
    // "new" is a word of its own, so "newsletter" is not a release (it is a campaign).
    expect(kind('Renewed the contract')).toBe('note');
    expect(kind('Planned maintenance')).toBe('note');
    expect(kind('Spaceship emoji added')).toBe('note');
  });

  it('lets the more pressing kind win when a label has words of two', () => {
    expect(kind('Fixed the outage')).toBe('incident');
    expect(kind('New pricing launched')).toBe('pricing');
  });

  it('marks a busy date with the most pressing of its notes', () => {
    expect(markKind([{ label: 'Newsletter sent' }, { label: 'Outage in the EU region' }])).toBe('incident');
    expect(markKind([{ label: 'Newsletter sent' }, { label: 'Product Hunt launch' }])).toBe('release');
    expect(markKind([{ label: 'Cookie banner updated' }])).toBe('note');
  });
});
