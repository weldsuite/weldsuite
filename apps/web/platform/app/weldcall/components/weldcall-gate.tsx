import type { ReactNode } from 'react';
import { useCallNumbers } from './use-call-numbers';

interface WeldCallGateProps {
  children: ReactNode;
  /** The screen's skeleton, shown until the numbers and config are loaded. */
  fallback: ReactNode;
}

// WeldCall is available on every plan: this only holds the page until the
// workspace's phone numbers and VoIP config are loaded into the call context
// (or could not be: the page then shows without them).
export function WeldCallGate({ children, fallback }: Readonly<WeldCallGateProps>) {
  const { isPending } = useCallNumbers();
  return <>{isPending ? fallback : children}</>;
}
