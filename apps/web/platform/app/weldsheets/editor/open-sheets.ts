import { createOpenEditors } from '@/lib/open-editors';
import type { SheetController } from './model/sheet-controller';

/** The live spreadsheets on screen, by sheet id. */
export const openSheets = createOpenEditors<SheetController>();
