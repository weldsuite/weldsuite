import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { WorkflowCanvas } from './workflow-canvas';
import type { WorkflowCanvasLabels, WorkflowStep } from './types';

const PANE = { width: 800, height: 600 };
const NODE = { width: 280, height: 100 };

/** jsdom has no layout: React Flow waits for these sizes before it places anything. */
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly report: ResizeObserverCallback) {}
    observe(target: Element) { this.report([{ target } as ResizeObserverEntry], this as unknown as ResizeObserver); }
    unobserve() { /* no-op */ }
    disconnect() { /* no-op */ }
  });
  vi.stubGlobal('DOMMatrixReadOnly', class {
    m22: number;
    constructor(transform?: string) { this.m22 = Number(/scale\(([\d.]+)\)/.exec(transform ?? '')?.[1] ?? 1); }
  });
  const size = (axis: 'width' | 'height') => ({
    configurable: true,
    get(this: HTMLElement) { return (this.classList.contains('react-flow__node') ? NODE : PANE)[axis]; },
  });
  Object.defineProperties(HTMLElement.prototype, { offsetWidth: size('width'), offsetHeight: size('height') });
});
afterAll(() => vi.unstubAllGlobals());
afterEach(cleanup);

const noop = () => {};

function open(stepCount: number) {
  const steps = Array.from({ length: stepCount }, (_, i) => ({ id: `s${i}`, type: 'send_email', name: `Step ${i}`, config: {}, inputs: {} })) as WorkflowStep[];
  const { container } = render(
    <WorkflowCanvas
      trigger={{ id: 'trigger', type: 'webhook', name: '', isEnabled: true, config: {} }}
      steps={steps}
      onSelectTrigger={noop}
      onSelectStep={noop}
      onDeleteStep={noop}
      onStepsChange={noop}
      onAddStep={noop}
      labels={{ selectTrigger: 'Select a trigger', triggerLabels: {}, actionLabels: {} } as WorkflowCanvasLabels}
    />,
  );
  const top = () => {
    const y = (selector: string) => Number(/translate\([^,]+,\s*(-?[\d.]+)px\)/.exec(container.querySelector<HTMLElement>(selector)?.style.transform ?? '')?.[1]);
    return y('.react-flow__viewport') + y('.react-flow__node-trigger') * 1.5;
  };
  return top;
}

describe('WorkflowCanvas', () => {
  it('opens a long workflow at its trigger', async () => {
    const triggerTop = open(12);
    await waitFor(() => expect(triggerTop()).toBeCloseTo(48));
  });

  it('keeps the steps after a condition below its branches while steps are added', async () => {
    const step = (id: string, type: string, parentBranchId?: string) =>
      ({ id, type, name: id, config: {}, inputs: {}, parentBranchId }) as unknown as WorkflowStep;
    const canvas = (steps: WorkflowStep[]) => (
      <WorkflowCanvas
        trigger={{ id: 'trigger', type: 'webhook', name: '', isEnabled: true, config: {} }}
        steps={steps}
        onSelectTrigger={noop}
        onSelectStep={noop}
        onDeleteStep={noop}
        onStepsChange={noop}
        onAddStep={noop}
        labels={{ selectTrigger: 'Select a trigger', triggerLabels: {}, actionLabels: {} } as WorkflowCanvasLabels}
      />
    );
    const condition = step('c1', 'condition');
    const yes = step('yes', 'delay', 'c1_if');
    const no = step('no', 'delay', 'c1_if_not');
    const { container, rerender } = render(canvas([condition, yes, no]));
    const top = (id: string) =>
      Number(/translate\([^,]+,\s*(-?[\d.]+)px\)/.exec(container.querySelector<HTMLElement>(`[data-id="${id}"]`)?.style.transform ?? '')?.[1]);
    await waitFor(() => expect(top('yes')).toBeGreaterThan(top('c1')));

    rerender(canvas([condition, step('after', 'delay'), yes, no]));
    await waitFor(() => expect(top('after')).toBeGreaterThanOrEqual(top('yes') + NODE.height));

    rerender(canvas([condition, step('between', 'delay'), step('after', 'delay'), yes, no]));
    await waitFor(() => expect(top('between')).toBeGreaterThanOrEqual(top('yes') + NODE.height));
    expect(top('after')).toBeGreaterThanOrEqual(top('between') + NODE.height);

    rerender(canvas([condition, step('between', 'delay'), step('after', 'delay'), yes, step('yes2', 'delay', 'c1_if'), no]));
    await waitFor(() => expect(top('yes2')).toBeGreaterThan(top('yes')));
    expect(top('between')).toBeGreaterThanOrEqual(top('yes2') + NODE.height);
    expect(top('after')).toBeGreaterThanOrEqual(top('between') + NODE.height);
  });
});
