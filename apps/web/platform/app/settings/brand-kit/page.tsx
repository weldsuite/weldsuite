/**
 * Settings → Workspace → Brand kit: the logos, theme colours and fonts the
 * workspace's presentations start from (new decks, templates, and "apply" in
 * the editor's theme gallery).
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import type { BrandKit, BrandKitInput } from '@weldsuite/app-api-client/schemas/presentations';
import { Button } from '@weldsuite/ui/components/button';
import { SettingsSaveBar } from '@/components/settings/settings-save-bar';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FormField } from '@weldsuite/ui/components/form-field';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Section } from '@/app/settings/apps/weldforms/settings-section';
import { FONTS } from '@/app/weldslides/editor/toolbar';
import { SourceResolver, driveSource } from '@/app/weldslides/files';
import { useBrandKit, useBrandKitMutations } from '@/hooks/queries/use-presentation-queries';
import { useFileUpload } from '@/hooks/use-file-upload';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { SettingsFormPageSkeleton } from '@/app/settings/skeletons';

const SLOTS = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'] as const;
const VARIANTS = ['light', 'dark', 'icon'] as const;
/** What each logo is judged on: these two stay light and dark in both themes. */
const LOGO_GROUND: Record<(typeof VARIANTS)[number], string> = { light: 'bg-white', dark: 'bg-neutral-900', icon: 'bg-muted/40' };

const HEX = /^[0-9A-Fa-f]{6}$/;
const MAX_LOGO_BYTES = 5 * 1024 * 1024;

/** The colours a new kit starts with: the editor's default theme. */
const DEFAULT_COLORS: Record<(typeof SLOTS)[number], string> = {
  dk1: '111827',
  lt1: 'FFFFFF',
  dk2: '1F2937',
  lt2: 'F3F4F6',
  accent1: '4F46E5',
  accent2: '0EA5E9',
  accent3: '10B981',
  accent4: 'F59E0B',
  accent5: 'EF4444',
  accent6: '8B5CF6',
  hlink: '2563EB',
  folHlink: '7C3AED',
};

/** The heading and body font a new kit starts with. */
const DEFAULT_FONT = 'Calibri'; // i18n-ignore: a font name

export default function BrandKitPage() {
  const { t } = useI18n();
  const tb = t.weldslides.brandKit;
  const kit = useBrandKit();
  if (kit.isLoading) return <SettingsFormPageSkeleton />;
  if (kit.error) return <ErrorState message={tb.loadFailed} onRetry={() => void kit.refetch()} retryLabel={tb.retry} />;
  // Keyed on the saved kit, so a save (or a change by someone else) resets the form to it.
  return <BrandKitForm key={kit.data?.updatedAt ?? 'new'} kit={kit.data ?? null} />;
}

