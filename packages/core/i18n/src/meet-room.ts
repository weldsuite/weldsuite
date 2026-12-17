/**
 * The meeting room's text for an app that does not load the catalogs: the
 * meet portal, WeldMeet's guest page. The room is @weldsuite/weldmeet-ui
 * (its `MeetLabels`) on top of @weldsuite/ui (its `UiLabels`); the platform
 * hands both their text from `t.weldmeet`, `t.weldchat` and `t.common` (its
 * WeldmeetLabelsBridge and AccessibilityBridge). This picks the same groups
 * from one language's modules, so a portal's namespace (`meetPortal`) carries
 * them and the translation memory, keyed by the English text, fills them in
 * for every other language its `pnpm i18n:translate write` files cover.
 *
 * It lives outside `locales/` because it is a function, not text. The meeting
 * list's groups (`entityList`, `filterPills`) are left out: no guest sees them.
 */
import type { common as englishCommon } from './locales/en/common';
import type { weldchat as englishWeldchat } from './locales/en/weldchat';
import type { weldmeet as englishWeldmeet } from './locales/en/weldmeet';

/** One language's modules the room's text comes from. */
export interface MeetRoomSources {
  weldmeet: typeof englishWeldmeet;
  weldchat: typeof englishWeldchat;
  common: typeof englishCommon;
}

/** `room` has the shape of weldmeet-ui's `MeetLabels` (less the list groups); `ui` the base of @weldsuite/ui's `UiLabels`. */
export function meetRoomText({ weldmeet, weldchat, common }: MeetRoomSources) {
  const inCall = weldmeet.inCall;
  return {
    room: {
      common: inCall.common,
      leave: inCall.leave,
      recording: inCall.recording,
      header: inCall.header,
      controls: inCall.controls,
      permissionHelp: weldmeet.permissionHelp,
      preview: inCall.preview,
      connection: weldchat.calling.connection,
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
    },
    ui: {
      close: common.actions.close,
      search: common.actions.search,
      send: common.a11y.send,
      back: common.actions.back,
      dismiss: common.actions.dismiss,
      retry: common.actions.retry,
      loading: common.labels.loading,
      loadError: common.labels.loadError,
      confirm: common.actions.confirm,
      cancel: common.actions.cancel,
      save: common.actions.save,
      remove: common.actions.remove,
    },
  };
}
