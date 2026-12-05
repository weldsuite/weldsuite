import { GalleryHorizontalEnd, LayoutGrid, PanelRight, User } from 'lucide-react';
import { toast } from 'sonner';
import type { MeetRecordingLabels } from '../labels/meet-labels';

/** Bits the desktop "More options" menu and the mobile sheet both use. */

/** The view modes in menu order; their names are `MeetLabels.controls.layouts`. */
export const LAYOUT_OPTIONS = [
  { value: 'grid', icon: LayoutGrid },
  { value: 'spotlight', icon: User },
  { value: 'speaker', icon: GalleryHorizontalEnd },
  { value: 'sidebar', icon: PanelRight },
] as const;

/** Pauses or resumes the recording and confirms it with a toast. */
export function toggleRecordingPause(
  paused: boolean,
  labels: Pick<MeetRecordingLabels, 'pausedToast' | 'resumedToast'>,
  pause?: () => void,
  resume?: () => void,
): void {
  if (paused) {
    resume?.();
    toast.success(labels.resumedToast);
  } else {
    pause?.();
    toast(labels.pausedToast);
  }
}

/** Stops the recording and tells the user where it ends up. */
export function stopRecordingWithToast(labels: Pick<MeetRecordingLabels, 'stoppedToast'>, stop?: () => void): void {
  stop?.();
  toast(labels.stoppedToast);
}
