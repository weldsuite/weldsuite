import { createOpenEditors } from '@/lib/open-editors';
import type { SlidesController } from './model/slides-controller';

/** The live presentations on screen, by deck id. */
export const openDecks = createOpenEditors<SlidesController>();
