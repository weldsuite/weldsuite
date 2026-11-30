/**
 * Rasterize the WeldAgent mark into the Expo asset set.
 *
 * Source of truth is the platform SVG
 * (apps/web/platform/public/assets/images/weldagent/icon.svg) so the mobile
 * icon stays in lockstep with the sidebar / app-store mark: a violet squircle
 * with a face (two eyes and a smile) cut out of it.
 */
import sharp from 'sharp';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// The output directory comes from the command line (and so, potentially, from an
// automated caller): resolve it and refuse anything outside this app's folder so
// a stray `../..` can never make the script write elsewhere on disk.
const APP_ROOT = path.resolve(here, '..');
const outArg = process.argv[2];
if (!outArg) throw new Error('usage: node generate-assets.mjs <outDir>');
const OUT = path.resolve(process.cwd(), outArg);
const outRelative = path.relative(APP_ROOT, OUT);
if (outRelative.startsWith('..') || path.isAbsolute(outRelative)) {
  throw new Error(`Output directory must be inside ${APP_ROOT}, got ${OUT}`);
}

const PURPLE = '#8d65ef';

const SRC = path.resolve(
  here,
  '../../../../apps/web/platform/public/assets/images/weldagent/icon.svg',
);

function stripXmlDeclAndComments(input) {
  let current = input;
  let previous;
  do {
    previous = current;
    current = current
      .replace(/<\?xml[^>]*>/g, '')
      .replace(/<!--[\s\S]*?-->/g, '');
  } while (current !== previous);
  return current.trim();
}

const source = await readFile(SRC, 'utf8');
const mark = stripXmlDeclAndComments(source);
const viewBox = /viewBox="([^"]+)"/.exec(mark)?.[1];
if (!viewBox || !mark.includes(`fill="${PURPLE}"`)) {
  throw new Error(`${SRC} is not the violet WeldAgent mark this script expects`);
}

/**
 * The mark centred on a square canvas, `ratio` of its width.
 *
 * - `fill` recolours the tile (white for the monochrome notification icon).
 * - `background` paints the whole canvas first (opaque store icons).
 * - `faceColor` fills the cut-out face. On its own the face is a hole that shows
 *   whatever is behind the tile; over a violet background it would vanish, so
 *   a card in this colour sits behind the face and the tile covers the rest.
 */
function markSvg(size, ratio, { fill = PURPLE, background = null, faceColor = null } = {}) {
  const m = size * ratio;
  const o = (size - m) / 2;
  const place = `x="${o}" y="${o}" width="${m}" height="${m}"`;
  const tile = mark
    .replaceAll(`fill="${PURPLE}"`, `fill="${fill}"`)
    .replace('<svg ', `<svg ${place} `);
  const bg = background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : '';
  const face = faceColor
    ? `<svg ${place} viewBox="${viewBox}"><rect x="6" y="6" width="12" height="12" fill="${faceColor}"/></svg>`
    : '';
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${bg}${face}${tile}</svg>`,
  );
}

async function render(svg, size, file, background) {
  let img = sharp(svg, { density: 384 }).resize(size, size);
  if (background) img = img.flatten({ background });
  await img.png().toFile(path.join(OUT, file));
  console.log(`  ${file}  ${size}x${size}${background ? ' opaque' : ' alpha'}`);
}

await mkdir(OUT, { recursive: true });

// Store icons are full-bleed violet with a white face; the stores mask the
// corners, so the tile edge disappears into the background.
const storeIcon = { background: PURPLE, faceColor: '#FFFFFF' };
await render(markSvg(1024, 1, storeIcon), 1024, 'icon.png', PURPLE);
await render(markSvg(512, 1, storeIcon), 512, 'icon-512.png', PURPLE);
// The adaptive background is the same violet, so only the white face shows.
await render(markSvg(1024, 0.6, { faceColor: '#FFFFFF' }), 1024, 'adaptive-icon.png', null);
await render(markSvg(1024, 0.68), 1024, 'splash-icon.png', null);
await render(markSvg(96, 0.86, { fill: '#FFFFFF' }), 96, 'notification-icon.png', null);
await render(markSvg(512, 0.86), 512, 'logo.png', null);

await writeFile(
  path.join(OUT, 'README.md'),
  `# WeldAgent App Assets

Generated from the platform's WeldAgent mark
(\`apps/web/platform/public/assets/images/weldagent/icon.svg\`) so the mobile icon
stays in lockstep with the sidebar and app-store mark. Regenerate with
\`scripts/generate-assets.mjs\` if that SVG changes.

| File | Spec | Purpose |
|---|---|---|
| \`icon.png\` | 1024x1024, opaque violet, white face, no rounded corners | iOS/Android app icon (stores mask it) |
| \`icon-512.png\` | 512x512, opaque violet, white face | Play Console high-res icon |
| \`adaptive-icon.png\` | 1024x1024 foreground on transparent, face within the 66% safe zone | Android adaptive icon foreground |
| \`splash-icon.png\` | 1024x1024 transparent, rendered at \`imageWidth: 200\` | Splash screen |
| \`notification-icon.png\` | 96x96 monochrome white on transparent | Android notification tray icon |
| \`logo.png\` | 512x512 transparent | Login screen logo |

Brand color (Android adaptive background + notification tint): \`#8d65ef\`.
`,
);
console.log('  README.md');
