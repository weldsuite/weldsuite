/**
 * Ciphertext columns that never leave the server, not even as ciphertext.
 *
 * TINs, SSNs, bank account numbers and provider credentials are stored as
 * AES-GCM blobs. The blob is useless without the key, but it is still the
 * thing an attacker would exfiltrate, and "encrypted" stops being a defence
 * the moment a list endpoint, an entity event, a search document, an MCP tool
 * result or an AI prompt carries it. So these columns are read only by the
 * code that decrypts them (the reveal route, the 1099 export, the bank-feed
 * sync) and are stripped from everything else.
 *
 * Dependency-free on purpose: external-api, every module worker, the
 * entity-events publisher and the MCP server all import this one file.
 *
 *   - `omitSensitive` / `omitSensitiveRows` strip a row (or a Drizzle column
 *     map from `getTableColumns`, to build a `select(...)` column list).
 *   - `selectableColumns` is the same for generic code that only knows a table
 *     by its SQL name (a CRUD factory, a workflow action).
 *   - `scrubSensitiveKeys` strips the same keys, by name, from an arbitrary
 *     payload (entity-event data, search documents, log fields).
 *
 * Keys are the Drizzle property names (camelCase), tables are keyed by their
 * SQL name, so the map reads like the schema.
 */

export const SENSITIVE_COLUMNS = {
  /** TIN + vendor ACH account number, AES-GCM blob of `{ tin?, achAccountNumber? }`. */
  parties: ['sensitiveEncrypted'],
  /** The owner's SSN (sole proprietor), the customer's own sales tax engine credentials and the BR fiscal provider token. */
  entities: ['ssnEncrypted', 'salesTaxCredentialsEncrypted', 'fiscalCredentialsEncrypted'],
  /** The same three on WeldBooks' settings of the entity, which mirror the `entities` columns until release 2 drops those. */
  accounting_entity_settings: ['ssnEncrypted', 'salesTaxCredentialsEncrypted', 'fiscalCredentialsEncrypted'],
  /** Full bank account number; only `accountNumberLast4` is shown. */
  bank_accounts: ['accountNumberEncrypted'],
  /** Bank feed provider access token(s). */
  bank_connections: ['credentialsEncrypted'],
  /** Payroll provider access token. */
  payroll_connections: ['credentialsEncrypted'],
  /** Recipient TIN of a filed 1099 line; only the 1099 file export reads it. */
  form_1099_filing_lines: ['recipientTinEncrypted'],
  /** HR employee sensitive blob (bank, national id, ...); hr-api reveals it behind `employees:sensitive`. */
  hr_employees: ['sensitiveEncrypted'],
  /** The payroll employer's bank details (deprecated, replaced by `bank_account_id`); only payroll decrypts them. */
  hr_payroll_employers: ['bankEncrypted'],
  /**
   * OAuth/IMAP/SMTP credentials and provider secrets a mail account holds.
   * mail-api's own routes (`publicAccountColumns`,
   * apps/workers/mail-api/src/services/mail/accounts.ts) and the public/MCP
   * view (`packages/domains/mail/src/accounts.ts`'s `PUBLIC_COLUMNS`) already
   * exclude these by hand; listed here too so a generic, by-name column
   * selector (a workflow's record actions) gets the same guarantee without a
   * fourth hand-written list to keep in sync.
   */
  mail_accounts: ['accessToken', 'refreshToken', 'apiKey', 'passwordHash', 'providerConfig'],
  /** WeldReach mailbox SMTP/IMAP logins from Mailpool; only the send path and the reply sender decrypt them. */
  reach_mailboxes: ['smtpCredentials', 'imapCredentials'],
  /** The same logins sealed for the warmup network (master DB, WELDREACH_WARMUP_KEY). */
  reach_warmup_mailboxes: ['smtpCredentials', 'imapCredentials'],
  /** The SIEM collector's token (Splunk HEC token, or the auth header value); only the stream delivery decrypts it. */
  audit_log_streams: ['tokenEncrypted'],
  /** A workspace's own AI provider key (AI_KEYS_ENCRYPTION_KEY); only the Rust backend decrypts it, to call the provider. */
  ai_provider_keys: ['ciphertext'],
  /** WeldPanel alert and scheduled-report Slack webhook URLs; only panel-api's delivery service decrypts them. */
  panel_alerts: ['slackWebhookCiphertext'],
  panel_subscriptions: ['slackWebhookCiphertext'],
  /** The secret access key of a WeldPanel raw export's bucket; only panel-api's export runner decrypts it. */
  panel_exports: ['secretCiphertext'],
  /** The client secret of the customer's own app registration (Intune); only the device import decrypts it. */
  asset_sources: ['secretEncrypted'],
  /** The workspace's Mollie OAuth tokens (or the manual API key fallback); only the commerce payment adapter decrypts them. */
  commerce_payment_connections: ['accessTokenEncrypted', 'refreshTokenEncrypted', 'apiKeyEncrypted'],
} as const satisfies Record<string, readonly string[]>;

