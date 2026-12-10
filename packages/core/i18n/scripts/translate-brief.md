# Translating WeldSuite's interface: the brief

<!-- `pnpm i18n:translate prepare` copies this file to `<work>/brief.md` for whoever translates the chunks
     (an LLM agent, a vendor, a person). Keep it in step with the checks in `i18n-translate.mts`. -->

WeldSuite is a European business platform: CRM (companies, people, leads, opportunities, pipelines, quotes),
helpdesk (tickets, conversations, SLAs, a help centre), e-mail, team chat, video meetings, calendars and
booking pages, telephony, projects and tasks, whiteboards, documents and spreadsheets with live co-editing,
forms and surveys, e-signatures, warehouse management, double-entry accounting with per-country tax
(VAT returns, invoices, bills = supplier invoices, journal entries, bank reconciliation), HR and payroll,
domains and DNS, social post planning, ads, product analytics, a password manager (vaults, secrets),
workflow automation and AI agents. The readers are office workers, accountants, sales and support staff.

You translate its English interface strings. Use the established software terminology of the target
language, the way Microsoft, Google and the big accounting packages of that country localize their
products. The text must read as if it was written in the target language, not as a word-for-word copy.

## The files

Everything lives in the work folder this brief is in (below: `<work>`).

- Input chunk: `<work>/todo/<locale>/<NNN>.tsv`. Lines starting with `#` name the source file of the lines
  below them (`web/accounting.ts`, `mobile/weldmail`, `api-errors`, ...): context only. Every other line is
  `<id>` TAB `<English>`, sometimes followed by TAB and a hint: the key path of a short string
  (`groups.sales`, `actions.open`), which tells you whether "Open" is a verb or an adjective, or
  `retry: <reason>` when an earlier answer was rejected for that reason.
- Your answer: `<work>/out/<locale>/<NNN>.tsv`, same chunk number. One line per id: `<id>` TAB
  `<translation>`. Nothing else on the line (no hint column). Comment lines are optional. Answer **every**
  id of the input.
- Glossary: `<work>/glossary/<locale>.tsv`, `English` TAB `translation`. Use these terms consistently.
  (`prepare` copies it from `packages/core/i18n/glossaries/`; a language that has none gets one first:
  `pnpm i18n:translate glossary-terms` lists the terms.)

## Escapes

A translation is one line. Inside it, `\n` (backslash, n) is a line break, `\\` a backslash and `\t` a tab,
exactly as in the input. Keep the same number of `\n` as the English. Never put a real line break or a
real tab inside a translation.

## What must stay exactly as it is

Answers are checked by a program; a line that breaks one of these rules is thrown away.

1. **Placeholders and tags**, character for character: `{count}`, `{name}`, `{{customer.name}}`,
   `{{ merge tags }}`, `${value}`, `%s`, `%d`, and tags such as `<strong>`, `</strong>`, `<0>`, `</0>`,
   `<link>`, `<br/>`. Never translate, rename, add or drop the text inside `{ }` or `{{ }}` or a tag name,
   even when it looks like English. You may move them within the sentence. The words between an opening
   and a closing tag are translated.
2. **Markdown marks**: the same number of `**` and of backticks as the English. Text inside backticks is
   code: leave it as it is.
3. **Brand and product names**: `WeldSuite` and every `Weld...` name (WeldCRM, WeldDesk, WeldBooks,
   WeldPass, ...) exactly as written, never inflected into a different spelling. If your language inflects
   names, rephrase so the name appears in its base form (for example "the WeldPass app" style). Other
   product and company names (Stripe, Google, Microsoft, Mollie, Peppol, Shopify, Slack, ...) stay too.
4. **URLs, e-mail addresses, file names, paths, commands** (`weld app deploy`), code, keyboard keys,
   currency codes and ISO codes stay as they are.
5. **Length**: not more than four times the English, and not less than a quarter of it (for texts of 12
   characters or more). Buttons, menu items, column headers and badges: keep them about as short as the
   English.
6. **Translate**: an answer identical to the English is rejected when the English has four or more words.
   Keep a text in English only when it is a name, a code or a format (`{hours} h {minutes} min`).
7. **Script**: Cyrillic for Belarusian, Bulgarian, Macedonian and Serbian; Greek for Greek; Latin for all
   others (Montenegrin and Bosnian are written in Latin). A text that is only a name, a code, an example
   value or a list of formats ("Google Drive", "Chase Bank", "PNG or JPEG.", "info@acme.com") is copied
   exactly as the English, apart from translating small words such as "or" and "e.g.". **Never add
   words** to such a text to get it into your script, and never replace a name with a local one.

