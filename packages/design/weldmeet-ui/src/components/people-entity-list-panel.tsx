import { useState, useEffect, useMemo, useCallback, type ReactNode, type MouseEvent as ReactMouseEvent } from 'react';
import {
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  Check,
  Users,
} from 'lucide-react';
import { getInitials, getPeerColorSeed } from '../lib/person-theme';
import { PersonAvatar } from './person-avatar';
import { Button } from '@weldsuite/ui/components/button';
import { ParticipantContextMenu } from './participant-context-menu';
import {
  Dialog,
  DialogContent,
} from '@weldsuite/ui/components/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import { cn } from '@weldsuite/ui/lib/utils';
import {
  EntityList,
  type FilterConfig,
  type GroupConfig,
  type ActiveFilter,
  type RowHandlers,
} from './entity-list';
import type { MeetingClient, MeetingPeer, WaitlistedPeer } from '../types';
import { formatLabel } from '../tools/labels';
import { useMeetLabels } from '../providers/meet-labels-provider';

interface PersonRow {
  id: string;
  name: string;
  picture?: string | null;
  audioEnabled: boolean;
  videoEnabled: boolean;
  status: 'in-call' | 'waiting';
  isSelf: boolean;
  raw: MeetingPeer | WaitlistedPeer;
}

export interface PeopleEntityListPanelProps {
  meeting: MeetingClient | null;
  participants: MeetingPeer[];
  selfIsHost?: boolean;
  /** Workspace member-search content rendered inside the "+ Add people" dialog. */
  addPeopleDialogContent?: ReactNode;
  /**
   * Open a person's detail panel when their row is clicked. Receives the raw
   * participant object. Platform-only — omit in the portal where guests have no
   * detail panel. Self + waiting rows are never clickable.
   */
  onClickPerson?: (participant: MeetingPeer) => void;
  /** Host app's "Remove from call" handler; falls back to `participant.kick()` when omitted. */
  onRemoveParticipant?: (participant: MeetingPeer) => void | Promise<void>;
}

/** Mic / camera state badge on the right of an in-call row. */
function MediaStateBadge({
  enabled,
  onIcon,
  offIcon,
}: Readonly<{
  enabled: boolean;
  onIcon: ReactNode;
  offIcon: ReactNode;
}>) {
  return (
    <div
      className={cn(
        'flex h-7 w-7 items-center justify-center rounded-[8px]',
        enabled ? 'bg-muted text-muted-foreground' : 'bg-red-500/10 text-red-400',
      )}
    >
      {enabled ? onIcon : offIcon}
    </div>
  );
}

/**
 * Presence dot for an in-call row. Presence means "connected to the call", so
 * it is green regardless of mic / camera state: those have their own badges on
 * the right of the row. (It used to turn amber unless mic AND camera were on,
 * so a host muting someone made their presence indicator change colour.)
 */
function PresenceDot() {
  const inCall = useMeetLabels().common.inCall;
  return (
    <div
      className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-background bg-emerald-500"
      title={inCall}
    />
  );
}

interface PersonListRowProps {
  row: PersonRow;
  onClickPerson?: (participant: MeetingPeer) => void;
  onOpenMenu: (row: PersonRow, clientX: number, clientY: number) => void;
  onAdmit: (id: string) => void;
  onReject: (id: string) => void;
}

function PersonListRow({ row, onClickPerson, onOpenMenu, onAdmit, onReject }: Readonly<PersonListRowProps>) {
  const viewPerson = useMeetLabels().common.viewPerson;
  const isWaiting = row.status === 'waiting';
  const clickable = !!onClickPerson && !isWaiting && !row.isSelf;
  // The context menu is enabled for any in-call row (incl. self) on platform.
  const menuEnabled = !!onClickPerson && !isWaiting;
  const rowClassName = cn(
    'group flex items-center gap-3 px-4 py-3 border-b border-border/70',
    'hover:bg-gray-50 dark:hover:bg-secondary/40 transition-colors',
  );
  const handleContextMenu = menuEnabled
    ? (e: ReactMouseEvent) => {
        e.preventDefault();
        onOpenMenu(row, e.clientX, e.clientY);
      }
    : undefined;
  const content = (
    <>
      <div className="relative flex-shrink-0">
        <PersonAvatar
          initials={getInitials(row.raw.name ?? row.name)}
          picture={row.picture}
          colorSeed={getPeerColorSeed(row.raw)}
          className="h-7 w-7"
          innerClassName="text-[10px]"
        />
        {!isWaiting && <PresenceDot />}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate text-gray-900 dark:text-foreground">
          {row.name}
        </p>
      </div>
      <RowTrailing row={row} isWaiting={isWaiting} onAdmit={onAdmit} onReject={onReject} />
    </>
  );
  if (clickable) {
    return (
      <button
        type="button"
        className={cn(rowClassName, 'w-full text-left cursor-pointer')}
        onClick={() => onClickPerson(row.raw)}
        onContextMenu={handleContextMenu}
        title={formatLabel(viewPerson, { name: row.name })}
      >
        {content}
      </button>
    );
  }
  return (
    <div className={rowClassName} onContextMenu={handleContextMenu}>
      {content}
    </div>
  );
}

