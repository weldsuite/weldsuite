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
});
