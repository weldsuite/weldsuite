/** A small picture of each way a form shows on a website: the page in grey, the form in the brand colour. */

import type { ReactNode } from 'react';
import type { EmbedMode } from './embed-snippet';

const LINE = 'fill-muted-foreground/20';
const FORM = 'fill-primary/15 stroke-primary/50';
const FIELD = 'fill-primary/40';

function Line({ x = 10, y, width }: Readonly<{ x?: number; y: number; width: number }>) {
  return <rect x={x} y={y} width={width} height="3" rx="1.5" className={LINE} />;
}

/** The form itself: a panel with two fields and a button. */
function FormBlock({ x, y, width, height, rx = 3 }: Readonly<{ x: number; y: number; width: number; height: number; rx?: number }>) {
  const left = x + 5;
  const top = y + (height - 17) / 2;
  return (
    <>
      <rect x={x} y={y} width={width} height={height} rx={rx} className="fill-background" />
      <rect x={x} y={y} width={width} height={height} rx={rx} className={FORM} strokeWidth="1" />
      <rect x={left} y={top} width={width - 10} height="3.5" rx="1.75" className={FIELD} opacity="0.6" />
      <rect x={left} y={top + 6} width={width - 10} height="3.5" rx="1.75" className={FIELD} opacity="0.6" />
      <rect x={left} y={top + 12.5} width="12" height="4.5" rx="1.5" className="fill-primary" />
    </>
  );
}

/** The page the form is on: a title and lines of text. */
function PageLines() {
  return (
    <>
      <Line y={9} width={30} />
      <Line y={17} width={76} />
      <Line y={25} width={70} />
      <Line y={33} width={76} />
      <Line y={41} width={54} />
      <Line y={49} width={66} />
    </>
  );
}

const PICTURES: Record<EmbedMode, ReactNode> = {
  inline: (
    <>
      <Line y={7} width={30} />
      <FormBlock x={10} y={14} width={76} height={27} />
      <Line y={46} width={76} />
      <Line y={52} width={54} />
    </>
  ),
  popup: (
    <>
      <PageLines />
      <FormBlock x={25} y={12} width={46} height={34} />
    </>
  ),
  slider: (
    <>
      <PageLines />
      <FormBlock x={60} y={0.5} width={35.5} height={57} rx={0} />
    </>
  ),
  popover: (
    <>
      <PageLines />
      <circle cx="83" cy="46" r="7" className="fill-background" />
      <circle cx="83" cy="46" r="6" className="fill-primary" />
    </>
  ),
  fullpage: <FormBlock x={0.5} y={0.5} width={95} height={57} rx={0} />,
};

export function EmbedPicture({ mode }: Readonly<{ mode: EmbedMode }>) {
  return (
    <svg viewBox="0 0 96 58" className="block w-full" aria-hidden="true">
      {PICTURES[mode]}
    </svg>
  );
}
