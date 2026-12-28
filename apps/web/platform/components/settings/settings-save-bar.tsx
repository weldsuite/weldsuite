import { FloatingSaveBar, type FloatingSaveBarProps } from '@weldsuite/ui/components/floating-save-bar';
import { UnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';

/**
 * The save bar of a settings page, which also asks before someone leaves the
 * page (or its tab) with unsaved changes. Use this one rather than a bare
 * `FloatingSaveBar`, unless the page asks itself.
 */
export function SettingsSaveBar(props: Readonly<FloatingSaveBarProps>) {
  return (
    <>
      <UnsavedChangesGuard dirty={props.dirty} />
      <FloatingSaveBar {...props} />
    </>
  );
}
