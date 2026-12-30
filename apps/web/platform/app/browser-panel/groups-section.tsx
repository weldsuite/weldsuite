import { useState, type FormEvent } from 'react';
import { MoreHorizontal, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useProjects } from '@/hooks/queries/use-projects-queries';
import { copyText } from '@/lib/clipboard';
import { getDesktop } from '@/lib/desktop';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { publicLink } from '@/lib/workspace-url-rewrite';
import type { BrowserGroup, BrowserGroupAction, BrowserPanelState } from '@/types/weldsuite-desktop';
import { CompanyPicker, type PickedCompany } from './company-picker';
import { encodeSharedTabs } from './lib';

/** The colours the shell draws, by name (`GROUP_COLORS` in apps/desktop). */
const COLORS = {
  blue: 'bg-blue-500',
  green: 'bg-green-500',
  orange: 'bg-orange-500',
  purple: 'bg-purple-500',
  pink: 'bg-pink-500',
  teal: 'bg-teal-500',
  red: 'bg-red-500',
  gray: 'bg-gray-500',
} as const;
type Color = keyof typeof COLORS;
const COLOR_NAMES = Object.keys(COLORS) as Color[];

function colorOf(name: string): Color {
  return COLOR_NAMES.find((color) => color === name) ?? 'blue';
}

export function GroupDot({ color, className }: Readonly<{ color: string; className?: string }>) {
  return <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', COLORS[colorOf(color)], className)} />;
}

/** The page of the customer or project a group is about. */
export function recordPath(record: NonNullable<BrowserGroup['record']>): string {
  return record.type === 'company'
    ? `/weldcrm/companies?stack=company:${record.id}:panel`
    : `/weldflow/project/${record.id}`;
}

/** The window's tab groups: one per customer or project, and what to do with them. */
export function GroupsSection({ state }: Readonly<{ state: BrowserPanelState }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.groups;
  const [creating, setCreating] = useState(false);

  const run = async (action: BrowserGroupAction, done?: string) => {
    const worked = await getDesktop()?.browser?.panel.group(action).catch(() => false);
    if (!worked) toast.error(texts.failed);
    else if (done) toast.success(done);
    return !!worked;
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{texts.hint}</p>
      {creating ? (
        <CreateGroup state={state} run={run} onClose={() => setCreating(false)} />
      ) : (
        <Button variant="outline" size="sm" className="w-full" onClick={() => setCreating(true)}>
          <Plus />
          {texts.create}
        </Button>
      )}
      {state.groups.length === 0 && !creating && <EmptyText>{texts.empty}</EmptyText>}
      <ul className="space-y-2">
        {state.groups.map((group) => (
          <GroupRow key={group.id} group={group} state={state} run={run} />
        ))}
      </ul>
    </div>
  );
}

type Run = (action: BrowserGroupAction, done?: string) => Promise<boolean>;

