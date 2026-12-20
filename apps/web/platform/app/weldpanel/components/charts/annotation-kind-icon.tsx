/**
 * How each kind of annotation looks (`annotationKind`): an icon, white on a
 * flat circle of the kind's colour, on the chart's markers and in their cards.
 */

import { Megaphone, Rocket, StickyNote, Tag, TriangleAlert, Wrench, type LucideIcon } from 'lucide-react';
import type { AnnotationKind } from '../../lib/annotation-kinds';

interface KindStyle {
  icon: LucideIcon;
  /** The circle's colour, as an SVG fill class (written out in full so Tailwind finds it). */
  fill: string;
}

export const ANNOTATION_KIND_STYLES: Record<AnnotationKind, KindStyle> = {
  release: { icon: Rocket, fill: 'fill-blue-600' },
  campaign: { icon: Megaphone, fill: 'fill-violet-600' },
  pricing: { icon: Tag, fill: 'fill-amber-600' },
  fix: { icon: Wrench, fill: 'fill-emerald-600' },
  incident: { icon: TriangleAlert, fill: 'fill-red-600' },
  // Mid grey, so the white icon reads in light and dark mode alike.
  note: { icon: StickyNote, fill: 'fill-neutral-500' },
};

/** The kind's circle on its own, `size` pixels across: next to its name in a marker's card. */
export function AnnotationKindDot({ kind, size = 16 }: Readonly<{ kind: AnnotationKind; size?: number }>) {
  const { icon: Icon, fill } = ANNOTATION_KIND_STYLES[kind];
  return (
    <svg width={size} height={size} viewBox="-8 -8 16 16" className="shrink-0" aria-hidden>
      <circle r={8} className={fill} />
      <Icon x={-4.5} y={-4.5} width={9} height={9} color="white" strokeWidth={2.5} />
    </svg>
  );
}
