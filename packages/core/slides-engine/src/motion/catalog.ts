/**
 * The transition and animation catalogues: every preset WeldSlides offers,
 * its options, default duration, and how it maps to PowerPoint's file
 * format. The editor's galleries, the player and the .pptx reader and writer
 * all read these lists, so a preset exists everywhere or nowhere.
 */

import type { EffectClass } from '../model/types';

export interface TransitionPreset {
  type: string;
  /** Options in gallery order; the first is the default. */
  options?: readonly string[];
  /** Milliseconds. */
  duration: number;
}

const DIR4 = ['left', 'right', 'up', 'down'] as const;
const DIR8 = ['left', 'right', 'up', 'down', 'leftUp', 'rightUp', 'leftDown', 'rightDown'] as const;

export const TRANSITIONS: readonly TransitionPreset[] = [
  { type: 'cut', options: ['plain', 'black'], duration: 0 },
  { type: 'fade', options: ['smooth', 'black'], duration: 700 },
  { type: 'push', options: ['up', 'down', 'left', 'right'], duration: 700 },
  { type: 'wipe', options: DIR4, duration: 1000 },
  { type: 'split', options: ['vertOut', 'vertIn', 'horzOut', 'horzIn'], duration: 1000 },
  { type: 'reveal', options: ['left', 'right'], duration: 1200 },
  { type: 'randomBars', options: ['vert', 'horz'], duration: 1000 },
  { type: 'shape', options: ['circle', 'diamond', 'plus'], duration: 1000 },
  { type: 'uncover', options: DIR8, duration: 1000 },
  { type: 'cover', options: DIR8, duration: 1000 },
  { type: 'zoom', options: ['in', 'out'], duration: 700 },
  { type: 'dissolve', duration: 1200 },
  { type: 'checker', options: ['horz', 'vert'], duration: 1500 },
  { type: 'blinds', options: ['horz', 'vert'], duration: 1500 },
  { type: 'clock', options: ['1', '2', '4', '8'], duration: 1500 },
  { type: 'morph', options: ['objects', 'words', 'chars'], duration: 2000 },
];

export function transitionPreset(type: string): TransitionPreset | undefined {
  return TRANSITIONS.find((t) => t.type === type);
}

export interface AnimationPreset {
  class: EffectClass;
  preset: string;
  options?: readonly string[];
  duration: number;
  /** PowerPoint's preset id within its class. */
  pptxId: number;
}

const IN_DIRS = ['bottom', 'left', 'right', 'top'] as const;

export const ANIMATIONS: readonly AnimationPreset[] = [
  // Entrance
  { class: 'entrance', preset: 'appear', duration: 0, pptxId: 1 },
  { class: 'entrance', preset: 'fade', duration: 500, pptxId: 10 },
  { class: 'entrance', preset: 'flyIn', options: IN_DIRS, duration: 500, pptxId: 2 },
  { class: 'entrance', preset: 'floatIn', options: ['up', 'down'], duration: 1000, pptxId: 42 },
  { class: 'entrance', preset: 'wipe', options: IN_DIRS, duration: 500, pptxId: 22 },
  { class: 'entrance', preset: 'split', options: ['vertOut', 'vertIn', 'horzOut', 'horzIn'], duration: 500, pptxId: 16 },
  { class: 'entrance', preset: 'zoom', options: ['object', 'slide'], duration: 500, pptxId: 53 },
  { class: 'entrance', preset: 'growTurn', duration: 500, pptxId: 31 },
  { class: 'entrance', preset: 'bounce', duration: 2000, pptxId: 26 },
  { class: 'entrance', preset: 'swivel', duration: 1000, pptxId: 45 },
  // Emphasis
  { class: 'emphasis', preset: 'pulse', duration: 500, pptxId: 26 },
  { class: 'emphasis', preset: 'spin', options: ['clockwise', 'counter'], duration: 2000, pptxId: 8 },
  { class: 'emphasis', preset: 'growShrink', duration: 2000, pptxId: 6 },
  { class: 'emphasis', preset: 'teeter', duration: 1000, pptxId: 32 },
  { class: 'emphasis', preset: 'transparency', duration: 2000, pptxId: 9 },
  { class: 'emphasis', preset: 'colorPulse', duration: 500, pptxId: 27 },
  // Exit
  { class: 'exit', preset: 'disappear', duration: 0, pptxId: 1 },
  { class: 'exit', preset: 'fade', duration: 500, pptxId: 10 },
  { class: 'exit', preset: 'flyOut', options: IN_DIRS, duration: 500, pptxId: 2 },
  { class: 'exit', preset: 'floatOut', options: ['down', 'up'], duration: 1000, pptxId: 42 },
  { class: 'exit', preset: 'wipe', options: IN_DIRS, duration: 500, pptxId: 22 },
  { class: 'exit', preset: 'zoom', options: ['object', 'slide'], duration: 500, pptxId: 53 },
  // Motion paths
  { class: 'path', preset: 'line', options: ['down', 'up', 'left', 'right'], duration: 2000, pptxId: 42 },
  { class: 'path', preset: 'arc', options: ['down', 'up'], duration: 2000, pptxId: 37 },
  { class: 'path', preset: 'turn', options: ['down', 'up'], duration: 2000, pptxId: 39 },
  { class: 'path', preset: 'circle', duration: 2000, pptxId: 1 },
  { class: 'path', preset: 'custom', duration: 2000, pptxId: 0 },
  // Media
  { class: 'media', preset: 'play', duration: 0, pptxId: 1 },
  { class: 'media', preset: 'pause', duration: 0, pptxId: 2 },
  { class: 'media', preset: 'stop', duration: 0, pptxId: 3 },
];

export function animationPreset(cls: EffectClass, preset: string): AnimationPreset | undefined {
  return ANIMATIONS.find((a) => a.class === cls && a.preset === preset);
}

/** Path presets as SVG data relative to the element's position, in slide fractions. */
export function presetPath(preset: string, option: string | undefined): string {
  switch (preset) {
    case 'line':
      return { up: 'M 0 0 L 0 -0.25', left: 'M 0 0 L -0.25 0', right: 'M 0 0 L 0.25 0' }[option ?? ''] ?? 'M 0 0 L 0 0.25';
    case 'arc':
      return option === 'up' ? 'M 0 0 C 0.05 -0.12 0.2 -0.12 0.25 0' : 'M 0 0 C 0.05 0.12 0.2 0.12 0.25 0';
    case 'turn':
      return option === 'up' ? 'M 0 0 C 0.15 0 0.2 -0.05 0.2 -0.2' : 'M 0 0 C 0.15 0 0.2 0.05 0.2 0.2';
    case 'circle':
      return 'M 0 0 C 0 -0.07 0.06 -0.12 0.12 -0.12 C 0.18 -0.12 0.24 -0.07 0.24 0 C 0.24 0.07 0.18 0.12 0.12 0.12 C 0.06 0.12 0 0.07 0 0 Z';
    default:
      return 'M 0 0 L 0 0';
  }
}
