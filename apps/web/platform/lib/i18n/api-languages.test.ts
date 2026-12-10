/**
 * The API schemas list WeldSuite's languages themselves (they don't depend on
 * `@weldsuite/i18n`); these lists must stay the registry's, or a language the
 * pickers offer gets a 400 or an English answer.
 */
import { describe, expect, it } from 'vitest';
import { BOARD_AI_LOCALES } from '@weldsuite/app-api-client/schemas/boards';
import { languages } from '@weldsuite/i18n/locales';

describe('the API takes every WeldSuite language', () => {
  it('lets the board AI write in each of them', () => {
    expect([...BOARD_AI_LOCALES].sort()).toEqual([...languages].sort());
  });
});
