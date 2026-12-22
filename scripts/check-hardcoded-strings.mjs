#!/usr/bin/env node
/**
 * Fails when a web frontend gains user-visible English that bypasses
 * `@weldsuite/i18n`: JSX text, visible JSX attributes (placeholder, title,
 * aria-label, label, …), label/title/description/message keys in object
 * literals, toast/alert/confirm calls and Zod messages.
 *
 *   pnpm check:i18n-strings            check
 *   pnpm check:i18n-strings --update   rewrite the allowlist from what is found now
 *   pnpm check:i18n-strings --list     print every finding, allowed or not
 *
 * Text that is not a translation (a brand, a font or language name, a format
 * sample) either goes in `scripts/hardcoded-strings-allowlist.json` (matched on
 * file and text, not line) or gets an `i18n-ignore` comment on its line or the
 * line above; a file that is not UI copy at all (a library's English defaults,
 * the text of an official form) starts with `// i18n-ignore-file: <why>`.
 * Tests, stories, fixtures, locale files and scripts are skipped.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWLIST = path.join(ROOT, 'scripts', 'hardcoded-strings-allowlist.json');

/** The frontends whose UI goes through `@weldsuite/i18n` or a dictionary of their own. */
const DIRS = [
  'apps/web/platform',
  'apps/web/admin',
  'apps/web/helpdesk-widget',
  'apps/web/sign-portal',
  'apps/web/forms-portal',
  'apps/web/pay-portal',
  'apps/web/bound-portal',
  'apps/web/meet-portal',
  'apps/web/booking-portal',
  'apps/web/storefront',
  'apps/web/developer',
  'apps/web/partner',
  'apps/web/weldpass-extension',
  'packages/design/ui',
  'packages/design/weldmeet-ui',
  'packages/design/storefront-theme',
  'packages/design/forms-renderer',
];

const words = (list) => new Set(list.split(/\s+/).filter(Boolean));

const SKIP_DIRS = words(`
  node_modules dist build .next .output .turbo .tanstack coverage public __tests__ __mocks__ test tests e2e ct
  fixtures mocks stories locales i18n scripts dev sample-data demo
`);
// Tests, stories, generated files (routeTree.gen.ts too), test helpers and i18n files.
const SKIP_FILES = [
  /\.(test|spec|stories|d)\.tsx?$/,
  /\.gen\.tsx?$/,
  /test-(fixtures|utils|support)|-test-mock/,
  /[-.]fixtures\.tsx?$/,
  /(^|[-_.])i18n\.ts$/,
];

// JSX attributes whose value is seen or heard.
const VISIBLE_ATTRS = words(`
  placeholder title label aria-label aria-description aria-valuetext alt description tooltip hint heading
  subtitle caption helperText helpText emptyMessage emptyText emptyTitle emptyDescription errorMessage
  confirmText confirmLabel cancelText cancelLabel actionLabel buttonText buttonLabel submitLabel submitText
  loadingText text message header footer summary content tagline badge noResultsText searchPlaceholder
  triggerLabel srLabel okText primaryLabel secondaryLabel ctaLabel ctaText nextLabel backLabel closeLabel
  saveLabel deleteLabel
`);
// Too often an identifier or data: only prose (a capital and a space) counts.
const NOISY_ATTRS = words('content text badge');
// Object keys whose string value ends up on screen.
const VISIBLE_KEYS = words(`
  label title placeholder description tooltip hint heading subtitle caption helperText helpText emptyMessage
  emptyText emptyTitle emptyDescription errorMessage confirmText confirmLabel cancelText cancelLabel
  actionLabel buttonText buttonLabel submitLabel message header headerName summary tagline displayName
  shortLabel longLabel ariaLabel body subject question answer cta ctaLabel loadingText successMessage
  errorTitle successTitle groupLabel sectionTitle pageTitle required_error invalid_type_error
`);
// Calls whose first two arguments are shown to the user.
const VISIBLE_CALLS = words(`
  toast toast.success toast.error toast.info toast.warning toast.message toast.loading alert confirm prompt
  window.alert window.confirm window.prompt setError setErrorMessage setMessage setStatusMessage
`);
// Zod checks whose string argument is the error message.
const ZOD_METHODS = words(`
  min max length email url uuid regex refine nonempty positive negative nonnegative int startsWith endsWith
  includes datetime date gte lte gt lt multipleOf
`);

const BRANDS = words(`
  WeldSuite WeldID Zitadel Mollie Stripe GitHub GitLab Bitbucket Google Microsoft Outlook Gmail Slack Shopify
  WooCommerce LinkedIn Facebook Instagram X Twitter TikTok YouTube Mistral OpenAI Anthropic Claude LiveKit
  Twilio Peppol PDF CSV XLSX JSON XML API URL ID IBAN BIC VAT SKU EAN UTC OK AI MCP SSO SAML OIDC DNS SMTP
  IMAP HTML CSS JS iOS Android macOS Windows Linux
`);
const isBrand = (word) => BRANDS.has(word) || /^Weld[A-Z]\w*$/.test(word);

