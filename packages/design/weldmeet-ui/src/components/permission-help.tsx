import { CircleAlert } from 'lucide-react';
import type { PermissionHelpLabels } from '../labels/meet-labels';
import { useMeetLabels } from '../providers/meet-labels-provider';

export type PermissionKind = 'microphone' | 'camera';

type Browser = 'chromium' | 'firefox' | 'safari' | 'other';

// The copy lives with the other meeting labels (`MeetLabels.permissionHelp`).
export { DEFAULT_PERMISSION_HELP_LABELS, type PermissionHelpLabels } from '../labels/meet-labels';

function detectBrowser(): Browser {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('edg/') || ua.includes('chrome')) return 'chromium';
  if (ua.includes('firefox')) return 'firefox';
  if (ua.includes('safari')) return 'safari';
  return 'other';
}

/** How to allow a blocked device. `labels` overrides the provider's `permissionHelp` copy. */
export function PermissionHelp({
  kind,
  labels: labelsProp,
}: Readonly<{ kind: PermissionKind; labels?: PermissionHelpLabels }>) {
  const contextLabels = useMeetLabels().permissionHelp;
  const labels = labelsProp ?? contextLabels;
  const isMic = kind === 'microphone';
  const device = isMic ? labels.microphoneDevice : labels.cameraDevice;
  const steps = labels.steps[detectBrowser()].map((s) => s.replace(/\{device\}/g, device));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <CircleAlert className="h-3.5 w-3.5 text-amber-500" strokeWidth={2.5} />
        <span className="text-sm font-semibold">{isMic ? labels.microphoneTitle : labels.cameraTitle}</span>
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed">
        {isMic ? labels.microphoneDescription : labels.cameraDescription}
      </p>
      <ol className="text-xs text-foreground/90 list-decimal pl-4 space-y-1.5">
        {steps.map((s) => <li key={s}>{s}</li>)}
      </ol>
    </div>
  );
}
