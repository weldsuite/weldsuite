/**
 * The `{{variables}}` a saved reply can use. One list feeds both the editor's
 * hint and what the inbox composers pass to the server, so they cannot drift:
 * a variable the editor advertises is one the composer fills in.
 *
 * The server (`interpolate` in `rust/modules/desk/src/kb.rs`) leaves a path it
 * does not know as the literal `{{placeholder}}`, so a value that is not known
 * must be left out, never sent as an empty string (that would blank it).
 */
export const SAVED_REPLY_VARIABLES = [
  'customer.name',
  'customer.firstName',
  'customer.email',
  'agent.name',
  'agent.firstName',
  'conversation.id',
  'conversation.number',
] as const;

/** The variables as shown in the editor: `{{customer.name}}, {{customer.email}}, …`. */
export function savedReplyVariableHint(): string {
  return SAVED_REPLY_VARIABLES.map((path) => `{{${path}}}`).join(', ');
}

export interface SavedReplyContext {
  /** The contact's first and last name, when known. */
  customerFirstName?: string | null;
  customerLastName?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  agentName?: string | null;
  agentFirstName?: string | null;
  conversationId?: string | null;
  conversationNumber?: string | number | null;
}

function firstWord(name: string | null | undefined): string {
  return name?.trim().split(/\s+/)[0] ?? '';
}

/** The part of an email address before the @, e.g. `e2e-visitor` for `e2e-visitor@example.com`. */
function emailLocalPart(email: string | null | undefined): string {
  return email?.trim().split('@')[0]?.trim() ?? '';
}

/**
 * The customer's display name: first and last name (trimmed) when the contact
 * has them, else the conversation's own name, else the email's local part, so
 * `{{customer.name}}` is never left empty or literal when the email is known.
 */
export function resolveCustomerName(context: SavedReplyContext): string {
  const full = [context.customerFirstName, context.customerLastName]
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .join(' ');
  return full || context.customerName?.trim() || emailLocalPart(context.customerEmail);
}

/**
 * The nested variables object for `POST /canned-responses/:id/use`. Only values
 * that are known and non-empty are present, so a visitor chat without a name
 * keeps `{{customer.name}}` in the text for the agent to fill in.
 */
export function buildSavedReplyVariables(context: SavedReplyContext): Record<string, unknown> {
  const customerName = resolveCustomerName(context);
  const flat: Record<(typeof SAVED_REPLY_VARIABLES)[number], string> = {
    'customer.name': customerName,
    'customer.firstName': context.customerFirstName?.trim() || firstWord(customerName),
    'customer.email': context.customerEmail?.trim() ?? '',
    'agent.name': context.agentName?.trim() ?? '',
    'agent.firstName': context.agentFirstName?.trim() || firstWord(context.agentName),
    'conversation.id': context.conversationId ?? '',
    'conversation.number':
      context.conversationNumber === null || context.conversationNumber === undefined
        ? ''
        : String(context.conversationNumber),
  };
  const out: Record<string, Record<string, string>> = {};
  for (const [path, value] of Object.entries(flat)) {
    if (!value) continue;
    const [group, key] = path.split('.') as [string, string];
    const fields = out[group] ?? {};
    fields[key] = value;
    out[group] = fields;
  }
  return out;
}

/** The `{{placeholders}}` still in `text` (each once, in order of appearance). */
export function remainingPlaceholders(text: string): string[] {
  return [...new Set(text.match(/\{\{[^{}]+\}\}/g) ?? [])];
}
