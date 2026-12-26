
import { useEffect, useRef } from 'react';
import { usePathname } from '@/lib/router';
import { cn } from '@/lib/utils';
import { Loader2, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { CustomerDetailView } from '@/components/customer-detail';
import { useObjectPanel } from '@/components/object-panel';
import { isApiError } from '@weldsuite/api-client';
import { useEnsurePersonForEmail, usePeopleByEmails } from '@/components/objects/person/use-person-data';
import { useI18n } from '@/lib/i18n/provider';

interface CustomerDetailPanelProps {
  email: string;
  name?: string;
  company?: string;
  phone?: string;
  notes?: string;
  customerId?: string;
  listId?: string;
  isOpen: boolean;
  onClose: () => void;
  onCompose?: (email: string) => void;
  onFieldChange?: (field: string, value: string) => void;
  topOffset?: string;
  width?: string;
  useSharedComponent?: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

/**
 * Bridge a resolved person id onto the global object-panel stack.
 *
 * `PersonPanel` (via `EntityDetailView`) is an in-flow flex sibling meant to
 * be mounted by `ObjectPanelHost` next to `ModuleContent`. Rendering it
 * inline inside mail/message content parks it under the email body instead
 * of on the right — so we drive the host instead of mounting the panel here.
 */
function usePersonObjectPanelBridge({
  personId,
  isOpen,
  onClose,
}: {
  personId: string | null;
  isOpen: boolean;
  onClose: () => void;
}) {
  const { open, closeAll, stack } = useObjectPanel();
  // Only reverse-sync after we've observed our person on the stack, so the
  // brief empty-stack window between `open()` and the jotai update doesn't
  // immediately bounce `onClose()`.
  const wasOnStackRef = useRef(false);

  useEffect(() => {
    if (!personId) return;

    if (isOpen) {
      open({ type: 'person', id: personId });
      return;
    }

    if (wasOnStackRef.current) {
      closeAll();
      wasOnStackRef.current = false;
    }
  }, [isOpen, personId, open, closeAll]);

  useEffect(() => {
    if (!isOpen || !personId) return;

    const onStack = stack.some((h) => h.type === 'person' && h.id === personId);
    if (onStack) {
      wasOnStackRef.current = true;
      return;
    }

    if (wasOnStackRef.current) {
      wasOnStackRef.current = false;
      onClose();
    }
  }, [stack, isOpen, personId, onClose]);
}

/**
 * The person behind a mail address. An address nobody has met yet gets a
 * person outside WeldCRM (`inCrm: false`): opening someone's details never
 * adds them to WeldCRM, the panel's "Add to CRM" button does.
 */
function useMailPerson({ email, name, enabled }: { email: string; name?: string; enabled: boolean }) {
  const lookup = usePeopleByEmails(enabled ? [email] : [], enabled);
  const found = lookup.data?.data?.[0]?.id ?? null;
  const ensure = useEnsurePersonForEmail();
  const { mutate: ensurePerson } = ensure;
  // One create per email each time the panel opens.
  const attemptedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      attemptedFor.current = null;
      return;
    }
    // `isFetching`, not `isLoading`: an older empty answer in the cache says
    // nothing about a person the server stored since.
    if (!lookup.isSuccess || lookup.isFetching || found || attemptedFor.current === email) return;
    attemptedFor.current = email;
    const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
    ensurePerson({
      firstName: parts[0] ?? email.split('@')[0] ?? email,
      lastName: parts.slice(1).join(' ') || undefined,
      email,
      inCrm: false,
    });
  }, [enabled, lookup.isSuccess, lookup.isFetching, found, email, name, ensurePerson]);

  // A 409 means the person exists by now; the lookup is read again, so keep waiting for it.
  const conflict = isApiError(ensure.error) && ensure.error.status === 409;
  const createFailed = ensure.isError && !conflict && ensure.variables?.email === email;
  return { personId: found, failed: !found && (lookup.isError || createFailed) };
}

export function CustomerDetailPanel({
  email,
  name,
  customerId,
  listId,
  isOpen,
  onClose,
  onCompose,
  topOffset = '117px',
  width = '500px',
  isExpanded,
  onToggleExpand,
}: Readonly<CustomerDetailPanelProps>) {
  const { t } = useI18n();
  const pathname = usePathname();
  const returnUrl = encodeURIComponent(pathname);

  const { personId: resolvedPersonId, failed: personLookupFailed } = useMailPerson({
    email,
    name,
    enabled: isOpen && !customerId && !!email,
  });
  const effectiveId = customerId || resolvedPersonId;

  // Detect entity type from ID prefix. Person IDs are minted via
  // `generateId('person')` (→ `person_…`); anything else is treated as a
  // customer. A missing `customerId` means we resolved the id from an email,
  // which is always a person.
  const entityType =
    effectiveId?.startsWith('person_') || !customerId ? 'contact' : 'customer';

  const personIdForBridge =
    entityType === 'contact' && effectiveId ? effectiveId : null;

  usePersonObjectPanelBridge({
    personId: personIdForBridge,
    isOpen: isOpen && !!personIdForBridge,
    onClose,
  });

  // Show loading shell while resolving person, or error if resolution failed.
  if (!effectiveId) {
    if (!isOpen) return null;
    return (
      <div
        className={cn(
          'fixed bg-background z-50 flex flex-col border-l border-border',
          'inset-0 md:inset-auto md:right-0 md:top-[var(--app-header-height,60px)] md:bottom-0',
          'animate-in slide-in-from-right fade-in-50 duration-300',
        )}
        style={{ width }}
      >
        <div className="flex items-center justify-between px-4 h-[56px] border-b border-border">
          {personLookupFailed ? (
            <span className="text-sm text-muted-foreground">{t.mail.customerPanel.couldNotLoadPerson}</span>
          ) : (
            <div className="flex items-center gap-2.5">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              <span className="text-sm text-muted-foreground">{t.mail.customerPanel.loadingPerson}</span>
            </div>
          )}
          <Button aria-label={t.common.actions.close} variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // People open through ObjectPanelHost (see bridge above). Nothing to mount
  // inline — mounting PersonPanel here would place it under the email body.
  if (entityType === 'contact') {
    return null;
  }

  return (
    <CustomerDetailView
      customerId={effectiveId}
      entityType={entityType}
      mode="panel"
      isOpen={isOpen}
      onClose={onClose}
      width={width}
      topOffset={topOffset}
      listId={listId}
      returnUrl={returnUrl}
      onCompose={onCompose ? () => onCompose(email) : undefined}
      isExpanded={isExpanded}
      onToggleExpand={onToggleExpand}
    />
  );
}
