import { describe, expect, it } from 'vitest';
import { composeFileKey, draftAttachmentId, filesOfDraft, isStoredFile } from './compose-file';
import { forwardOf, forwardOfDraft, forwardRequest, withForwardChoices } from './forwarded-original';

describe('files of a draft', () => {
  it('come back from the draft as they were attached', () => {
    const id = draftAttachmentId({
      filename: 'résumé & plan?.pdf',
      contentType: 'application/pdf',
      size: 12,
      fileKey: 'workspaces/org/mail-attachments/a/1_r_sum_.pdf',
    });
    expect(filesOfDraft([id])).toEqual({
      files: [
        {
          name: 'résumé & plan?.pdf',
          type: 'application/pdf',
          size: 12,
          fileKey: 'workspaces/org/mail-attachments/a/1_r_sum_.pdf',
        },
      ],
      otherIds: [],
    });
  });

  it('leaves alone what was attached some other way', () => {
    expect(filesOfDraft(['mupl_abc', 'x?size=1', '?name=a&size=1'])).toEqual({
      files: [],
      otherIds: ['mupl_abc', 'x?size=1', '?name=a&size=1'],
    });
    expect(filesOfDraft(null)).toEqual({ files: [], otherIds: [] });
  });

  it('are told apart by their key', () => {
    const picked = new File(['a'], 'a.txt', { lastModified: 5 });
    const stored = { name: 'a.txt', type: 'text/plain', size: 1, fileKey: 'k' };
    expect([isStoredFile(picked), isStoredFile(stored)]).toEqual([false, true]);
    expect([composeFileKey(picked), composeFileKey(stored)]).toEqual(['a.txt:1:5', 'k']);
  });
});

describe('the forward a draft holds', () => {
  const draft = { isForward: true, originalMessageId: 'msg_1' };

  it('keeps which files were removed, without a trace in the text', () => {
    const forward = { messageId: 'msg_1', asAttachment: true, excludedAttachmentIds: ['att_1'] };
    const saved = withForwardChoices('<p>FYI</p>', forward);
    expect(saved).not.toBe('<p>FYI</p>');
    expect(forwardOfDraft(draft, saved)).toEqual({ forward, html: '<p>FYI</p>' });
  });

  it('is the whole original when nothing was chosen', () => {
    expect(withForwardChoices('<p>FYI</p>', forwardOf('msg_1'))).toBe('<p>FYI</p>');
    expect(forwardOfDraft(draft, '<p>FYI</p>')).toEqual({ forward: forwardOf('msg_1'), html: '<p>FYI</p>' });
    expect(forwardOfDraft(draft, 'a<span data-weld-forward="%7B"></span>')).toEqual({ forward: forwardOf('msg_1'), html: 'a' });
  });

  it('is nothing for another draft', () => {
    expect(withForwardChoices('a', null)).toBe('a');
    expect(forwardOfDraft({ isForward: null, originalMessageId: null }, 'a')).toEqual({ forward: null, html: 'a' });
  });

  it('only names what differs in the request', () => {
    expect(forwardRequest(forwardOf('msg_1'))).toMatchObject({ excludeAttachmentIds: undefined, asAttachment: undefined });
    expect(forwardRequest({ messageId: 'm', asAttachment: false, excludedAttachmentIds: ['a'] })).toMatchObject({
      excludeAttachmentIds: ['a'],
    });
  });
});
