import { describe, expect, it } from 'vitest';
import { chatVisualSchema } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { EXAMPLES, EXAMPLE_ORDER } from './examples';

describe('gallery examples', () => {
  it.each(EXAMPLE_ORDER)('%s is a spec the AI could send', (key) => {
    expect(chatVisualSchema.safeParse(EXAMPLES[key]).success).toBe(true);
  });

  it('lists every example once', () => {
    expect([...EXAMPLE_ORDER].sort()).toEqual(Object.keys(EXAMPLES).sort());
  });
});