/** Admit / Deny buttons for waiting guests, mic + camera badges for in-call rows. */
function RowTrailing({
  row,
  isWaiting,
  onAdmit,
  onReject,
}: Readonly<{
  row: PersonRow;
  isWaiting: boolean;
  onAdmit: (id: string) => void;
  onReject: (id: string) => void;
}>) {
  const common = useMeetLabels().common;
  if (isWaiting) {
    return (
      <div className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          className="text-muted-foreground"
          onClick={() => onReject(row.id)}
        >
          {common.deny}
        </Button>
        <Button size="sm" onClick={() => onAdmit(row.id)}>
          {common.admit}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <MediaStateBadge
        enabled={row.audioEnabled}
        onIcon={<Mic className="h-3.5 w-3.5" />}
        offIcon={<MicOff className="h-3.5 w-3.5" />}
      />
      <MediaStateBadge
        enabled={row.videoEnabled}
        onIcon={<VideoIcon className="h-3.5 w-3.5" />}
        offIcon={<VideoOff className="h-3.5 w-3.5" />}
      />
    </div>
  );
}

export function PeopleEntityListPanel({
  meeting,
  participants,
  selfIsHost = true,
  addPeopleDialogContent,
  onClickPerson,
  onRemoveParticipant,
}: Readonly<PeopleEntityListPanelProps>) {
  const [waitlisted, setWaitlisted] = useState<WaitlistedPeer[]>([]);
  const [groupBy, setGroupBy] = useState<'status' | 'audio' | 'video' | 'none'>('status');
  const [showAddDialog, setShowAddDialog] = useState(false);
  // Right-click context menu (platform only — gated on onClickPerson).
  const [menuRow, setMenuRow] = useState<PersonRow | null>(null);
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 });
  const meetLabels = useMeetLabels();
  const common = meetLabels.common;
  const l = meetLabels.peopleList;

  useEffect(() => {
    if (!meeting?.participants?.waitlisted) return;
    const update = () => {
      const list = meeting.participants.waitlisted.toArray?.() ?? [];
      setWaitlisted([...list]);
    };
    update();
    meeting.participants.waitlisted.on?.('participantJoined', update);
    meeting.participants.waitlisted.on?.('participantLeft', update);
    return () => {
      meeting.participants.waitlisted.off?.('participantJoined', update);
      meeting.participants.waitlisted.off?.('participantLeft', update);
    };
  }, [meeting]);

  const handleAdmit = useCallback((id: string) => {
    try { meeting?.participants?.acceptWaitingRoomRequest(id); } catch { /* ignore */ }
  }, [meeting]);

  const handleReject = useCallback(async (id: string) => {
    try { await meeting?.participants?.rejectWaitingRoomRequest(id); } catch { /* ignore */ }
  }, [meeting]);

  const handleAdmitAll = useCallback(async () => {
    const ids = waitlisted.map((p) => p.id);
    try { await meeting?.participants?.acceptAllWaitingRoomRequest(ids); } catch { /* ignore */ }
  }, [meeting, waitlisted]);

  const items = useMemo<PersonRow[]>(() => {
    const selfName = selfIsHost ? l.youHost : common.you;
    const inCall: PersonRow[] = participants.map((p, i) => {
      const isSelf = i === 0;
      const baseName = p.name ?? (isSelf ? common.you : common.participant);
      return {
        id: p.id ?? `participant-${i}`,
        name: isSelf ? selfName : baseName,
        picture: p.picture ?? null,
        audioEnabled: !!p.audioEnabled,
        videoEnabled: !!p.videoEnabled,
        status: 'in-call' as const,
        isSelf,
        raw: p,
      };
    });
    const waiting: PersonRow[] = waitlisted.map((p) => ({
      id: p.id,
      name: p.name ?? common.guest,
      picture: p.picture ?? null,
      audioEnabled: false,
      videoEnabled: false,
      status: 'waiting' as const,
      isSelf: false,
      raw: p,
    }));
    return [...inCall, ...waiting];
  }, [participants, waitlisted, selfIsHost, l, common]);

  const filterConfigs: FilterConfig[] = useMemo(() => [
    {
      field: 'status',
      label: l.status,
      options: [
        { value: 'in-call', label: l.inThisCall },
        { value: 'waiting', label: l.waitingToJoin },
      ],
      getDisplayValue: (v) => (v === 'in-call' ? l.inThisCall : l.waitingToJoin),
    },
    {
      field: 'audio',
      label: common.microphone,
      options: [
        { value: 'on', label: l.on },
        { value: 'off', label: l.off },
      ],
    },
    {
      field: 'video',
      label: common.camera,
      options: [
        { value: 'on', label: l.on },
        { value: 'off', label: l.off },
      ],
    },
  ], [l, common]);

  const applyFilters = useCallback((rows: PersonRow[], filters: ActiveFilter[]) => {
    let result = rows;
    filters.forEach((f) => {
      if (!f.operator || !f.value) return;
      const isOp = f.operator === 'is';
      if (f.field === 'status') {
        result = result.filter((r) => (r.status === f.value) === isOp);
      } else if (f.field === 'audio') {
        const want = f.value === 'on';
        result = result.filter((r) => (r.audioEnabled === want) === isOp);
      } else if (f.field === 'video') {
        const want = f.value === 'on';
        result = result.filter((r) => (r.videoEnabled === want) === isOp);
      }
    });
    return result;
  }, []);

  const groupConfigs: GroupConfig<PersonRow>[] = useMemo(() => {
    if (groupBy === 'none') return [];
    if (groupBy === 'audio') {
      return [
        { id: 'audio-on', label: l.microphoneOn, sortOrder: 1, filter: (r) => r.audioEnabled },
        { id: 'audio-off', label: l.microphoneOff, sortOrder: 2, filter: (r) => !r.audioEnabled },
      ];
    }
    if (groupBy === 'video') {
      return [
        { id: 'video-on', label: l.cameraOn, sortOrder: 1, filter: (r) => r.videoEnabled },
        { id: 'video-off', label: l.cameraOff, sortOrder: 2, filter: (r) => !r.videoEnabled },
      ];
    }
    return [
      {
        id: 'in-call',
        label: l.inThisCall,
        sortOrder: 1,
        filter: (r) => r.status === 'in-call',
      },
      {
        id: 'waiting',
        label: l.waitingToJoin,
        sortOrder: 2,
        filter: (r) => r.status === 'waiting',
        rightContent: waitlisted.length > 1 ? (
          <Button size="xs" variant="secondary" onClick={handleAdmitAll}>
            {formatLabel(common.admitAllCount, { count: waitlisted.length })}
          </Button>
        ) : undefined,
      },
    ];
  }, [groupBy, waitlisted.length, handleAdmitAll, l, common]);

  const groupByOptions = [
    { value: 'status' as const, label: l.status },
    { value: 'audio' as const, label: common.microphone },
    { value: 'video' as const, label: common.camera },
    { value: 'none' as const, label: l.none },
  ];
  const groupByLabel = groupByOptions.find((o) => o.value === groupBy)?.label ?? l.status;
  const groupByMenu = (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-sm px-3 shadow-none text-muted-foreground"
          title={l.groupBy}
        >
          {groupByLabel}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-48 p-1">
        {groupByOptions.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => setGroupBy(opt.value)}
            className={cn(
              'w-full flex items-center justify-between px-2 py-1.5 text-sm rounded hover:bg-muted',
              groupBy === opt.value && 'bg-muted',
            )}
          >
            <span>{opt.label}</span>
            {groupBy === opt.value && <Check className="h-3.5 w-3.5" />}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );

  const openRowMenu = useCallback((row: PersonRow, clientX: number, clientY: number) => {
    setMenuPos({ x: clientX, y: clientY });
    setMenuRow(row);
  }, []);

  const renderRow = useCallback((row: PersonRow, _handlers: RowHandlers<PersonRow>) => (
    <PersonListRow
      key={row.id}
      row={row}
      onClickPerson={onClickPerson}
      onOpenMenu={openRowMenu}
      onAdmit={handleAdmit}
      onReject={handleReject}
    />
  ), [handleAdmit, handleReject, onClickPerson, openRowMenu]);

  return (
    <div className="flex flex-col min-w-0 w-full overflow-x-hidden">
      <EntityList<PersonRow>
        items={items}
        isLoading={false}
        filters={filterConfigs}
        groups={groupConfigs}
        applyFilters={applyFilters}
        searchPlaceholder={l.search}
        searchFields={['name']}
        renderRow={renderRow}
        leftActionButtons={groupByMenu}
        createButton={addPeopleDialogContent ? {
          label: l.addPeople,
          onClick: () => setShowAddDialog(true),
        } : undefined}
        emptyState={{
          icon: (
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Users className="h-5 w-5 text-muted-foreground" />
            </div>
          ),
          title: l.emptyTitle,
          description: l.emptyDescription,
        }}
        noResultsState={{
          title: l.noResultsTitle,
          description: l.noResultsDescription,
        }}
      />

      {addPeopleDialogContent && (
        <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
          <DialogContent className="sm:max-w-[480px]">
            {addPeopleDialogContent}
          </DialogContent>
        </Dialog>
      )}

      {menuRow && (
        <ParticipantContextMenu
          participant={menuRow.raw}
          isSelf={menuRow.isSelf}
          meeting={meeting}
          pinned={!!menuRow.raw?.isPinned}
          position={menuPos}
          onClose={() => setMenuRow(null)}
          onClickDetails={onClickPerson}
          canManageParticipants={selfIsHost}
          onRemoveParticipant={onRemoveParticipant}
        />
      )}
    </div>
  );
}
