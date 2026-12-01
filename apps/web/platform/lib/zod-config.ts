/**
 * Zod settings for the whole platform, imported once at boot (and by the test
 * setup, so tests see what people see).
 *
 * Zod 4 words a missing value as "Invalid input: expected string, received
 * undefined". Zod 3, which the forms were written against, said "Required",
 * and forms that show Zod's own message rather than a translated one still
 * should. A message from a schema or from a form's error map wins over this.
 */

import { z } from 'zod';

z.config({
  customError: (issue) => (issue.code === 'invalid_type' && issue.input === undefined ? 'Required' : undefined),
});
