import { describe, expect, it } from 'vitest';
import { eventTextColor } from './event-text-color';

describe('eventTextColor', () => {
  it.each(['#f59e0b', '#eab308', '#facc15', '#fde047', '#fff', '#3b82f6', '#10b981'])('writes dark on %s', (color) => {
    expect(eventTextColor(color)).toBe('#111827');
  });

  it('writes black where neither white nor gray-900 is readable', () => {
    expect(eventTextColor('#7c7c7c')).toBe('#000000');
  });

  it.each(['#2563eb', '#7c3aed', '#b91c1c', '#6b7280', '#000', 'var(--brand)'])('keeps white on %s', (color) => {
    expect(eventTextColor(color)).toBe('#ffffff');
  });
});
