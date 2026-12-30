import * as React from 'react';
import { toast } from 'sonner';
import { Check, ChevronDown, Trash2 } from 'lucide-react';
import { normalizeAppCode } from '@weldsuite/permissions';
import { Button } from '@weldsuite/ui/components/button';
import { SettingsSaveBar } from '@/components/settings/settings-save-bar';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@weldsuite/ui/components/command';
import { Switch } from '@weldsuite/ui/components/switch';
import { isReadyOffered } from '@/components/home/use-ready-items';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { useUserPreferences, useUpdateUserPreferences } from '@/hooks/queries/use-settings-queries';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { AppIcon } from '@/components/app-icon';
import {
  HOME_WIDGETS,
  WIDGETS_BY_MODULE,
  emptySlots,
  isWidgetEnabled,
  isWidgetOffered,
  widgetAppIcon,
  widgetApps,
  type NullableSlot,
} from '@/lib/home-widgets/registry';
import { WIDGET_MODULES, type HomeWidgetDefinition, type HomeWidgetSlot, type WidgetId, type WidgetModule } from '@/lib/home-widgets/types';
import { AppSettingsSkeleton } from '../skeletons';

const ALWAYS_INSTALLED = new Set<WidgetModule>(['analytics', 'weldagent']);

/** An app's canonical code: the App Store installs some under another one (WeldSocial as `social`). */
const appCodeOf = (code: string) => normalizeAppCode(code) ?? code;

/**
 * Widget search: every word must appear in the widget's name, its app or its
 * description (`keywords`, in that order), and a name match ranks first.
 * cmdk's own fuzzy match lets "agents" find "My tasks" ("assigned … tasks").
 */
function filterWidgets(_value: string, search: string, keywords?: string[]): number {
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  const [name = '', app = '', description = ''] = (keywords ?? []).map((k) => k.toLocaleLowerCase());
  const all = `${name} ${app} ${description}`;
  if (!words.every((w) => all.includes(w))) return 0;
  if (words.every((w) => name.includes(w))) return name.startsWith(words[0]) ? 1 : 0.8;
  if (words.every((w) => `${name} ${app}`.includes(w))) return 0.5;
  return 0.2;
}

function readSlotsFrom(prefs: ReturnType<typeof useUserPreferences>['data']): [NullableSlot, NullableSlot] {
  const persisted = prefs?.uiPreferences?.homeWidgets?.slots;
  if (!persisted) return emptySlots();
  return persisted.map((slot) => {
    if (!slot) return null;
    const def = HOME_WIDGETS[slot.widgetId as WidgetId];
    if (!def || !isWidgetEnabled(def.id)) return null;
    const parsed = def.schema.safeParse(slot.settings);
    return {
      widgetId: slot.widgetId as WidgetId,
      settings: parsed.success ? parsed.data : def.defaultSettings,
    } as HomeWidgetSlot;
  }) as [NullableSlot, NullableSlot];
}

