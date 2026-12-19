
import { useId, useState } from 'react';
import { Check, ListPlus, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { useI18n } from '@/lib/i18n/provider';
import { formatScopeLabel } from '@/lib/apps/scope-labels';
import { customFieldKey, type UserAppCustomField } from '@/lib/apps/custom-fields';
import { getEntityTypeLabel, getFieldTypeLabel } from '@/app/settings/custom-fields/entity-types';

interface UserAppConsentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appName: string;
  /** Scopes to list — `requestedScopes` for a fresh install, `pendingScopes` for an update. */
  scopes: string[];
  /**
   * Custom fields the approval adds: all the manifest declares for an install,
   * `pendingCustomFields` for an update.
   */
  customFields?: UserAppCustomField[];
  mode: 'install' | 'update';
  onConfirm: () => void | Promise<void>;
}

/**
 * Shared consent dialog for WeldApps scope approval. Used by the App Store's
 * "Custom apps" section (initial install + re-approving an updated version's
 * new scopes) and by the "My apps" developer UI's install-in-workspace
 * shortcut, so the copy and scope formatting stay identical everywhere a
 * member is asked to approve what a WeldApp can access.
 */
export function UserAppConsentDialog({
  open,
  onOpenChange,
  appName,
  scopes,
  customFields = [],
  mode,
  onConfirm,
}: Readonly<UserAppConsentDialogProps>) {
  const { t, format } = useI18n();
  const wa = t.weldapps;
  const fieldStrings = t.settings.customFields;
  const fieldsHeadingId = useId();
  const scopeLabels = wa.scopes as unknown as Record<string, string>;
  const [pending, setPending] = useState(false);

  const handleConfirm = async () => {
    setPending(true);
    try {
      await onConfirm();
    } finally {
      setPending(false);
    }
  };

  const title = mode === 'install'
    ? format(wa.consent.installTitle, { name: appName })
    : format(wa.consent.updateTitle, { name: appName });
  const scopeDescription = mode === 'install' ? wa.consent.installDescription : wa.consent.updateDescription;
  // With no scopes to approve, the dialog is only about the fields.
  const description = scopes.length === 0 && customFields.length > 0 ? wa.consent.fieldsOnlyDescription : scopeDescription;
  const confirmLabel = mode === 'install' ? wa.consent.approveAndInstall : wa.consent.approve;

  return (
    <Dialog open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-y-auto overscroll-contain space-y-4 py-2">
          {scopes.length > 0 && (
            <ul className="space-y-2">
              {scopes.map((scope) => (
                <li key={scope} className="flex items-center gap-2 text-sm text-foreground">
                  <Check className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  <span>{formatScopeLabel(scopeLabels, scope)}</span>
                </li>
              ))}
            </ul>
          )}
          {customFields.length > 0 && (
            <section aria-labelledby={fieldsHeadingId} className="space-y-2">
              <h3 id={fieldsHeadingId} className="text-sm font-medium text-foreground">
                {wa.consent.customFieldsTitle}
              </h3>
              <p className="text-xs text-muted-foreground">{wa.consent.customFieldsDescription}</p>
              <ul className="space-y-2">
                {customFields.map((field) => (
                  <li key={customFieldKey(field)} className="flex items-start gap-2 text-sm text-foreground">
                    <ListPlus className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      {field.name}{' '}
                      <span className="text-muted-foreground">
                        {format(wa.consent.customFieldDetails, {
                          entity: getEntityTypeLabel(fieldStrings, field.entityType),
                          type: getFieldTypeLabel(fieldStrings, field.fieldType),
                        })}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
            {wa.consent.cancel}
          </Button>
          <Button type="button" disabled={pending} onClick={handleConfirm}>
            {pending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
