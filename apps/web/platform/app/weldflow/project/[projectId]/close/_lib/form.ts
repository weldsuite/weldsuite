/**
 * Form plumbing shared by the close and templates screens: the Zod error map
 * that puts the shared schemas' failures in the user's language, and the
 * lesson form schema (the shared request schema's own field rules).
 */

import { z } from 'zod';
import { createLessonSchema } from '@weldsuite/app-api-client/schemas/project-closing';
import type { ClosingCopy, Format } from './close';

export type ValidationCopy = ClosingCopy['shared']['validation'];

/**
 * Turns Zod's issues into messages: the shared schemas carry none of their
 * own. An issue not handled here keeps Zod's message (the map returns nothing).
 */
export function closingErrorMap(copy: ValidationCopy, format: Format): z.ZodErrorMap {
  return (issue) => {
    switch (issue.code) {
      case 'invalid_type':
        return issue.input === undefined || issue.input === null ? copy.required : copy.invalidValue;
      case 'too_small':
        return issue.origin === 'string' ? copy.required : copy.invalidValue;
      case 'too_big':
        return issue.origin === 'string' ? format(copy.tooLong, { max: String(issue.maximum) }) : copy.invalidValue;
      case 'invalid_value':
        return copy.required;
      case 'custom': {
        const code = (issue.params as { code?: keyof ValidationCopy } | undefined)?.code;
        return code ? copy[code] : undefined;
      }
      default:
        return undefined;
    }
  };
}

/** The `schemaOptions` of `zodResolver`: Zod's parse context with the error map. */
export function closingResolverOptions(copy: ValidationCopy, format: Format) {
  return { error: closingErrorMap(copy, format) };
}

const lessonShape = createLessonSchema.shape;

/** The fields of a lesson as the form holds them. */
export const lessonFormSchema = z.object({
  category: lessonShape.category,
  text: lessonShape.text,
});
export type LessonFormValues = z.infer<typeof lessonFormSchema>;
