import { expect, it } from 'vitest';
import { pickListStatusLabel } from './pick-list-status';

it('names a status in words', () => {
  expect(pickListStatusLabel('in_progress')).toBe('In progress');
});
