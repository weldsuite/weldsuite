import {
  Columns2,
  Heading,
  Image as ImageIcon,
  MousePointerClick,
  Minus,
  MoveVertical,
  PanelBottom,
  Share2,
  SquareCode,
  Stamp,
  Type,
  type LucideIcon,
} from 'lucide-react';
import type { BoundBlockType } from '@weldsuite/app-api-client/schemas/bound';

/** The palette order and the icon of each block type. Labels live in `weldbound.editor.blocks.<type>`. */
export const BLOCK_META: ReadonlyArray<{ type: BoundBlockType; icon: LucideIcon }> = [
  { type: 'logo', icon: Stamp },
  { type: 'heading', icon: Heading },
  { type: 'text', icon: Type },
  { type: 'image', icon: ImageIcon },
  { type: 'button', icon: MousePointerClick },
  { type: 'divider', icon: Minus },
  { type: 'spacer', icon: MoveVertical },
  { type: 'columns', icon: Columns2 },
  { type: 'social', icon: Share2 },
  { type: 'html', icon: SquareCode },
  { type: 'footer', icon: PanelBottom },
];

export function blockIcon(type: BoundBlockType): LucideIcon {
  return BLOCK_META.find((entry) => entry.type === type)?.icon ?? Type;
}
