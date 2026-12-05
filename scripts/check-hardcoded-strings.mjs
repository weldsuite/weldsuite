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
  'apps/web/storefront',
  'apps/web/developer',
  'apps/web/partner',
  'apps/web/weldpass-extension',
  'packages/design/ui',
  'packages/design/weldmeet-ui',
  'packages/design/storefront-theme',
  'packages/design/forms-renderer',
];

const SKIP_DIR = /^(node_modules|dist|build|\.next|\.output|\.turbo|\.tanstack|coverage|public|__tests__|__mocks__|test|tests|e2e|ct|fixtures|mocks|stories|locales|i18n|scripts|dev|sample-data|demo)$/;
const SKIP_FILE = /(\.test|\.spec|\.stories|\.ct\.spec|\.d)\.tsx?$|routeTree\.gen\.ts$|\.gen\.tsx?$|test-fixtures|test-utils|test-support|-test-mock|[-.]fixtures\.tsx?$|(^|[-_.])i18n\.ts$/;

// JSX attributes whose value is seen or heard.
const VISIBLE_ATTR = /^(placeholder|title|label|aria-label|aria-description|aria-valuetext|alt|description|tooltip|hint|heading|subtitle|caption|helperText|helpText|emptyMessage|emptyText|emptyTitle|emptyDescription|errorMessage|confirmText|confirmLabel|cancelText|cancelLabel|actionLabel|buttonText|buttonLabel|submitLabel|submitText|loadingText|text|message|header|footer|summary|content|tagline|badge|noResultsText|searchPlaceholder|triggerLabel|srLabel|okText|primaryLabel|secondaryLabel|ctaLabel|ctaText|nextLabel|backLabel|closeLabel|saveLabel|deleteLabel)$/;
// Too often an identifier or data: only prose (a capital and a space) counts.
const NOISY_ATTR = new Set(['content', 'text', 'badge']);
// Object keys whose string value ends up on screen.
const VISIBLE_KEY = /^(label|title|placeholder|description|tooltip|hint|heading|subtitle|caption|helperText|helpText|emptyMessage|emptyText|emptyTitle|emptyDescription|errorMessage|confirmText|confirmLabel|cancelText|cancelLabel|actionLabel|buttonText|buttonLabel|submitLabel|message|header|headerName|summary|tagline|displayName|shortLabel|longLabel|ariaLabel|body|subject|question|answer|cta|ctaLabel|loadingText|successMessage|errorTitle|successTitle|groupLabel|sectionTitle|pageTitle|required_error|invalid_type_error)$/;
const CALLEE = /^(toast(\.(success|error|info|warning|message|loading))?|alert|confirm|prompt|window\.(alert|confirm|prompt)|setError|setErrorMessage|setMessage|setStatusMessage)$/;
const ZOD_METHOD = /^(min|max|length|email|url|uuid|regex|refine|nonempty|positive|negative|nonnegative|int|startsWith|endsWith|includes|datetime|date|gte|lte|gt|lt|multipleOf)$/;

const BRAND = /^(Weld[A-Z]\w*|WeldSuite|WeldID|Zitadel|Mollie|Stripe|GitHub|GitLab|Bitbucket|Google|Microsoft|Outlook|Gmail|Slack|Shopify|WooCommerce|LinkedIn|Facebook|Instagram|X|Twitter|TikTok|YouTube|Mistral|OpenAI|Anthropic|Claude|LiveKit|Twilio|Peppol|PDF|CSV|XLSX|JSON|XML|API|URL|ID|IBAN|BIC|VAT|SKU|EAN|UTC|OK|AI|MCP|SSO|SAML|OIDC|DNS|SMTP|IMAP|HTML|CSS|JS|iOS|Android|macOS|Windows|Linux)$/;

