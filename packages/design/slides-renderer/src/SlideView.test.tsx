import { render } from '@testing-library/react';
import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { applyOp, buildSlideDisplay, newPresentation, setStoryText, textStoryId } from '@weldsuite/slides-engine';
import { describe, expect, it } from 'vitest';
import { SlideView } from './SlideView';

function titledDeck() {
  const p = newPresentation();
  const slide = p.slides()[0]!;
  const title = p.elements(slide.id).find((e) => e.placeholder?.type === 'ctrTitle')!;
  applyOp(p, setStoryText(p, textStoryId(title.id), 'Roadmap <2027>'));
  return { p, slide, title };
}

describe('SlideView', () => {
  it('draws the slide as SVG with element groups and escaped text', () => {
    const { p, slide, title } = titledDeck();
    const display = buildSlideDisplay(p, slide.id, { measurer: new MetricsMeasurer(), mode: 'show' });
    const { container } = render(<SlideView display={display} label="Slide 1" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 960 540');
    expect(svg.getAttribute('aria-label')).toBe('Slide 1');
    expect(container.querySelector(`[data-element="${title.id}"]`)).not.toBeNull();
    expect(container.textContent).toContain('Roadmap <2027>');
  });

  it('draws unresolved pictures as placeholders and resolves the others', () => {
    const p = newPresentation();
    const slide = p.slides()[0]!;
    applyOp(p, { type: 'create', nodes: [{ id: 'pic1', kind: 'element', type: 'picture', owner: slide.id, order: 'a5', x: 0, y: 0, w: 100, h: 100, src: 'drive:fil_1' }] });
    const display = buildSlideDisplay(p, slide.id, { measurer: new MetricsMeasurer(), mode: 'show' });
    const missing = render(<SlideView display={display} />);
    expect(missing.container.querySelector('image')).toBeNull();
    missing.unmount();
    const resolved = render(<SlideView display={display} resolveSrc={(src) => `/files/${src.slice(6)}`} />);
    expect(resolved.container.querySelector('image')?.getAttribute('href')).toBe('/files/fil_1');
  });
});
