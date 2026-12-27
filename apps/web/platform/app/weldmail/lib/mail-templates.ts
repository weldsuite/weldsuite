/**
 * Email templates in WeldMail: which variables a template uses, what the render
 * call is given for them, and where a rendered template goes in the editor.
 *
 * A template holds `{{variables}}`. The ones a send knows (`first_name`, …)
 * stay in the mail as written, because the server fills them from the
 * recipient's WeldCRM record when the mail goes out. Any other one is asked for
 * when the template is put in a mail.
 */
import type { MailTemplateVariable } from '@weldsuite/app-api-client';
import { SEND_VARIABLES } from './compose-placeholders';
import { SIGNATURE_ATTRIBUTE } from './signature';

// The pattern the server's renderer substitutes (rust/crates/mail-domain/src/variables.rs).
const VARIABLE = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

/** What a template needs for these helpers. */
export interface TemplateContent {
  subject: string;
  htmlContent: string;
  textContent?: string | null;
}

/** The variable names used in `parts`, each once, in the order they appear. */
export function variableNames(...parts: ReadonlyArray<string | null | undefined>): string[] {
  const found = new Set<string>();
  for (const part of parts) {
    for (const match of (part ?? '').matchAll(VARIABLE)) found.add(match[1]);
  }
  return [...found];
}

const usedIn = (template: TemplateContent) =>
  variableNames(template.subject, template.htmlContent, template.textContent);

/** The variables of a template that no send fills: whoever uses the template gives their values. */
export function customVariables(template: TemplateContent): string[] {
  return usedIn(template).filter((name) => !SEND_VARIABLES.has(name));
}

/**
 * The `variables` saved with a template: one per custom variable it uses,
 * keeping the type, default and description a known one already had.
 */
export function templateVariableDefinitions(
  template: TemplateContent,
  known: readonly MailTemplateVariable[] | null | undefined,
): MailTemplateVariable[] {
  return customVariables(template).map(
    (name) => known?.find((variable) => variable.name === name) ?? { name, type: 'text' },
  );
}

/**
 * The values for `POST /mail-templates/{id}/render`. The renderer blanks a
 * variable it gets no value for, so every one without a value is given its own
 * `{{name}}`: a send variable is then filled when the mail goes out, and a
 * custom one left empty is caught by the warning before sending.
 */
export function renderValues(
  template: TemplateContent & { requiredVariables?: readonly string[] | null },
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const names = new Set([...usedIn(template), ...(template.requiredVariables ?? [])]);
  return Object.fromEntries(
    [...names].map((name) => [
      name,
      !SEND_VARIABLES.has(name) && values[name]?.trim() ? values[name].trim() : `{{${name}}}`,
    ]),
  );
}

/** "due_date" → "Due date", for a variable without a description. */
export function variableLabel(name: string): string {
  const words = name.replace(/[_.-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

/**
 * Puts the caret where a template goes in: where it was (`saved`), unless that
 * is outside the editor or in the signature. Then it goes on a new line after
 * what was written, above the signature.
 */
export function placeTemplateCaret(editor: HTMLElement, saved: Range | null): void {
  const signature = editor.querySelector(`[${SIGNATURE_ATTRIBUTE}]`);
  let range = saved;
  if (!range || !editor.contains(range.startContainer) || signature?.contains(range.startContainer)) {
    range = document.createRange();
    if (signature) {
      // A line of its own: a caret right before the signature ends up inside it.
      const previous = signature.previousElementSibling;
      const isEmptyLine = previous?.tagName === 'DIV' && !previous.textContent && !previous.querySelector('img');
      let line = previous;
      if (!line || !isEmptyLine) {
        line = document.createElement('div');
        line.append(document.createElement('br'));
        signature.before(line);
      }
      range.setStart(line, 0);
      range.collapse(true);
    } else {
      range.selectNodeContents(editor);
      range.collapse(false);
    }
  }
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
