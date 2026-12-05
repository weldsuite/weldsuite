import { Loader2 } from 'lucide-react';
import { useMeetLabels } from '../providers/meet-labels-provider';

export function ConnectingView() {
  const label = useMeetLabels().connecting.connecting;
  return (
    <div className="flex-1 flex items-center justify-center bg-background">
      <div className="flex items-center gap-3">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        <p className="text-[16px] text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}
