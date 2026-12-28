/**
 * Organizer and Participants cells shared by the Upcoming and History lists.
 */

import { MemberAvatar } from '@/components/member-avatar';
import { Tooltip, TooltipTrigger, TooltipContent } from '@weldsuite/ui/components/tooltip';
import type { MeetingPerson } from '@/lib/weldmeet/meeting-people';

function PersonInitial({ person, className }: Readonly<{ person: MeetingPerson; className?: string }>) {
  return (
    <MemberAvatar
      userId={person.userId}
      name={person.name}
      picture={person.avatar}
      className={`w-[23px] h-[23px] shrink-0 ${className ?? ''}`}
      fallbackClassName="bg-gray-200 dark:bg-accent text-[10px] font-medium text-gray-600 dark:text-muted-foreground"
    />
  );
}

export function OrganizerCell({ organizer }: Readonly<{ organizer: MeetingPerson | null }>) {
  if (!organizer) return <span className="text-sm text-muted-foreground">—</span>;
  return (
    <div className="flex items-center gap-2">
      <PersonInitial person={organizer} />
      <span className="text-sm text-gray-700 dark:text-foreground truncate">{organizer.name}</span>
    </div>
  );
}

export function ParticipantsCell({
  people,
  countLabel,
}: Readonly<{
  people: MeetingPerson[];
  /** Tooltip of the "+N" chip, with `{count}` already filled in. */
  countLabel: (count: number) => string;
}>) {
  const ring = 'ring-2 ring-white dark:ring-background';
  return (
    <div className="flex items-center gap-2">
      {/* Barely overlapping: any more and the next avatar covers the second initial. */}
      <div className="flex -space-x-px">
        {people.slice(0, 3).map((person) => (
          <Tooltip key={person.key}>
            <TooltipTrigger asChild>
              <div className="rounded-md">
                <PersonInitial person={person} className={ring} />
              </div>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>
              {person.name}
            </TooltipContent>
          </Tooltip>
        ))}
        {people.length > 3 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <div className={`w-[23px] h-[23px] rounded-md bg-gray-200 dark:bg-accent flex items-center justify-center ${ring}`}>
                <span className="text-[11px] font-semibold text-gray-600 dark:text-muted-foreground">
                  +{people.length - 3}
                </span>
              </div>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>
              {countLabel(people.length)}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
