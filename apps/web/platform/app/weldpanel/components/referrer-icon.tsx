import { Link as LinkIcon, Mail } from 'lucide-react';
import { referrerIcon } from '../lib/referrer-brands';
import { BrandMark, LetterTile } from './brand-marks';

/**
 * The logo in front of a traffic source in the overview's lists
 * (`referrerIcon` decides which; the marks are in `brand-marks.tsx`).
 * Decorative: the row's label names the site.
 */
export function ReferrerIcon({
  value,
  blankWhenEmpty = false,
}: Readonly<{
  /** A referrer host or UTM source, as stored (`''` for none). */
  value: string;
  /** No value draws an empty slot instead of the direct-visit link, for a UTM source that was not set. */
  blankWhenEmpty?: boolean;
}>) {
  if (value === '' && blankWhenEmpty) return <span aria-hidden className="size-4" data-referrer-icon="none" />;
  const icon = referrerIcon(value);
  const kind = icon.kind === 'brand' ? icon.brand : icon.kind;
  return (
    <span className="flex" data-referrer-icon={kind}>
      {icon.kind === 'direct' && <LinkIcon aria-hidden className="size-4 text-muted-foreground" />}
      {icon.kind === 'email' && <Mail aria-hidden className="size-4 text-muted-foreground" />}
      {icon.kind === 'letter' && <LetterTile letter={icon.letter} />}
      {icon.kind === 'brand' && <BrandMark brand={icon.brand} />}
    </span>
  );
}