function BrandKitForm({ kit }: { kit: BrandKit | null }) {
  const { t } = useI18n();
  const tb = t.weldslides.brandKit;
  const canManage = useCan('settings:manage');
  const { save, remove } = useBrandKitMutations();
  const { uploadFile, isUploading } = useFileUpload({ folder: 'weldslides', maxFileSize: MAX_LOGO_BYTES, allowedTypes: ['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp'] });
  // What the form starts from (the saved kit, or the defaults): Cancel goes back to it.
  const initial = useMemo(
    () => ({
      name: kit?.name ?? '',
      logos: kit?.logos ?? [],
      colors: { ...DEFAULT_COLORS, ...kit?.colors } as Record<string, string>,
      heading: kit?.fonts.heading ?? DEFAULT_FONT,
      body: kit?.fonts.body ?? DEFAULT_FONT,
    }),
    [kit],
  );
  const [name, setName] = useState(initial.name);
  const [logos, setLogos] = useState<BrandKitInput['logos']>(initial.logos);
  const [colors, setColors] = useState<Record<string, string>>(initial.colors);
  const [heading, setHeading] = useState(initial.heading);
  const [body, setBody] = useState(initial.body);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const picking = useRef<(typeof VARIANTS)[number]>('light');
  const input = useRef<HTMLInputElement>(null);

  const invalid = useMemo(() => SLOTS.filter((slot) => !HEX.test(colors[slot] ?? '')), [colors]);
  const ready = name.trim().length > 0 && invalid.length === 0 && heading.trim() && body.trim();
  const ro = !canManage;
  const dirty = JSON.stringify({ name, logos, colors, heading, body }) !== JSON.stringify(initial);
  const cancel = () => {
    setName(initial.name);
    setLogos(initial.logos);
    setColors(initial.colors);
    setHeading(initial.heading);
    setBody(initial.body);
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    const uploaded = await uploadFile(file);
    if (!uploaded) {
      toast.error(tb.uploadFailed);
      return;
    }
    const variant = picking.current;
    setLogos((list) => [...list.filter((l) => l.variant !== variant), { fileId: uploaded.id, variant }]);
  };

  const submit = () => {
    if (!ready) return;
    save.mutate(
      { name: name.trim(), logos, colors: colors as BrandKitInput['colors'], fonts: { heading: heading.trim(), body: body.trim(), ...(kit?.fonts.files ? { files: kit.fonts.files } : {}) } },
      { onSuccess: () => toast.success(tb.saved), onError: () => toast.error(tb.saveFailed) },
    );
  };

  return (
    <form
      id="brand-kit"
      className="min-w-0 space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{tb.title}</h1>
        <p className="text-muted-foreground">{tb.description}</p>
      </div>
      {ro && <InfoBanner variant="info">{tb.readOnly}</InfoBanner>}

      <Section title={tb.general}>
        <FormField label={tb.name} htmlFor="brand-name">
          <Input id="brand-name" className="max-w-md" value={name} maxLength={200} placeholder={tb.namePlaceholder} disabled={ro} onChange={(e) => setName(e.target.value)} />
        </FormField>
      </Section>

      <Section title={tb.logos}>
        <input
          ref={input}
          type="file"
          className="sr-only"
          tabIndex={-1}
          accept="image/png,image/jpeg,image/svg+xml,image/webp"
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <ul className="grid gap-3 sm:grid-cols-3">
          {VARIANTS.map((variant) => {
            const logo = logos.find((l) => l.variant === variant);
            return (
              <li key={variant} className="flex flex-col gap-2 rounded-lg border p-3">
                <span className="text-sm font-medium">{tb.logoVariants[variant]}</span>
                <span className={`flex h-20 items-center justify-center rounded border ${LOGO_GROUND[variant]}`}>
                  {logo ? <LogoImage fileId={logo.fileId} /> : null}
                </span>
                {!ro && (
                  <span className="flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isUploading}
                      onClick={() => {
                        picking.current = variant;
                        input.current?.click();
                      }}
                    >
                      {logo ? tb.replaceLogo : tb.uploadLogo}
                    </Button>
                    {logo && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setLogos((list) => list.filter((l) => l.variant !== variant))}>
                        {tb.removeLogo}
                      </Button>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title={tb.colors}>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SLOTS.map((slot) => {
            const value = colors[slot] ?? '';
            const bad = !HEX.test(value);
            return (
              <li key={slot}>
                <FormField label={tb.slots[slot]} htmlFor={`brand-${slot}`} error={bad ? tb.invalidColor : undefined}>
                  <span className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label={tb.slots[slot]}
                      className="size-9 shrink-0 cursor-pointer rounded border bg-transparent p-0.5 disabled:cursor-not-allowed"
                      value={bad ? '#000000' : `#${value}`}
                      disabled={ro}
                      onChange={(e) => setColors((c) => ({ ...c, [slot]: e.target.value.slice(1).toUpperCase() }))}
                    />
                    <Input id={`brand-${slot}`} className="font-mono" value={value} maxLength={6} disabled={ro} aria-invalid={bad} onChange={(e) => setColors((c) => ({ ...c, [slot]: e.target.value.replace(/[^0-9A-Fa-f]/g, '').toUpperCase() }))} />
                  </span>
                </FormField>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title={tb.fonts}>
        <datalist id="brand-fonts">
          {FONTS.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={tb.heading} htmlFor="brand-heading">
            <Input id="brand-heading" list="brand-fonts" value={heading} maxLength={100} disabled={ro} onChange={(e) => setHeading(e.target.value)} style={{ fontFamily: heading }} />
          </FormField>
          <FormField label={tb.body} htmlFor="brand-body">
            <Input id="brand-body" list="brand-fonts" value={body} maxLength={100} disabled={ro} onChange={(e) => setBody(e.target.value)} style={{ fontFamily: body }} />
          </FormField>
        </div>
      </Section>

      {!ro && kit ? (
        <div>
          <Button type="button" variant="ghost" className="text-destructive" disabled={remove.isPending} onClick={() => setConfirmRemove(true)}>
            {tb.remove}
          </Button>
        </div>
      ) : null}
      {!ro && (
        <SettingsSaveBar
          formId="brand-kit"
          dirty={dirty}
          saving={save.isPending}
          saveDisabled={!ready || isUploading}
          onCancel={cancel}
          saveLabel={tb.save}
        />
      )}

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={tb.removeTitle}
        description={tb.removeDescription}
        confirmLabel={tb.remove}
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              setConfirmRemove(false);
              toast.success(tb.removed);
            },
            onError: () => toast.error(tb.saveFailed),
          })
        }
      />
    </form>
  );
}

/** A logo from WeldDrive, which needs the member's token, so it is fetched and shown from a blob. */
function useLogoResolver(): SourceResolver {
  const { getToken } = useAuth();
  const [resolver] = useState(() => new SourceResolver(() => getToken()));
  useEffect(() => () => resolver.dispose(), [resolver]);
  useSyncExternalStore(resolver.subscribe, resolver.getVersion);
  return resolver;
}

function LogoImage({ fileId }: { fileId: string }) {
  const resolver = useLogoResolver();
  const url = resolver.resolve(driveSource(fileId));
  return url ? <img src={url} alt="" className="max-h-16 max-w-full object-contain" /> : null;
}
