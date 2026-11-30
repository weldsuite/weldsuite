/**
 * The launch checklist of a sequence: does it have steps, are they all set up,
 * and is anyone enrolled.
 *
 * "Set up" is the editor's own rule, not a copy of it: the canvas's "Setup
 * required" badge and the editor's "Required to finish" state come from
 * `isStepConfigured` (@weldsuite/ui workflow-canvas validation) and
 * `getStepFormatIssues` (workflow-editor/lib/step-issues). The backend refuses
 * to launch a sequence whose email step has no To, subject or body, so the
 * Launch button stays disabled until this passes.
 */

import { isStepConfigured } from '@weldsuite/ui/components/workflow-canvas';
import { getStepFormatIssues } from '@/components/workflow-editor/lib/step-issues';

type StepBag = Record<string, unknown>;

export interface LaunchReadiness {
  hasSteps: boolean;
  /** Every step has what it needs to run. Vacuously true without steps (see `hasSteps`). */
  allStepsSetUp: boolean;
  /** Name of the first step that still needs setting up, for the checklist. */
  firstIncompleteStepName: string | null;
  hasPeople: boolean;
  isReady: boolean;
}

function asStep(value: unknown): StepBag | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as StepBag) : null;
}

function configOf(step: StepBag): Record<string, unknown> {
  const config = step.config;
  return typeof config === 'object' && config !== null && !Array.isArray(config)
    ? (config as Record<string, unknown>)
    : {};
}

/** True when the step is missing a required field or holds a value the action will reject. */
export function stepNeedsSetup(value: unknown): boolean {
  const step = asStep(value);
  if (!step) return true;
  const type = typeof step.type === 'string' ? step.type : '';
  const config = configOf(step);
  return !isStepConfigured({ type, config }) || getStepFormatIssues({ type, config }).length > 0;
}

function stepName(value: unknown): string {
  const name = asStep(value)?.name;
  return typeof name === 'string' ? name.trim() : '';
}

export function getLaunchReadiness(steps: readonly unknown[] | null | undefined, enrolledCount: number): LaunchReadiness {
  const list = steps ?? [];
  const firstIncomplete = list.find(stepNeedsSetup);
  const hasSteps = list.length > 0;
  const allStepsSetUp = firstIncomplete === undefined;
  const hasPeople = enrolledCount > 0;
  return {
    hasSteps,
    allStepsSetUp,
    firstIncompleteStepName: firstIncomplete === undefined ? null : stepName(firstIncomplete) || null,
    hasPeople,
    isReady: hasSteps && allStepsSetUp && hasPeople,
  };
}