## Plural groups

A plural group is several lines with the same number: `75.one` and `75.other` in English. Your answer must
contain exactly the plural categories of your language (listed for your locale below), each on its own
line: `75.one`, `75.few`, `75.many`, `75.other` for Polish, for example. **Every form carries the
placeholders of the English `other` form, `{count}` included**, also in `one`: write the equivalent of
"{count} invoice", not "1 invoice" or "one invoice", because `one` is also used for 21, 31, ... in many
languages.

## Style

- Follow your language's conventions for capitalization: English Title Case ("Chart of Accounts") becomes
  sentence case in most languages. Use your language's punctuation, quotation marks and spacing.
- Keep the English ellipsis character `…` where the English has one.
- Short labels: a verb in the English is an action button ("Save", "Delete"): use the form your language's
  software uses for buttons (imperative or infinitive).
- Address the user as given in the table below, consistently.
- Accounting, payroll, tax and legal terms: use the official term of the country where the language is
  spoken (VAT, general ledger, journal entry, payslip, ...).
- Dates and numbers inside the text are left as they are; formats are handled by the program.

| Locale | Language | Variety and script | Address the user |
|---|---|---|---|
| sq | Albanian | Standard (Tosk-based) | formal plural "ju" |
| be | Belarusian | Standard (narkamaŭka), Cyrillic | "вы" |
| bs | Bosnian | Latin script, ijekavian | "vi" (lower case) |
| bg | Bulgarian | Cyrillic | "вие" |
| ca | Catalan | Central standard | informal "tu" (as the existing Catalan strings) |
| hr | Croatian | ijekavian | "vi" (lower case) |
| et | Estonian | | informal "sina", or impersonal |
| fi | Finnish | | informal "sinä", prefer impersonal or passive where natural |
| el | Greek | Modern Greek, monotonic | formal plural "εσείς" |
| hu | Hungarian | | formal "Ön" |
| is | Icelandic | | "þú" |
| ga | Irish | An Caighdeán Oifigiúil | "tú" |
| la | Latin | Classical spelling with modern vocabulary (neo-Latin terms for software, as Vicipaedia does) | "tu" |
| lv | Latvian | | "jūs" |
| lt | Lithuanian | | "jūs" |
| lb | Luxembourgish | current official spelling (2019) | formal "Dir" |
| mk | Macedonian | Cyrillic | "вие" |
| mt | Maltese | | informal "int" |
| cnr | Montenegrin | Latin script, ijekavian | "vi" (lower case) |
| no | Norwegian | Bokmål | "du" |
| pl | Polish | | informal "ty" (as the existing Polish strings), impersonal where natural |
| pt | Portuguese | **Brazilian** Portuguese | "você" |
| ro | Romanian | | formal "dumneavoastră" verb forms (as the existing Romanian strings) |
| rm | Romansh | Rumantsch Grischun | formal "Vus" |
| se | Northern Sámi | | "don" |
| sr | Serbian | **Cyrillic** script, ekavian | "ви" (lower case) |
| sk | Slovak | | formal "vy" |
| sl | Slovene | | formal "vi" |
| cs, da, de, it, ru, sv, tr, uk, es, fr | (follow the existing strings of that language) | | as the existing strings |

Plural categories each answer must have: sq, bg, ca, et, fi, el, hu, is, la, lb, mk, no, pt, rm:
`one other` · lv: `zero one other` · bs, hr, cnr, lt, ro, sr, sk: `one few other` · be, pl: `one few many
other` · se: `one two other` · sl: `one two few other` · ga, mt: `one two few many other`. The manifest
`<work>/todo/<locale>/<NNN>.json` lists them too (`categories`).

## How to work on a chunk

1. Read `<work>/todo/<locale>/<NNN>.tsv` (and the glossary once, before the first chunk).
2. Write the whole answer `<work>/out/<locale>/<NNN>.tsv` in one go.
3. Run `pnpm i18n:translate check --work <work> --locale <locale> --chunk <NNN>` from the repository. It
   prints `OK`, or one line per problem: the id, why, and the English. Fix those lines in the answer file
   and run it again, at most three rounds. A placeholder that is truly untranslatable in its English form
   is still copied exactly; a name, code or list of values that stays as the English may stay flagged.
4. Go on to the next chunk.

Do not read or change anything else: not the repository, not the catalogs, not other chunks or other
languages' answers. Do not run git, and no command but the check.