// Tailwind classes: lower-case tokens, one of them a utility prefix.
const isClassList = (t) =>
  /^[a-z0-9:[\]\-/.%!_]+(\s+[a-z0-9:[\]\-/.%!_]+)+$/.test(t) &&
  /(^|\s)(flex|grid|text-|bg-|p-|px-|py-|m-|mx-|my-|w-|h-|gap-|rounded|border|items-|justify-)/.test(t);

/** Text that is code, data or a name rather than a sentence for people. */
const NOT_PROSE = [
  (t) => /^&[a-z]+;$/.test(t), // an HTML entity
  (t) => /@keyframes|\{\s*(opacity|transform|display)\s*:/.test(t), // CSS
  (t) => /^(https?:|mailto:|tel:|\/|\.\/|#|@|\{\{|data:|var\(|rgba?\(|calc\()/.test(t), // a URL, path or CSS value
  (t) => /^[\w.+-]+@[\w-]+\.[\w.]+$/.test(t), // an email address
  (t) => /^[a-z0-9]+([-_.:/][a-z0-9]+)+$/.test(t), // a slug, key or path
  (t) => /^[a-z]+([A-Z][a-z0-9]*)+$/.test(t), // camelCase
  (t) => /^[A-Z0-9_]{2,}$/.test(t) && t.length <= 5, // a short code
  (t) => /^[A-Z][A-Z0-9_]+$/.test(t) && t.includes('_'), // a CONSTANT_NAME
  (t) => /^(yyyy|dd|MM|HH|hh|mm|ss|EEE|MMM|d MMM|p|PP|PPP)/.test(t) && !/\s[a-z]{4,}/.test(t), // a date format
  (t) => /^[\d\s.,:%+\-–—()/×x*]+[a-zA-Z]{0,3}$/.test(t), // a number or a measure
  (t) => t.split(/\s+/).every((w) => isBrand(w.replace(/[.,:;!?()]/g, ''))), // only names
  isClassList,
];

function isProse(raw, strict) {
  const t = raw.replace(/\s+/g, ' ').trim();
  if (t.length < 2 || !/[A-Za-z]{2,}/.test(t.replaceAll('{}', ' '))) return false;
  if (NOT_PROSE.some((test) => test(t))) return false;
  return !(strict && /^[a-z][a-z0-9]*$/.test(t));
}

/** Prose that reads as a sentence or a capitalised label, not a lone identifier. */
const isLooseProse = (s) => isProse(s, false);
const isSentence = (s) => isProse(s, true) && /\s/.test(s.trim());
const isLabel = (s) => isProse(s, true) && (/^[A-Z]/.test(s) || /\s/.test(s.trim()));
const isAttrProse = (name, s) => {
  if (!NOISY_ATTRS.has(name)) return isProse(s, true);
  return isSentence(s) && /^[A-Z]/.test(s.trim());
};

function literal(n) {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) return [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' {} ');
  return null;
}

const SHOWS_RIGHT = new Set([
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
]);

/** String literals an expression can evaluate to for display: 'a', c ? 'a' : 'b', x ?? 'a', 'a' + x. */
function shown(n, out = []) {
  if (!n) return out;
  if (ts.isParenthesizedExpression(n)) return shown(n.expression, out);
  const s = literal(n);
  if (s != null) {
    out.push([n, s]);
  } else if (ts.isConditionalExpression(n)) {
    shown(n.whenTrue, out);
    shown(n.whenFalse, out);
  } else if (ts.isBinaryExpression(n) && SHOWS_RIGHT.has(n.operatorToken.kind)) {
    shown(n.right, out);
  } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    shown(n.left, out);
    shown(n.right, out);
  }
  return out;
}

/** The values a JSX attribute shows: `"a"` or the literals of `{expr}`. */
function attrValues(init) {
  if (ts.isStringLiteral(init)) return [[init, init.text]];
  if (ts.isJsxExpression(init)) return shown(init.expression);
  return [];
}

function callee(expr) {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) {
    const left = callee(expr.expression);
    return left ? `${left}.${expr.name.text}` : expr.name.text;
  }
  return null;
}

function inPreview(node, sf) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isPropertyAssignment(n) && n.name && /^(PreviewProps|previews?)$/.test(n.name.getText(sf))) return true;
    if (ts.isBinaryExpression(n) && /PreviewProps$/.test(n.left.getText(sf))) return true;
  }
  return false;
}

