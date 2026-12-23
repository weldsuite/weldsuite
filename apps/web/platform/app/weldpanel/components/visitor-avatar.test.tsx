/** People a project has seen have no picture: WeldPanel generates their avatar from their name. */
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';
import { VisitorAvatar, visitorInitials } from './visitor-avatar';

function fallbackOf(name: string): HTMLElement {
  const { container } = render(<VisitorAvatar name={name} />);
  const fallback = container.querySelector<HTMLElement>('[data-slot="avatar-fallback"]');
  if (!fallback) throw new Error('no avatar');
  return fallback;
}

describe('VisitorAvatar', () => {
  it.each(['Lotte van Dijk', 'anna@acme.nl', 'user_42', 'Anonymous visitor 4f2a9c'])('generates an avatar for %s', (name) => {
    const fallback = fallbackOf(name);
    expect(fallback).toHaveTextContent(visitorInitials(name));
    expect(fallback).toHaveClass('text-white');
    expect(fallback).toHaveStyle({ backgroundColor: getAvatarColor(name) });
  });

  it('tells people apart by colour and keeps the colour of each', () => {
    const color = (name: string) => fallbackOf(name).style.backgroundColor;
    expect(color('Lotte van Dijk')).toBe(color('Lotte van Dijk'));
    expect(new Set(['Lotte van Dijk', 'Sam de Boer', 'anna@acme.nl', 'user_42'].map(color)).size).toBeGreaterThan(1);
  });
});