export type SensitiveTableName = keyof typeof SENSITIVE_COLUMNS;

/** The sensitive property names of one table. */
export type SensitiveKeysOf<T extends SensitiveTableName> = (typeof SENSITIVE_COLUMNS)[T][number];

/** `R` without the sensitive properties of table `T`. */
export type WithoutSensitive<T extends SensitiveTableName, R> = Omit<R, SensitiveKeysOf<T>>;

/** Every sensitive property name across all tables, for key-based scrubbing. */
export const ALL_SENSITIVE_KEYS: ReadonlySet<string> = new Set(
  Object.values(SENSITIVE_COLUMNS).flat(),
);

/** The sensitive property names of `table`. */
export function sensitiveColumnsOf<T extends SensitiveTableName>(
  table: T,
): readonly SensitiveKeysOf<T>[] {
  return SENSITIVE_COLUMNS[table] as readonly SensitiveKeysOf<T>[];
}

/**
 * Copy of `row` without the sensitive columns of `table`.
 *
 * Works on a loaded row and on a Drizzle column map alike:
 *
 *   omitSensitive('entities', row)
 *   db.select(omitSensitive('parties', getTableColumns(schema.parties))).from(schema.parties)
 *   db.update(t).set(...).returning(omitSensitive('bank_accounts', getTableColumns(t)))
 */
export function omitSensitive<T extends SensitiveTableName, R extends object>(
  table: T,
  row: R,
): WithoutSensitive<T, R> {
  const copy = { ...row } as Record<string, unknown>;
  for (const key of SENSITIVE_COLUMNS[table]) delete copy[key];
  return copy as WithoutSensitive<T, R>;
}

/** `omitSensitive` over a list. */
export function omitSensitiveRows<T extends SensitiveTableName, R extends object>(
  table: T,
  rows: readonly R[],
): WithoutSensitive<T, R>[] {
  return rows.map((row) => omitSensitive(table, row));
}

/**
 * Column map for a generic `db.select(map)` / `.returning(map)` over a table
 * known only by its SQL name: `columns` (Drizzle's `getTableColumns(table)`)
 * without the table's ciphertext columns and any `extraOmit` property names.
 * `undefined` when there is nothing to leave out, which `db.select(undefined)`
 * and `.returning(undefined)` treat as "all columns".
 *
 *   const columns = selectableColumns(getTableName(table), getTableColumns(table));
 *   db.select(columns).from(table)
 */
export function selectableColumns(
  tableName: string,
  columns: Record<string, unknown>,
  extraOmit: readonly string[] = [],
): Record<string, unknown> | undefined {
  const sensitive = (SENSITIVE_COLUMNS as Record<string, readonly string[]>)[tableName] ?? [];
  if (sensitive.length === 0 && extraOmit.length === 0) return undefined;
  const drop = new Set<string>([...sensitive, ...extraOmit]);
  return Object.fromEntries(Object.entries(columns).filter(([key]) => !drop.has(key)));
}

/** Deeper than any row, event payload or search document nests; also bounds a cyclic value. */
const MAX_SCRUB_DEPTH = 24;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function scrub(value: unknown, depth: number): unknown {
  if (depth > MAX_SCRUB_DEPTH) return value;

  if (Array.isArray(value)) {
    let out: unknown[] | undefined;
    for (let i = 0; i < value.length; i++) {
      const next = scrub(value[i], depth + 1);
      if (next !== value[i]) {
        out ??= value.slice();
        out[i] = next;
      }
    }
    return out ?? value;
  }

  if (!isPlainObject(value)) return value;

  let out: Record<string, unknown> | undefined;
  for (const key of Object.keys(value)) {
    if (ALL_SENSITIVE_KEYS.has(key)) {
      out ??= { ...value };
      delete out[key];
      continue;
    }
    const next = scrub(value[key], depth + 1);
    if (next !== value[key]) {
      out ??= { ...value };
      out[key] = next;
    }
  }
  return out ?? value;
}

/**
 * `value` with every sensitive key, at any depth, removed. Matches by property
 * name, so it also catches a row nested in a payload (an invoice that carries
 * its party, an event whose `changes` mention the column). Returns the input
 * itself when there is nothing to strip, and never mutates it.
 */
export function scrubSensitiveKeys<T>(value: T): T {
  return scrub(value, 0) as T;
}
