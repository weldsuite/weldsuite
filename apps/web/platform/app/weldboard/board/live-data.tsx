import { LiveDataBlock } from '@/components/live-blocks/live-data-block';
import type { LiveContentProps } from '../editor/view/live-layer';

/**
 * A live element's data: the same block as in a WeldKnow page, loaded with
 * the viewer's own access and kept up to date by the workspace's events.
 * Until a source is picked, only the person picking one sees the choice; the
 * others see the empty panel the canvas draws.
 */
export function renderLiveData({ live, active, onSourceChange }: LiveContentProps) {
  return <LiveDataBlock type={live.type} source={live.source} onSourceChange={active ? onSourceChange : undefined} fill hideActions={!active} />;
}
