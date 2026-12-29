import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { Provider } from 'jotai';
import { act, renderHook } from '@testing-library/react';
import { draftText, useComposerDraft, useEmailComposerBox, withDraftMode, withDraftText } from './composer-drafts';

const wrapper = ({ children }: { children: ReactNode }) => <Provider>{children}</Provider>;

function setup() {
  return renderHook(
    () => {
      const [draft, update] = useComposerDraft('dconv_1', { tab: 'reply', mode: 'reply' });
      return { draft, update, box: useEmailComposerBox('dconv_1') };
    },
    { wrapper },
  ).result;
}

describe('the email reply box', () => {
  it('has the text again when it is closed and opened', () => {
    const hook = setup();
    act(() => hook.current.box.open({ tab: 'reply', mode: 'reply' }));
    act(() => hook.current.update((draft) => withDraftText(draft, { body: 'Half a reply' })));
    act(() => hook.current.box.close());
    expect(hook.current.box.box).toBeNull();
    act(() => hook.current.box.open({ tab: 'reply', mode: 'replyAll' }));
    expect(draftText(hook.current.draft).body).toBe('Half a reply');
  });

  it('never shows a kept note, or a forward, in a reply to the customer', () => {
    const hook = setup();
    act(() => hook.current.box.open({ tab: 'note', mode: 'reply' }));
    act(() => hook.current.update((draft) => withDraftText({ ...draft, tab: 'note' }, { body: 'He never pays' })));
    act(() => hook.current.box.close());
    act(() => hook.current.box.open({ tab: 'reply', mode: 'forward' }));
    expect(draftText(hook.current.draft).body).toBe('');
    act(() => hook.current.update((draft) => withDraftText(draft, { body: 'Look at this one' })));
    act(() => hook.current.box.open({ tab: 'reply', mode: 'reply' }));
    expect(draftText(hook.current.draft).body).toBe('');
    act(() => hook.current.box.open({ tab: 'note', mode: 'reply' }));
    expect(draftText(hook.current.draft).body).toBe('He never pays');
  });
});

describe('withDraftMode', () => {
  it('leaves both texts alone when the other mode has its own', () => {
    const hook = setup();
    const reply = withDraftText(hook.current.draft, { body: 'reply' });
    const note = withDraftText({ ...reply, tab: 'note' }, { body: 'note' });
    const back = withDraftMode(note, { tab: 'reply' });
    expect(draftText(back).body).toBe('reply');
    expect(draftText(withDraftMode(back, { tab: 'note' })).body).toBe('note');
  });
});
