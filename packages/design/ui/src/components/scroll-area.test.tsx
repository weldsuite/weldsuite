import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ScrollArea } from './scroll-area';

afterEach(cleanup);

describe('ScrollArea', () => {
  it('keeps the content as wide as the area', () => {
    render(<ScrollArea><p>A long line</p></ScrollArea>);
    const wrapper = screen.getByText('A long line').parentElement;
    const viewport = wrapper?.parentElement;
    expect(viewport?.dataset.slot).toBe('scroll-area-viewport');
    // Radix sets `display: table` inline, which only an important rule overrides.
    expect(viewport?.className).toContain('[&>div]:block!');
  });
});