function GroupRow({ group, state, run }: Readonly<{ group: BrowserGroup; state: BrowserPanelState; run: Run }>) {
  const { t, format, language } = useI18n();
  const texts = t.browserPanel.groups;
  const active = state.tabs.find((tab) => tab.active);
  const inGroup = active?.group === group.id;
  const count = plural(group.tabs.length, texts.tabCount, language);

  const share = () => {
    const data = encodeSharedTabs(group);
    if (!data) toast.error(texts.tooMany);
    else copyText(`${publicLink('/shared-tabs')}#${data}`, () => toast.success(texts.shared));
  };

  return (
    <li className="rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <GroupDot color={group.color} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{group.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {group.open ? count : `${count} · ${texts.closed}`}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void run({ type: group.open ? 'close' : 'open', id: group.id })}>
          {group.open ? texts.closeTabs : texts.open}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8" aria-label={format(texts.menu, { name: group.name })}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {active && group.open && (
              <DropdownMenuItem onSelect={() => void run({ type: 'assign', id: inGroup ? null : group.id, tabId: active.id })}>
                {inGroup ? texts.removeTab : texts.addTab}
              </DropdownMenuItem>
            )}
            {group.tabs.length > 0 && <DropdownMenuItem onSelect={share}>{texts.share}</DropdownMenuItem>}
            {group.record && (
              <DropdownMenuItem asChild>
                <a href={publicLink(recordPath(group.record))} target="_blank" rel="noreferrer">
                  <span className="truncate">{format(texts.openRecord, { name: group.record.name })}</span>
                </a>
              </DropdownMenuItem>
            )}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{texts.color}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup
                  value={colorOf(group.color)}
                  onValueChange={(color) => void run({ type: 'update', id: group.id, color })}
                >
                  {COLOR_NAMES.map((color) => (
                    <DropdownMenuRadioItem key={color} value={color}>
                      <GroupDot color={color} />
                      {texts.colors[color]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => void run({ type: 'remove', id: group.id }, texts.removed)}>
              {texts.remove}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

const LINKS = ['nothing', 'company', 'project'] as const;

function CreateGroup({ state, run, onClose }: Readonly<{ state: BrowserPanelState; run: Run; onClose: () => void }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.groups;
  const [name, setName] = useState('');
  const [link, setLink] = useState<(typeof LINKS)[number]>('nothing');
  const [company, setCompany] = useState<PickedCompany | null>(null);
  const [project, setProject] = useState<PickedCompany | null>(null);
  // Tabs of another group stay where they are unless they are picked.
  const [tabIds, setTabIds] = useState<ReadonlySet<number>>(
    () => new Set(state.tabs.filter((tab) => tab.active).map((tab) => tab.id)),
  );
  const target = { nothing: null, company, project }[link];
  const record = target && link !== 'nothing' ? { type: link, ...target } : null;
  const given = name.trim() || record?.name || '';
  const chosen = state.tabs.filter((tab) => tabIds.has(tab.id)).map((tab) => tab.id);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (await run({ type: 'create', name: given, record, tabIds: chosen })) onClose();
  };

  return (
    <form className="space-y-4 rounded-lg border p-3" onSubmit={(event) => void create(event)}>
      <div className="space-y-1.5">
        <Label htmlFor="group-name">{texts.name}</Label>
        <Input
          id="group-name"
          maxLength={100}
          value={name}
          placeholder={record?.name ?? texts.namePlaceholder}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-medium">{texts.linkTo}</p>
        <SegmentedControl
          ariaLabel={texts.linkTo}
          options={LINKS.map((value) => ({ value, label: texts[value] }))}
          value={link}
          onChange={setLink}
        />
      </div>
      {link === 'company' && (
        <div className="space-y-1.5">
          <Label htmlFor="group-company">{texts.company}</Label>
          <CompanyPicker id="group-company" value={company} onChange={setCompany} />
        </div>
      )}
      {link === 'project' && <ProjectField value={project} onChange={setProject} />}
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">{texts.tabs}</legend>
        {state.tabs.map((tab) => (
          <div key={tab.id} className="flex items-center gap-2">
            <Checkbox
              id={`group-tab-${tab.id}`}
              checked={tabIds.has(tab.id)}
              onCheckedChange={(checked) =>
                setTabIds((before) => {
                  const next = new Set(before);
                  if (checked === true) next.add(tab.id);
                  else next.delete(tab.id);
                  return next;
                })
              }
            />
            <Label htmlFor={`group-tab-${tab.id}`} className="min-w-0 flex-1 font-normal">
              <span className="truncate leading-5">{tab.title || tab.url}</span>
            </Label>
          </div>
        ))}
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onClose}>
          {texts.cancel}
        </Button>
        <Button type="submit" size="sm" disabled={!given || chosen.length === 0}>
          {texts.createButton}
        </Button>
      </div>
    </form>
  );
}

function ProjectField({
  value,
  onChange,
}: Readonly<{ value: PickedCompany | null; onChange: (project: PickedCompany | null) => void }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.groups;
  const { data } = useProjects({ pageSize: 100, isActive: true });
  const projects = data?.data ?? [];
  return (
    <div className="space-y-1.5">
      <Label htmlFor="group-project">{texts.project}</Label>
      <Select
        value={value?.id ?? ''}
        onValueChange={(id) => {
          const project = projects.find((each) => each.id === id);
          onChange(project ? { id: project.id, name: project.name } : null);
        }}
      >
        <SelectTrigger id="group-project" className="w-full">
          <SelectValue placeholder={texts.chooseProject} />
        </SelectTrigger>
        <SelectContent>
          {projects.map((project) => (
            <SelectItem key={project.id} value={project.id}>
              {project.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
