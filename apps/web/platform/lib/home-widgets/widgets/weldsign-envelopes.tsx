import { FileSignature, Send } from 'lucide-react';
import { useSignEnvelopes } from '@/hooks/queries/use-weldsign-queries';
import { useI18n } from '@/lib/i18n/provider';
import { listWidget, shortDate } from '../list-widget';

/** Requests where it is the signed-in member's turn to sign, with who sent them and when they expire. */
export const weldsignActionWidget = listWidget({
  id: 'weldsign-action',
  module: 'weldsign',
  icon: FileSignature,
  emptyKind: 'sign-action',
  columns: (h) => ({ title: h.document, meta: h.expires }),
  useRows: (maxCount) => {
    const { t, format } = useI18n();
    const query = useSignEnvelopes('action_required');
    const rows = query.envelopes.slice(0, maxCount).map((e) => ({
      id: e.id,
      title: e.title || t.weldsuiteHome.cards.untitled,
      subtitle: e.senderName ? format(t.weldsuiteHome.cards.fromSender, { name: e.senderName }) : undefined,
      meta: shortDate(e.expiresAt),
      href: `/weldsign/${e.id}`,
    }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});

/** Requests out for signature, with how many signers have signed. */
export const weldsignOutWidget = listWidget({
  id: 'weldsign-out',
  module: 'weldsign',
  icon: Send,
  emptyKind: 'sign-out',
  columns: (h) => ({ title: h.document, meta: h.sent }),
  useRows: (maxCount) => {
    const { t, format } = useI18n();
    const query = useSignEnvelopes('in_progress');
    const rows = query.envelopes.slice(0, maxCount).map((e) => ({
      id: e.id,
      title: e.title || t.weldsuiteHome.cards.untitled,
      subtitle: format(t.weldsuiteHome.cards.signedOf, { signed: e.recipients.signed, total: e.recipients.signers }),
      meta: shortDate(e.sentAt),
      href: `/weldsign/${e.id}`,
    }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});