function isProse(raw, strict) {
  const t = raw.replace(/\s+/g, ' ').trim();
  if (t.length < 2) return false;
  if (!/[A-Za-z]{2,}/.test(t.replace(/\{\}/g, ' '))) return false;
  if (/^&[a-z]+;$/.test(t) || /@keyframes|\{\s*(opacity|transform|display)\s*:/.test(t)) return false;
  if (/^(https?:|mailto:|tel:|\/|\.\/|#|@|\{\{|data:|var\(|rgba?\(|calc\()/.test(t)) return false;
  if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(t)) return false;
  if (/^[a-z0-9]+([-_.:/][a-z0-9]+)+$/.test(t)) return false;
  if (/^[a-z]+([A-Z][a-z0-9]*)+$/.test(t)) return false;
  if (/^[A-Z0-9_]{2,}$/.test(t) && t.length <= 5) return false;
  if (/^[A-Z][A-Z0-9_]+$/.test(t) && t.includes('_')) return false;
  if (/^(yyyy|dd|MM|HH|hh|mm|ss|EEE|MMM|d MMM|p|PP|PPP)/.test(t) && !/\s[a-z]{4,}/.test(t)) return false;
  if (/^[\d\s.,:%+\-–—()/×x*]+[a-zA-Z]{0,3}$/.test(t)) return false;
  if (t.split(/\s+/).every((w) => BRAND.test(w.replace(/[.,:;!?()]/g, '')))) return false;
  if (/^[a-z0-9:[\]\-/.%!_]+(\s+[a-z0-9:[\]\-/.%!_]+)+$/.test(t) && /(^|\s)(flex|grid|text-|bg-|p-|px-|py-|m-|mx-|my-|w-|h-|gap-|rounded|border|items-|justify-)/.test(t)) return false;
  if (strict && /^[a-z][a-z0-9]*$/.test(t)) return false;
  return true;
}

function literal(n) {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) return [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' {} ');
  return null;
}

/** String literals an expression can evaluate to for display: 'a', c ? 'a' : 'b', x ?? 'a', 'a' + x. */
function shown(n, out = []) {
  if (!n) return out;
  if (ts.isParenthesizedExpression(n)) return shown(n.expression, out);
  const s = literal(n);
  if (s != null) {
    out.push([n, s]);
    return out;
  }
  if (ts.isConditionalExpression(n)) {
    shown(n.whenTrue, out);
    shown(n.whenFalse, out);
  } else if (ts.isBinaryExpression(n)) {
    const op = n.operatorToken.kind;
    if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken) shown(n.right, out);
    else if (op === ts.SyntaxKind.PlusToken) {
      shown(n.left, out);
      shown(n.right, out);
    }
  }
  return out;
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
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      if (isProse(node.text, false)) add(node, 'jsx-text', node.text);
    } else if (ts.isJsxExpression(node) && node.expression && node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      for (const [n, s] of shown(node.expression)) if (isProse(s, false)) add(n, 'jsx-expr', s);
    } else if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      const init = node.initializer;
      if (VISIBLE_ATTR.test(name) && init) {
        const values = ts.isStringLiteral(init) ? [[init, init.text]] : ts.isJsxExpression(init) ? shown(init.expression) : [];
        for (const [n, s] of values) {
          const ok = NOISY_ATTR.has(name) ? isProse(s, true) && /\s/.test(s.trim()) && /^[A-Z]/.test(s.trim()) : isProse(s, true);
          if (ok) add(n, `attr:${name}`, s);
        }
      }
    } else if (ts.isCallExpression(node)) {
      const name = callee(node.expression);
      if (name && CALLEE.test(name)) {
        for (const a of node.arguments.slice(0, 2)) for (const [n, s] of shown(a)) if (isProse(s, false)) add(n, `call:${name}`, s);
      }
      if (ts.isPropertyAccessExpression(node.expression) && ZOD_METHOD.test(node.expression.name.text)) {
        for (const a of node.arguments) {
          const s = literal(a);
          if (s != null && isProse(s, true) && /\s/.test(s.trim())) add(a, 'zod-message', s);
        }
      }
    } else if (ts.isPropertyAssignment(node)) {
      const key = node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : null;
      if (key && VISIBLE_KEY.test(key)) {
        for (const [n, s] of shown(node.initializer)) if (isProse(s, true) && (/^[A-Z]/.test(s) || /\s/.test(s.trim()))) add(n, `key:${key}`, s);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

function walk(dir, findings) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIR.test(e.name)) walk(p, findings);
    } else if (/\.tsx?$/.test(e.name) && !SKIP_FILE.test(e.name)) {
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