function SlotEditor({
  slotIndex,
  value,
  onChange,
}: Readonly<{
  slotIndex: 0 | 1;
  value: NullableSlot;
  onChange: (next: NullableSlot) => void;
}>) {
  const { t } = useI18n();
  const tH = t.weldsuiteHome;
  const { data: installedApps } = useInstalledApps();
  // Only widgets of apps this workspace has (their pages are closed otherwise), and the current pick (TASK-1427).
  // Analytics and WeldAgent are part of every workspace, not apps it installs.
  const installed = installedApps ? new Set(installedApps.map((app) => appCodeOf(app.appCode))) : null;
  const isPickable = (w: HomeWidgetDefinition) =>
    isWidgetOffered(w) &&
    (ALWAYS_INSTALLED.has(w.module) || !installed || widgetApps(w).some((app) => installed.has(appCodeOf(app))) || w.id === value?.widgetId);

  const [pickerOpen, setPickerOpen] = React.useState(false);
  const pickerId = React.useId();

  const handlePickWidget = (id: string) => {
    setPickerOpen(false);
    const widgetId = id as WidgetId;
    const newDef = HOME_WIDGETS[widgetId];
    if (!newDef || !isWidgetEnabled(widgetId)) return;
    onChange({ widgetId, settings: newDef.defaultSettings });
  };

  const def = value ? HOME_WIDGETS[value.widgetId] : null;
  const SettingsForm = def?.SettingsForm;
  const Preview = def?.HomeRender;

  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-row items-center justify-between gap-2 min-w-0">
        <CardTitle className="min-w-0 truncate text-base">{slotIndex === 0 ? tH.settingsPage.slot1 : tH.settingsPage.slot2}</CardTitle>
        {value && (
          <Button variant="ghost" size="sm" onClick={() => onChange(null)} className="h-7 shrink-0 px-2 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:text-red-300 dark:hover:bg-red-950/40">
            <Trash2 className="h-3.5 w-3.5" />
            {tH.settingsPage.delete}
          </Button>
        )}
      </CardHeader>
      <CardContent className="min-w-0 space-y-5">
        <div>
          <Label id={`${pickerId}-label`} className="mb-2 block">{tH.settingsPage.pickWidget}</Label>
          {/* Searchable: every app has widgets, so the list is long. Only apps this deployment serves and the workspace has. */}
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                role="combobox"
                aria-expanded={pickerOpen}
                aria-labelledby={`${pickerId}-label ${pickerId}-value`}
                className="w-full justify-between font-normal"
              >
                <span id={`${pickerId}-value`} className="flex min-w-0 items-center gap-2">
                  {value ? (
                    <>
                      <AppIcon icon={widgetAppIcon(HOME_WIDGETS[value.widgetId].module)} className="h-4 w-4 shrink-0" />
                      <span className="truncate">{tH.widgets[value.widgetId].title}</span>
                    </>
                  ) : (
                    <span className="truncate text-muted-foreground">{tH.settingsPage.pickAWidget}</span>
                  )}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
              <Command filter={filterWidgets}>
                <CommandInput placeholder={tH.settingsPage.pickWidgetPlaceholder} />
                <CommandList className="max-h-[360px]">
                  <CommandEmpty>{tH.settingsPage.noWidgetFound}</CommandEmpty>
                  {WIDGET_MODULES.map((m: WidgetModule) => {
                    // Edition flags (4.F3): only widgets whose module this deployment serves.
                    const widgets = WIDGETS_BY_MODULE[m].filter(isPickable);
                    if (widgets.length === 0) return null;
                    return (
                      <CommandGroup key={m} heading={tH.groups[m]}>
                        {widgets.map((w) => {
                          const label = tH.widgets[w.id].title;
                          const disabled = !!w.disabled;
                          return (
                            <CommandItem
                              key={w.id}
                              value={w.id}
                              keywords={[label, tH.groups[m], tH.widgets[w.id].description]}
                              disabled={disabled}
                              onSelect={() => handlePickWidget(w.id)}
                              className="gap-2"
                            >
                              <AppIcon icon={widgetAppIcon(w.module)} className="h-4 w-4 shrink-0" />
                              <span className="min-w-0 truncate">{label}{disabled ? ` · ${tH.settingsPage.comingSoon}` : ''}</span>
                              <Check className={cn('ml-auto h-4 w-4 shrink-0', w.id === value?.widgetId ? 'opacity-100' : 'opacity-0')} />
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    );
                  })}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
          {value && (
            <p className="mt-1.5 text-xs text-muted-foreground">{tH.widgets[value.widgetId].description}</p>
          )}
        </div>

        {value && SettingsForm && Preview ? (
          <>
            <div className="min-w-0">
              <Label className="mb-2 block">{tH.settingsPage.settings}</Label>
              <SettingsForm
                value={value.settings as never}
                onChange={(next: unknown) => onChange({ widgetId: value.widgetId, settings: next as Record<string, unknown> })}
              />
            </div>
            <div className="min-w-0">
              <Label className="mb-2 block">{tH.settingsPage.preview}</Label>
              <Preview settings={value.settings as never} />
            </div>
          </>
        ) : (
          <div className="rounded-md border border-dashed bg-muted/20 px-4 py-8 text-center text-sm text-muted-foreground">
            {tH.settingsPage.previewEmpty}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function WeldsuiteSettingsForm() {
  const { t } = useI18n();
  const tH = t.weldsuiteHome;
  const prefsQuery = useUserPreferences();
  const update = useUpdateUserPreferences();

  const initial = React.useMemo(() => readSlotsFrom(prefsQuery.data), [prefsQuery.data]);
  const [slots, setSlots] = React.useState<[NullableSlot, NullableSlot]>(initial);
  const savedReady = prefsQuery.data?.uiPreferences?.homeReady !== false;
  const [ready, setReady] = React.useState(savedReady);
  const [dirty, setDirty] = React.useState(false);

  React.useEffect(() => {
    if (dirty) return;
    setSlots(initial);
    setReady(savedReady);
  }, [initial, savedReady, dirty]);

  if (prefsQuery.isLoading) return <AppSettingsSkeleton />;

  const setSlot = (i: 0 | 1) => (next: NullableSlot) => {
    setSlots((prev) => {
      const copy = [...prev] as [NullableSlot, NullableSlot];
      copy[i] = next;
      return copy;
    });
    setDirty(true);
  };

  const handleSave = async () => {
    try {
      await update.mutateAsync({
        uiPreferences: {
          homeWidgets: { slots },
          homeReady: ready,
        },
      });
      toast.success(tH.settingsPage.saved);
      setDirty(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tH.settingsPage.saveError);
    }
  };

  const handleCancel = () => {
    setSlots(initial);
    setReady(savedReady);
    setDirty(false);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{tH.settingsPage.title}</h1>
        <p className="text-muted-foreground">{tH.settingsPage.description}</p>
      </div>

      {isReadyOffered() && (
        <div className="flex items-center justify-between gap-6 rounded-xl border px-6 py-4">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor="home-ready">{tH.settingsPage.ready}</Label>
            <p id="home-ready-description" className="text-sm text-muted-foreground">
              {tH.settingsPage.readyDescription}
            </p>
          </div>
          <Switch
            id="home-ready"
            aria-describedby="home-ready-description"
            checked={ready}
            onCheckedChange={(on) => {
              setReady(on);
              setDirty(true);
            }}
          />
        </div>
      )}

      <div className="space-y-4">
        <SlotEditor slotIndex={0} value={slots[0]} onChange={setSlot(0)} />
        <SlotEditor slotIndex={1} value={slots[1]} onChange={setSlot(1)} />
      </div>

      <SettingsSaveBar
        dirty={dirty}
        saving={update.isPending}
        onSave={handleSave}
        onCancel={handleCancel}
        saveLabel={tH.settingsPage.save}
        cancelLabel={tH.settingsPage.cancel}
      />
    </div>
  );
}
