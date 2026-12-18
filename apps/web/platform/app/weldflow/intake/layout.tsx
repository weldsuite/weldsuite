import type { ReactNode } from 'react';

/**
 * Intake: the request pipeline and the roadmap. Each page has its own header
 * row, whose first control switches between the two.
 */
export default function IntakeLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="flex h-full min-h-0 flex-col">{children}</div>;
}
