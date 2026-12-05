import { useMemo, type ReactNode } from 'react';
import { MeetLabelsProvider, type MeetLabels } from '@weldsuite/weldmeet-ui/providers/meet-labels';
import { useI18n } from '@/lib/i18n/provider';
import { useDateLocale } from '@/lib/i18n/date-locale';

/**
 * Hands the @weldsuite/weldmeet-ui components (calls, meetings, the entity
 * list and its filter pills) their translated text and the Intl locale they
 * format dates, numbers and plurals in. The groups come whole from
 * `t.weldmeet`, which has the shape of the package's English defaults; the
 * connection indicator's text is WeldChat's, which it already showed.
 */
export function WeldmeetLabelsBridge({ children }: Readonly<{ children: ReactNode }>) {
  const { t } = useI18n();
  const { intlLocale } = useDateLocale();

  const labels = useMemo<MeetLabels>(() => {
    const inCall = t.weldmeet.inCall;
    return {
      common: inCall.common,
      leave: inCall.leave,
      recording: inCall.recording,
      header: inCall.header,
      controls: inCall.controls,
      permissionHelp: t.weldmeet.permissionHelp,
      preview: inCall.preview,
      connection: t.weldchat.calling.connection,
      tools: inCall.tools,
      chat: inCall.chat,
      chatNotification: inCall.chatNotification,
      emojiPicker: inCall.emojiPicker,
      peopleList: inCall.peopleList,
      peoplePanel: inCall.peoplePanel,
      admitGuests: inCall.admitGuests,
      hostControls: inCall.hostControls,
      effects: inCall.effects,
      participantMenu: inCall.participantMenu,
      tile: inCall.tile,
      rightPanel: inCall.rightPanel,
      shareLink: inCall.shareLink,
      roomView: inCall.roomView,
      invite: inCall.invite,
      connecting: inCall.connecting,
      entityList: t.weldmeet.entityList,
      filterPills: t.weldmeet.filterPills,
    };
  }, [t]);

  return (
    <MeetLabelsProvider labels={labels} locale={intlLocale}>
      {children}
    </MeetLabelsProvider>
  );
}
