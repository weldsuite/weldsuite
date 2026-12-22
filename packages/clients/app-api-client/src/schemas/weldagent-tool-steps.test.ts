import { describe, expect, it } from 'vitest';
import { encodeVisualMarker, extractVisuals, replyToPlainText, splitReplyParts } from './chat-visuals';
import { encodeQuestionMarker, splitQuestionMarkers } from './weldagent-questions';
import { encodeToolStepMarker, type ReplyToolStep } from './weldagent-tool-steps';

const step = (id: string, state: ReplyToolStep['state'], name = 'list_tasks'): ReplyToolStep => ({ id, name, state });
const marker = (...args: Parameters<typeof step>) => encodeToolStepMarker(step(...args));

describe('tool steps in a streamed reply', () => {
  it('replaces a running step with its outcome and groups the tools used in a row', () => {
    const raw = `Let me look.${marker('a', 'running')}${marker('a', 'done')}${marker('b', 'running')}\n\n`;
    expect(splitReplyParts(raw).parts).toEqual([
      { kind: 'text', text: 'Let me look.' },
      { kind: 'tools', steps: [step('a', 'done'), step('b', 'running')] },
    ]);
  });

  it('starts a new group after text or a visual', () => {
    const visual = encodeVisualMarker({ type: 'stats', items: [{ label: 'Open', value: '3' }] });
    const raw = `${marker('a', 'done')}First.${marker('b', 'done')}${visual}${marker('c', 'failed')}`;
    expect(splitReplyParts(raw).parts.map((part) => part.kind)).toEqual(['tools', 'text', 'tools', 'visual', 'tools']);
  });

  it('keeps two calls apart when a provider reuses an id', () => {
    const raw = `${marker('a', 'running')}${marker('a', 'done')}${marker('a', 'running')}${marker('a', 'failed')}`;
    expect(splitReplyParts(raw).parts).toEqual([{ kind: 'tools', steps: [step('a', 'done'), step('a', 'failed')] }]);
  });

  it('shows an outcome whose start was not seen, and drops a step it cannot read or that is still arriving', () => {
    expect(splitReplyParts(marker('a', 'done')).parts).toEqual([{ kind: 'tools', steps: [step('a', 'done')] }]);
    expect(splitReplyParts('Hi\u001etool:{"id":"a","name":"x","state":"odd"}\u001e').parts).toEqual([
      { kind: 'text', text: 'Hi' },
    ]);
    expect(splitReplyParts(`Hi${marker('a', 'running').slice(0, 12)}`).parts).toEqual([{ kind: 'text', text: 'Hi' }]);
  });

  it('stays out of the plain text, the history sent to the model and a WeldChat message', () => {
    const raw = `${marker('a', 'done')}Two tasks.`;
    expect(replyToPlainText(raw, { detail: 'data' })).toBe('Two tasks.');
    expect(replyToPlainText(marker('a', 'done'))).toBe('');
    expect(extractVisuals(raw)).toEqual({ text: 'Two tasks.', visuals: [] });
  });

  it('survives lifting the questions out of the reply first, as the side panel does', () => {
    const question = { question: 'Which one?', options: [{ label: 'A' }, { label: 'B' }] };
    const { text, questions } = splitQuestionMarkers(`${marker('a', 'done')}${encodeQuestionMarker(question)}`);
    expect(questions).toEqual([question]);
    expect(splitReplyParts(text).parts).toEqual([{ kind: 'tools', steps: [step('a', 'done')] }]);
  });
});
