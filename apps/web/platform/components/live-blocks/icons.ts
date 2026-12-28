import { ChartColumn, Table2, Users, type LucideIcon } from 'lucide-react';
import type { LiveBlockType } from '@weldsuite/app-api-client/schemas/live-blocks';

/** The icon of each kind of live block, on the block and wherever one is inserted. */
export const LIVE_BLOCK_ICONS: Record<LiveBlockType, LucideIcon> = { crmList: Users, panelChart: ChartColumn, liveTable: Table2 };
