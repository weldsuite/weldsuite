import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StepIndicator, type StepIndicatorStep } from './step-indicator';

afterEach(cleanup);

const steps: StepIndicatorStep[] = [
  { id: 'number', label: 'Number' },
  { id: 'identity', label: 'Identity' },
  { id: 'address', label: 'Address' },
  { id: 'confirm', label: 'Confirm' },
];

/** The step at `index`, failing the test when there is none. */
function stepItem(index: number): HTMLElement {
  const item = screen.getAllByRole('listitem')[index];
  if (!item) throw new Error(`No step at ${index}`);
  return item;
}

function renderIndicator(props: Partial<React.ComponentProps<typeof StepIndicator>> = {}) {
  return render(
    <StepIndicator
      steps={steps}
      current="address"
      label="Progress"
      completedLabel="done"
      attentionLabel="needs attention"
      {...props}
    />,
  );
}

describe('StepIndicator', () => {
  it('is a labelled navigation with an ordered list of the steps', () => {
    renderIndicator({ className: 'custom' });

    const nav = screen.getByRole('navigation', { name: 'Progress' });
    expect(nav.classList.contains('custom')).toBe(true);
    expect(within(nav).getAllByRole('listitem')).toHaveLength(4);
  });

  it('marks only the current step as the current one', () => {
    renderIndicator();

    const items = screen.getAllByRole('listitem');
    expect(items.map((item) => item.getAttribute('aria-current'))).toEqual([null, null, 'step', null]);
  });

  it('checks finished steps, numbers the others and speaks that a step is done', () => {
    const { container } = renderIndicator();

    expect(stepItem(0).querySelector('svg')).not.toBeNull();
    expect(stepItem(1).querySelector('svg')).not.toBeNull();
    expect(stepItem(2).textContent).toContain('3');
    expect(stepItem(3).textContent).toContain('4');
    expect(stepItem(0).textContent).toContain('Number (done)');
    expect(stepItem(2).textContent).not.toContain('(done)');
    expect(container.querySelectorAll('svg')).toHaveLength(2);
  });

  it('shows the number and speaks the attention label for a finished step with a problem', () => {
    renderIndicator({
      steps: steps.map((step) => (step.id === 'identity' ? { ...step, attention: true } : step)),
    });

    const identity = stepItem(1);
    expect(identity.querySelector('svg')).toBeNull();
    expect(identity.textContent).toContain('2');
    expect(identity.textContent).toContain('Identity (done) (needs attention)');
  });

  it('speaks the attention label for a step that is not done yet', () => {
    renderIndicator({
      steps: steps.map((step) => (step.id === 'confirm' ? { ...step, attention: true } : step)),
    });

    const confirm = stepItem(3);
    expect(confirm.textContent).toContain('Confirm (needs attention)');
    expect(confirm.textContent).not.toContain('(done)');
  });

  it('has no buttons without onSelect', () => {
    renderIndicator();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('makes only the steps before the current one go back when selected', () => {
    const onSelect = vi.fn();
    renderIndicator({ onSelect });

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /Identity/ }));
    expect(onSelect).toHaveBeenCalledWith('identity');
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('starts at the first step when the current id is unknown', () => {
    renderIndicator({ current: 'missing', onSelect: vi.fn() });

    expect(stepItem(0).getAttribute('aria-current')).toBe('step');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('draws no connector after the last step', () => {
    renderIndicator();

    expect(stepItem(2).querySelectorAll('span.h-px')).toHaveLength(1);
    expect(stepItem(3).querySelectorAll('span.h-px')).toHaveLength(0);
  });

  it('renders nothing but the empty list for no steps', () => {
    renderIndicator({ steps: [] });
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });
});
