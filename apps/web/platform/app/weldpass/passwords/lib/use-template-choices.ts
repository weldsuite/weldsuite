/**
 * The item templates a person can start from (ADR PASS-012): the built-in
 * ones, named in the UI language, then the workspace's own.
 */

import {
  templateChoices,
  type BuiltinTemplateText,
  type TemplateChoice,
} from '@weldsuite/app-api-client/schemas/weldpass-templates';
import type { WeldPassTemplate } from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { useWeldPassTemplates } from '@/hooks/queries/use-weldpass-passwords-queries';
import { usePasswordsT } from './use-passwords-t';

const NO_TEMPLATES: WeldPassTemplate[] = [];

/** How the web names the built-in templates and labels their fields. */
export function useBuiltinTemplateText(): BuiltinTemplateText {
  const tp = usePasswordsT();
  return {
    name: (templateId) => tp(`builtInTemplates.${templateId}.name`),
    label: (templateId, fieldId) => tp(`builtInTemplates.${templateId}.fields.${fieldId}`),
  };
}

export function useTemplateChoices(enabled = true): {
  choices: TemplateChoice[];
  /** The workspace's own templates; empty until loaded, or when loading failed. */
  workspace: WeldPassTemplate[];
} {
  const text = useBuiltinTemplateText();
  const query = useWeldPassTemplates(enabled);
  const workspace = query.data ?? NO_TEMPLATES;
  return { choices: templateChoices(text, workspace), workspace };
}
