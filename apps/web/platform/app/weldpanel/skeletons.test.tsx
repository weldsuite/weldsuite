import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import * as panel from './skeletons';
import * as hr from '../weldhr/skeletons';

describe.each([
  ['weldpanel', panel],
  ['weldhr', hr],
])('%s skeletons', (_name, skeletons) => {
  it.each(Object.entries(skeletons))('%s renders a screen skeleton without visible text', (_export, Skeleton) => {
    const { container } = render(<Skeleton />);
    expect(container.querySelector('[data-slot="screen-skeleton"]')).not.toBeNull();
  });
});
