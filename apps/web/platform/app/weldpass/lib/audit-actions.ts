/**
 * The project audit trail stores action codes ("secret.created"). These are the
 * ones the backend writes; each has a readable sentence in
 * `weldpass.audit.actions.<group>.<verb>`.
 */
const KNOWN_PROJECT_AUDIT_ACTIONS = new Set([
  'project.created',
  'project.updated',
  'project.deleted',
  'environment.created',
  'environment.updated',
  'environment.deleted',
  'secret.created',
  'secret.updated',
  'secret.deleted',
  'secret.restored',
  'secret.revealed',
  'secret.exported',
  'secrets.imported',
  'credential.created',
  'credential.updated',
  'credential.deleted',
  'credential.verified',
  'sync_target.created',
  'sync_target.updated',
  'sync_target.deleted',
  'sync.pushed',
  'sync.failed',
]);

/** The translation key of an action's sentence, or null for a code this UI does not know. */
export function projectAuditActionKey(action: string): string | null {
  return KNOWN_PROJECT_AUDIT_ACTIONS.has(action) ? `weldpass.audit.actions.${action}` : null;
}

/** The raw code made readable when there is no translation: "secret.created" becomes "secret created". */
export function humanizeAuditAction(action: string): string {
  return action.replace(/[._]/g, ' ');
}
