/**
 * `index.html` without its Google Fonts stylesheet and preconnects
 * (`vite.config.ts`): loading them sends every visitor's IP address to
 * Google, which the EU and self-hosted editions must not do. The app then
 * falls back to the system font stack (`app/globals.css`) until Inter and
 * Outfit are self-hosted.
 *
 * No dependencies: `vite.config.ts` imports this file.
 */
export function withoutGoogleFonts(html: string): string {
  return html.replace(/^[ \t]*<link\b[^>]*\bfonts\.(?:googleapis|gstatic)\.com\b[^>]*>[ \t]*\r?\n/gm, '');
}
