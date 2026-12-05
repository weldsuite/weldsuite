import { useSyncExternalStore } from 'react';
import { useBrandKit } from '@/hooks/queries/use-presentation-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useEditorEnv } from '../editor-env';
import type { SlidesController } from '../model/slides-controller';
import { PanelSection, PanelShell } from './panel-ui';

interface ThemePreset {
  id: string;
  colors: Record<string, string>;
  fonts: { heading: string; body: string };
}

const BASE = { hlink: '2563EB', folHlink: '7C3AED' };

/** The theme gallery: colour and font sets any deck can switch to; text and shapes follow, as when a PowerPoint theme changes. */
export const THEME_PRESETS: ThemePreset[] = [
  { id: 'office', colors: { dk1: '111827', lt1: 'FFFFFF', dk2: '1F2937', lt2: 'F3F4F6', accent1: '4F46E5', accent2: '0EA5E9', accent3: '10B981', accent4: 'F59E0B', accent5: 'EF4444', accent6: '8B5CF6', ...BASE }, fonts: { heading: 'Calibri', body: 'Calibri' } }, // i18n-ignore: font names
  { id: 'ocean', colors: { dk1: '0B1F33', lt1: 'FFFFFF', dk2: '123A5C', lt2: 'E6F0F8', accent1: '0077B6', accent2: '00B4D8', accent3: '48CAE4', accent4: '90E0EF', accent5: '023E8A', accent6: '03045E', ...BASE }, fonts: { heading: 'Trebuchet MS', body: 'Calibri' } }, // i18n-ignore: font names
  { id: 'forest', colors: { dk1: '10261A', lt1: 'FFFFFF', dk2: '1B4332', lt2: 'EAF4EC', accent1: '2D6A4F', accent2: '52B788', accent3: '95D5B2', accent4: 'D4A373', accent5: 'BC6C25', accent6: '606C38', ...BASE }, fonts: { heading: 'Georgia', body: 'Calibri' } }, // i18n-ignore: font names
  { id: 'sunset', colors: { dk1: '2B1B17', lt1: 'FFFFFF', dk2: '5A2A27', lt2: 'FDF0E6', accent1: 'E4572E', accent2: 'F3A712', accent3: 'A8C686', accent4: '669BBC', accent5: '8E3B46', accent6: 'EE964B', ...BASE }, fonts: { heading: 'Georgia', body: 'Verdana' } }, // i18n-ignore: font names
  { id: 'berry', colors: { dk1: '24112E', lt1: 'FFFFFF', dk2: '4A1942', lt2: 'F8EAF6', accent1: 'B5179E', accent2: '7209B7', accent3: 'F72585', accent4: '4361EE', accent5: '4CC9F0', accent6: '560BAD', ...BASE }, fonts: { heading: 'Trebuchet MS', body: 'Calibri' } }, // i18n-ignore: font names
  { id: 'mono', colors: { dk1: '000000', lt1: 'FFFFFF', dk2: '262626', lt2: 'F5F5F5', accent1: '404040', accent2: '737373', accent3: 'A3A3A3', accent4: 'D4D4D4', accent5: '171717', accent6: '525252', ...BASE }, fonts: { heading: 'Helvetica', body: 'Helvetica' } }, // i18n-ignore: font names
];

/** Colours and fonts as a swatch strip. */
function Strip({ colors }: { colors: Record<string, string> }) {
  return (
    <span className="flex h-5 overflow-hidden rounded border" aria-hidden>
      {['dk1', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'lt2'].map((slot) => (
        <span key={slot} className="flex-1" style={{ backgroundColor: `#${colors[slot]}` }} />
      ))}
    </span>
  );
}

/** Gallery of themes, and the workspace's brand kit when it has one. */
export function ThemesPanel({ controller: ctl }: { controller: SlidesController }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tt = t.weldslides.themes;
  const { preview } = useEditorEnv();
  const brand = useBrandKit();
  const ro = ctl.readOnly;
  const kit = !preview ? brand.data : null;

  return (
    <PanelShell title={tt.title} controller={ctl}>
      {kit && (
        <PanelSection title={tt.brandKit}>
          <button
            type="button"
            disabled={ro}
            onClick={() => ctl.applyTheme({ colors: kit.colors, fonts: { heading: kit.fonts.heading, body: kit.fonts.body } })}
            className="flex flex-col gap-1.5 rounded-lg border p-2 text-left hover:bg-accent disabled:opacity-50"
          >
            <Strip colors={{ ...THEME_PRESETS[0]!.colors, ...kit.colors }} />
            <span className="text-sm font-medium">{kit.name}</span>
            <span className="text-xs text-muted-foreground">
              {kit.fonts.heading} · {kit.fonts.body}
            </span>
          </button>
        </PanelSection>
      )}
      <PanelSection title={tt.themes}>
        <ul className="grid grid-cols-1 gap-2">
          {THEME_PRESETS.map((preset) => (
            <li key={preset.id}>
              <button type="button" disabled={ro} onClick={() => ctl.applyTheme({ colors: preset.colors, fonts: preset.fonts })} className="flex w-full flex-col gap-1.5 rounded-lg border p-2 text-left hover:bg-accent disabled:opacity-50">
                <Strip colors={preset.colors} />
                <span className="text-sm font-medium">{(tt.names as Record<string, string>)[preset.id] ?? preset.id}</span>
                <span className="text-xs text-muted-foreground">
                  {preset.fonts.heading} · {preset.fonts.body}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </PanelSection>
    </PanelShell>
  );
}
