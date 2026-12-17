/** Every string the minimized call widget and its pop-out show; each module passes its own wording. */
export interface MinimizedCallWidgetLabels {
  turnOnMicrophone: string;
  turnOffMicrophone: string;
  turnOnCamera: string;
  turnOffCamera: string;
  stopSharing: string;
  shareScreen: string;
  lowerHand: string;
  raiseHand: string;
  moreOptions: string;
  /** "Open meeting" / "Open call": back to the full call view. */
  open: string;
  copyJoiningInfo: string;
  popOut: string;
  hide: string;
  /** "Leave meeting" / "Leave call": the hangup button. */
  leave: string;
  you: string;
  participant: string;
  /** Shown while the local participant is the only one in the call. */
  waitingForOthers: string;
  /** Shown while the call is still being set up. */
  connecting: string;
  youArePresenting: string;
  /** `{name}` is the presenter. */
  screenOf: string;
  /** `{count}` people did not fit in the pop-out window. */
  moreParticipants: string;
}
