import { describe, expect, it } from 'vitest';
import { eventTextColor } from './event-text-color';

describe('eventTextColor', () => {
  it.each(['#f59e0b', '#eab308', '#facc15', '#fde047', '#fff'])('writes dark on the light %s', (color) => {
    expect(eventTextColor(color)).toBe('#111827');
  });

  it.each(['#3b82f6', '#8b5cf6', '#ef4444', '#6b7280', '#000', 'var(--brand)'])('keeps white on %s', (color) => {
    expect(eventTextColor(color)).toBe('#ffffff');
  });
});
