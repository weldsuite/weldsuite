import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LinkifiedText } from './linkified-text';

describe('LinkifiedText', () => {
  it('links web addresses and leaves the text around them alone', () => {
    const text = 'Agenda: https://example.com/a?b=1.\n\nSee you (http://example.org/x) there';
    const { container } = render(<LinkifiedText text={text} />);
    expect(container.textContent).toBe(text);
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['https://example.com/a?b=1', 'http://example.org/x']);
  });

  it('keeps a bracket that belongs to the address', () => {
    render(<LinkifiedText text="(see https://en.wikipedia.org/wiki/Mercury_(planet)). And https://example.com/[a]" />);
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      'https://en.wikipedia.org/wiki/Mercury_(planet)',
      'https://example.com/[a]',
    ]);
  });

  it('never links another scheme', () => {
    render(<LinkifiedText text="javascript:alert(1)" />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
