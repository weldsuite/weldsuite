'use client';

import type { ReactNode } from 'react';
import { FloatingSaveBar } from '@weldsuite/ui/components/floating-save-bar';
import { cn } from '@weldsuite/ui/lib/utils';

export interface SettingsPageProps {
  title: ReactNode;
  description?: ReactNode;
  /** Enables Save (and Cancel): there are unsaved edits. */
  hasChanges: boolean;
  saving: boolean;
  onSave: () => void;
  /** Shows a Cancel button that discards the edits. */
  onCancel?: () => void;
  /** Defaults to the `save` label of `UiLabelsProvider`. */
  saveLabel?: string;
  /** Defaults to the `cancel` label of `UiLabelsProvider`. */
  cancelLabel?: string;
  /**
   * `screen` (default): the page is the whole screen, with a bordered title
   * bar and its own scrolling, centred column. `column`: a layout already gives
   * the page its column and padding (a settings frame with a column of pages
   * beside it), so the title heads the page and the sections fill the column.
   */
  variant?: 'screen' | 'column';
  children: ReactNode;
}

/**
 * A settings form page: a header with title and description, `max-w-2xl`
 * sections built from `SettingsSection` and `SettingRow`, and Save (enabled
 * while there are changes) with Cancel in a `FloatingSaveBar` at the bottom of
 * the screen.
 */
export function SettingsPage({
  title,
  description,
  hasChanges,
  saving,
  onSave,
  onCancel,
  saveLabel,
  cancelLabel,
  variant = 'screen',
  children,
}: Readonly<SettingsPageProps>) {
  if (variant === 'column') {
    return (
      <div className="space-y-10">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="text-muted-foreground">{description}</p>}
        </div>
        {children}
        <FloatingSaveBar
          dirty={hasChanges}
          saving={saving}
          onSave={onSave}
          onCancel={onCancel}
          saveLabel={saveLabel}
          cancelLabel={cancelLabel}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b px-4 py-3">
        <h1 className="text-lg font-semibold">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-10 px-4 py-10">
          {children}
          <FloatingSaveBar
            // The column's content width (max-w-2xl less its padding), also when the bar shows in a layout's dock.
            className="mx-auto max-w-[640px]"
            dirty={hasChanges}
            saving={saving}
            onSave={onSave}
            onCancel={onCancel}
            saveLabel={saveLabel}
            cancelLabel={cancelLabel}
          />
        </div>
      </div>
    </div>
  );
}

export interface SettingsSectionProps {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** A titled group of settings. */
export function SettingsSection({ title, description, children, className }: Readonly<SettingsSectionProps>) {
  return (
    <section className={cn('space-y-4', className)}>
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{title}</h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

export interface SettingRowProps {
  label: ReactNode;
  description?: ReactNode;
  /** The control on the right (Switch, Select…). */
  children: ReactNode;
  className?: string;
  /**
   * The control's id: the label becomes its `<label>`, so the control needs
   * no `aria-label`. Point the control's `aria-describedby` at
   * `descriptionId` to have the description read with it.
   */
  htmlFor?: string;
  /** The description's id, for the control's `aria-describedby`. */
  descriptionId?: string;
}

/** A labelled row with its control on the right. */
export function SettingRow({
  label,
  description,
  children,
  className,
  htmlFor,
  descriptionId,
}: Readonly<SettingRowProps>) {
  return (
    <div className={cn('flex items-center justify-between gap-6', className)}>
      <div className="space-y-1">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="block text-sm font-medium">
            {label}
          </label>
        ) : (
          <p className="text-sm font-medium">{label}</p>
        )}
        {description && (
          <p id={descriptionId} className="text-sm text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
