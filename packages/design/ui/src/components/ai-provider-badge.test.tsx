import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AiProviderBadge } from './ai-provider-badge';

const badgeOf = (provider: string) => screen.getByText(provider).closest('[data-region]')!;

describe('AiProviderBadge', () => {
  it('names the provider and where it processes data', () => {
    render(<AiProviderBadge provider="Claude" region="outside-eu" regionLabel="outside the EU" />);
    expect(badgeOf('Claude').textContent).toBe('Claude·outside the EU');
    expect(badgeOf('Claude').getAttribute('data-region')).toBe('outside-eu');
    expect(badgeOf('Claude').querySelector('svg')).not.toBeNull();
  });

  it('is plain grey text when quiet, with the same words', () => {
    render(<AiProviderBadge provider="Mistral" region="eu" regionLabel="processed in the EU" quiet hideIcon />);
    expect(badgeOf('Mistral').textContent).toBe('Mistral·processed in the EU');
    expect(badgeOf('Mistral').className).toContain('text-muted-foreground');
    expect(badgeOf('Mistral').className).toContain('bg-transparent');
    expect(badgeOf('Mistral').querySelector('svg')).toBeNull();
  });
});
