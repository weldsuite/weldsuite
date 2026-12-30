/**
 * Generates rust/crates/books-domain/data/jurisdictions.json: the data of the
 * jurisdiction adapters of @weldsuite/books-domain, which the Rust backend
 * reads instead of re-typing it: the summaries, the settings, and the chart
 * of accounts and standard tax rates an entity is seeded with.
 *
 *   pnpm --filter @weldsuite/books-domain exec tsx ../../../rust/crates/books-domain/tools/export.mts
 *
 * The country catalogs (`nl`, `us`, `br`, `in`, `ibanLengths`) are kept as
 * they are in the file. Commit the output; regenerate when an adapter changes.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAdapter, listJurisdictions } from '../../../../packages/domains/books/src/jurisdictions/registry';
import type { ChartOfAccountsTemplateOptions } from '../../../../packages/domains/books/src/jurisdictions/types';

const target = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'jurisdictions.json');
const current = JSON.parse(readFileSync(target, 'utf8'));

interface Table {
  templates: unknown[][];
  byKey: Record<string, number>;
}

/** The languages other than its default one a country's names come in: the key of a table is `fr|` for French. */
const LANGUAGES: Record<string, string[]> = { BE: ['fr'] };

/** The kinds a country's template varies on, as `type|classification` (see `kind_key` in jurisdictions/mod.rs). */
function kindsOf(code: string, table: Table | undefined): Array<[string, ChartOfAccountsTemplateOptions]> {
  const kinds = Object.keys(table?.byKey ?? { '|': 0 }).filter((key) => !LANGUAGES[code]?.includes(key.split('|')[0]));
  return [
    ...kinds.map((key): [string, ChartOfAccountsTemplateOptions] => {
      const [entityType, taxClassification] = key.split('|');
      return [key, { entityType: entityType || null, taxClassification: taxClassification || null }];
    }),
    ...(LANGUAGES[code] ?? []).map((language): [string, ChartOfAccountsTemplateOptions] => [
      `${language}|`,
      { locale: `${language}-${code}` },
    ]),
  ];
}

/** Equal templates are stored once. */
function tableOf(code: string, old: Table | undefined, build: (opts: ChartOfAccountsTemplateOptions) => unknown[]): Table {
  const table: Table = { templates: [], byKey: {} };
  const seen = new Map<string, number>();
  for (const [key, opts] of kindsOf(code, old)) {
    const template = build(opts);
    const text = JSON.stringify(template);
    if (!seen.has(text)) seen.set(text, table.templates.push(template) - 1);
    table.byKey[key] = seen.get(text)!;
  }
  return table;
}

const summaries = listJurisdictions();
const byCode = <T,>(build: (code: string) => T) => Object.fromEntries(summaries.map(({ code }) => [code, build(code)]));

const out = {
  ...current,
  summaries,
  adapters: byCode((code) => {
    const adapter = getAdapter(code);
    return {
      code,
      name: adapter.name,
      defaultLocale: adapter.defaultLocale,
      defaultCurrency: adapter.defaultCurrency,
      purchaseTax: adapter.purchaseTax,
      badDebtVatRelief: adapter.badDebtVatRelief ?? false,
      defaultPadding: adapter.getInvoiceRequirements(adapter.defaultLocale).defaultPadding,
    };
  }),
  charts: byCode((code) =>
    tableOf(code, current.charts[code], (opts) => getAdapter(code).getChartOfAccountsTemplate(opts)),
  ),
  taxCategories: byCode((code) =>
    tableOf(code, current.taxCategories[code], (opts) => getAdapter(code).getStandardTaxCategories(opts)),
  ),
};

writeFileSync(target, `${JSON.stringify(out, null, 1)}\n`);
console.log(`wrote ${target}`);