// One check per kind of node. `report(values, kind, test)` records each
// `[node, text]` of `values` whose text passes `test`.
const CHECKS = new Map([
  [ts.SyntaxKind.JsxText, (node, report) => report([[node, node.text]], 'jsx-text', isLooseProse)],
  [
    ts.SyntaxKind.JsxExpression,
    (node, report) => {
      // A child of an element: `<p>{cond ? 'a' : 'b'}</p>`, not an attribute value.
      const parent = node.parent;
      if (node.expression && parent && (ts.isJsxElement(parent) || ts.isJsxFragment(parent))) {
        report(shown(node.expression), 'jsx-expr', isLooseProse);
      }
    },
  ],
  [
    ts.SyntaxKind.JsxAttribute,
    (node, report, sf) => {
      const name = node.name.getText(sf);
      if (!VISIBLE_ATTRS.has(name) || !node.initializer) return;
      report(attrValues(node.initializer), `attr:${name}`, (s) => isAttrProse(name, s));
    },
  ],
  [
    ts.SyntaxKind.CallExpression,
    (node, report) => {
      const name = callee(node.expression);
      if (name && VISIBLE_CALLS.has(name)) {
        report(node.arguments.slice(0, 2).flatMap((a) => shown(a)), `call:${name}`, isLooseProse);
      }
      if (ts.isPropertyAccessExpression(node.expression) && ZOD_METHODS.has(node.expression.name.text)) {
        const messages = node.arguments.map((a) => [a, literal(a)]).filter(([, s]) => s != null);
        report(messages, 'zod-message', isSentence);
      }
    },
  ],
  [
    ts.SyntaxKind.PropertyAssignment,
    (node, report) => {
      const key = node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : null;
      if (key && VISIBLE_KEYS.has(key)) report(shown(node.initializer), `key:${key}`, isLabel);
    },
  ],
]);

function scan(file, rel, findings) {
  const src = fs.readFileSync(file, 'utf8');
  // A whole file that is not UI copy (a library's English defaults, a dev-only gallery,
  // the text of an official form) says so near the top: `// i18n-ignore-file: <why>`.
  if (/i18n-ignore-file:\s*\S/.test(src.slice(0, 2000))) return;
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = src.split(/\r?\n/);
  const add = (node, kind, text) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    if (/i18n-ignore/.test(lines[line] ?? '') || /i18n-ignore/.test(lines[line - 1] ?? '')) return;
    if (inPreview(node, sf)) return;
    findings.push({ file: rel, line: line + 1, kind, text: text.replace(/\s+/g, ' ').trim().slice(0, 160) });
  };
  const report = (values, kind, test) => {
    for (const [n, s] of values) if (test(s)) add(n, kind, s);
  };
  const visit = (node) => {
    CHECKS.get(node.kind)?.(node, report, sf);
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

function walk(dir, findings) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(p, findings);
    } else if (/\.tsx?$/.test(e.name) && !SKIP_FILES.some((re) => re.test(e.name))) {
      scan(p, path.relative(ROOT, p).split(path.sep).join('/'), findings);
    }
  }
}

const args = new Set(process.argv.slice(2));
const findings = [];
for (const d of DIRS) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d), findings);

const key = (f) => `${f.file}\u0000${f.text}`;

if (args.has('--update')) {
  const entries = [...new Map(findings.map((f) => [key(f), { file: f.file, text: f.text }])).values()].sort((a, b) =>
    a.file === b.file ? a.text.localeCompare(b.text) : a.file.localeCompare(b.file),
  );
  fs.writeFileSync(ALLOWLIST, `${JSON.stringify(entries, null, 2)}\n`);
  console.log(`Wrote ${entries.length} entries to ${path.relative(ROOT, ALLOWLIST)}.`);
  process.exit(0);
}

const allowed = new Set((fs.existsSync(ALLOWLIST) ? JSON.parse(fs.readFileSync(ALLOWLIST, 'utf8')) : []).map(key));
if (args.has('--list')) {
  for (const f of findings) console.log(`${allowed.has(key(f)) ? 'allowed' : 'NEW    '}  ${f.file}:${f.line}  ${f.kind}  ${JSON.stringify(f.text)}`);
}
const fresh = findings.filter((f) => !allowed.has(key(f)));
const stale = [...allowed].filter((k) => !findings.some((f) => key(f) === k));

if (stale.length) {
  console.log(`${stale.length} allowlist entries no longer match anything; run \`pnpm check:i18n-strings --update\` to drop them.`);
}
if (fresh.length) {
  console.error(`\n${fresh.length} user-visible string(s) bypass @weldsuite/i18n:\n`);
  for (const f of fresh) console.error(`  ${f.file}:${f.line}  ${f.kind}  ${JSON.stringify(f.text)}`);
  console.error(
    '\nPut the text in packages/core/i18n/src/locales/{en,nl} and read it with useI18n() (library packages: their labels provider or props).' +
      '\nNot a translation (a name, a format sample)? Add an `i18n-ignore` comment on the line, or allowlist it with --update.',
  );
  process.exit(1);
}
console.log(`No new hard-coded user-visible strings (${findings.length} allowlisted).`);
