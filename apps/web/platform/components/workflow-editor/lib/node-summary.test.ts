import { describe, expect, it } from 'vitest';
import {
  formatDuration,
  getConfigSummary,
  previewEmailStep,
  summarizeStep,
  summarizeTrigger,
  type EmailPreviewLabels,
  type NodeSummaryLabels,
  type TriggerSummaryContext,
} from './node-summary';

const labels: NodeSummaryLabels = {
  configured: 'Configured',
  to: 'To: {to}',
  delay: 'Wait {duration}',
  duration: {
    day: { one: '{count} day', other: '{count} days' },
    hour: { one: '{count} hour', other: '{count} hours' },
    minute: { one: '{count} minute', other: '{count} minutes' },
    second: { one: '{count} second', other: '{count} seconds' },
  },
  entity: 'Entity: {entityType}',
  trigger: {
    manual: 'Manually triggered',
    webhook: 'HTTP endpoint',
    api: 'Triggered via API',
    integrationEvent: 'Connected app event',
    recurringSchedule: 'Recurring schedule',
    scheduled: 'Scheduled',
    afterSucceeds: 'After "{name}" succeeds',
    afterFails: 'After "{name}" fails',
    afterFinishes: 'After "{name}" finishes',
    anotherWorkflow: 'another workflow',
    feedNew: 'New in {host}',
    feedAll: 'New or changed in {host}',
  },
};

const ctx: TriggerSummaryContext = {
  labels,
  entityEvents: [
    {
      entityType: 'project_task',
      label: 'Task',
      events: [
        { id: 'created', name: 'Task Created' },
        { id: 'stage_changed', name: 'Task Stage Changed' },
      ],
    },
    { entityType: 'ticket', label: 'Ticket', events: ['created', 'closed'] },
  ],
  cronPresets: [{ cron: '0 9 * * *', label: 'Every day at 9:00' }],
  workflows: [{ id: 'wf_1', name: 'Onboarding' }],
  integrationTriggers: [{ id: 'github.issue_opened', name: 'GitHub issue opened' }],
  locale: 'en',
};

describe('summarizeTrigger', () => {
  it('names the entity and event of an entity_event trigger', () => {
    expect(summarizeTrigger({ type: 'entity_event', entityType: 'project_task', eventType: 'created' }, ctx)).toBe('Task created');
    expect(summarizeTrigger({ type: 'entity_event', entityType: 'project_task', eventType: 'stage_changed' }, ctx)).toBe(
      'Task stage changed',
    );
  });

  it('reads the entity event from a nested config too', () => {
    expect(
      summarizeTrigger({ type: 'entity_event', config: { entityType: 'project_task', eventType: 'created' } }, ctx),
    ).toBe('Task created');
  });

  it('falls back to the entity label for events that are plain strings or unknown', () => {
    expect(summarizeTrigger({ type: 'entity_event', entityType: 'ticket', eventType: 'closed' }, ctx)).toBe('Ticket closed');
    expect(summarizeTrigger({ type: 'entity_event', entityType: 'mystery_thing', eventType: 'went_boom' }, ctx)).toBe(
      'Mystery thing went boom',
    );
  });

  it('has no summary until both the entity and the event are chosen', () => {
    expect(summarizeTrigger({ type: 'entity_event' }, ctx)).toBeUndefined();
    expect(summarizeTrigger({ type: 'entity_event', entityType: 'project_task', eventType: '' }, ctx)).toBeUndefined();
  });

  it('shows the preset label of a recurring schedule, else its cron expression', () => {
    expect(summarizeTrigger({ type: 'schedule', scheduleType: 'recurring', cronExpression: '0 9 * * *' }, ctx)).toBe(
      'Every day at 9:00',
    );
    expect(summarizeTrigger({ type: 'schedule', scheduleType: 'recurring', cronExpression: '*/7 * * * *' }, ctx)).toBe(
      '*/7 * * * *',
    );
  });

  it('shows the fire time of a one-time schedule', () => {
    const summary = summarizeTrigger({ type: 'schedule', scheduleType: 'one_time', executeAt: '2030-01-15T09:00' }, ctx);
    expect(summary).toContain('2030');
    expect(summary).toContain('Jan');
  });

  it('has no summary for a schedule that is not filled in', () => {
    expect(summarizeTrigger({ type: 'schedule' }, ctx)).toBeUndefined();
    expect(summarizeTrigger({ type: 'schedule', scheduleType: 'one_time', executeAt: '' }, ctx)).toBeUndefined();
    expect(summarizeTrigger({ type: 'schedule', scheduleType: 'recurring' }, ctx)).toBe('Recurring schedule');
  });

  it('summarises the fixed trigger types', () => {
    expect(summarizeTrigger({ type: 'manual' }, ctx)).toBe('Manually triggered');
    expect(summarizeTrigger({ type: 'webhook' }, ctx)).toBe('HTTP endpoint');
    expect(summarizeTrigger({ type: 'api' }, ctx)).toBe('Triggered via API');
  });

  it('names the site a feed trigger reads', () => {
    const feedUrl = 'https://status.example.com/history.rss';
    expect(summarizeTrigger({ type: 'feed', feedUrl }, ctx)).toBe('New in status.example.com');
    expect(summarizeTrigger({ type: 'feed', config: { feedUrl, feedItems: 'new_and_updated' } }, ctx)).toBe(
      'New or changed in status.example.com',
    );
    expect(summarizeTrigger({ type: 'feed', feedUrl: 'not an address' }, ctx)).toBeUndefined();
  });

  it('names the workflow a workflow_complete trigger waits for', () => {
    expect(summarizeTrigger({ type: 'workflow_complete', sourceWorkflowId: 'wf_1', triggerOn: 'success' }, ctx)).toBe(
      'After "Onboarding" succeeds',
    );
    expect(summarizeTrigger({ type: 'workflow_complete', sourceWorkflowId: 'wf_1', triggerOn: 'failure' }, ctx)).toBe(
      'After "Onboarding" fails',
    );
    expect(summarizeTrigger({ type: 'workflow_complete', config: { sourceWorkflowId: 'wf_1', triggerOn: 'both' } }, ctx)).toBe(
      'After "Onboarding" finishes',
    );
    // Without one, the canvas used to show the raw outcome: "On failure" in every language.
    expect(summarizeTrigger({ type: 'workflow_complete', sourceWorkflowId: 'gone' }, ctx)).toBe('After another workflow succeeds');
    expect(summarizeTrigger({ type: 'workflow_complete', triggerOn: 'failure' }, ctx)).toBe('After another workflow fails');
  });

  it('names the event of an integration trigger', () => {
    expect(summarizeTrigger({ type: 'integration_event', provider: 'github', event: 'github.issue_opened' }, ctx)).toBe(
      'GitHub issue opened',
    );
    expect(summarizeTrigger({ type: 'integration_event', provider: 'slack', event: 'message' }, ctx)).toBe('slack: message');
    expect(summarizeTrigger({ type: 'integration_event' }, ctx)).toBe('Connected app event');
  });

  it('leaves unknown trigger types and missing triggers to the canvas', () => {
    expect(summarizeTrigger({ type: 'conversation_created' }, ctx)).toBeUndefined();
    expect(summarizeTrigger(undefined, ctx)).toBeUndefined();
  });
});

describe('summarizeStep', () => {
  it('summarises send_email with recipient and subject', () => {
    expect(summarizeStep({ type: 'send_email', config: { to: 'a@example.com', subject: 'Hi', body: 'x' } }, labels)).toBe(
      'To: a@example.com • Hi',
    );
    expect(summarizeStep({ type: 'send_email', config: { to: 'a@example.com' } }, labels)).toBe('To: a@example.com');
  });

  it('summarises send_notification by its title', () => {
    expect(summarizeStep({ type: 'send_notification', config: { title: 'New signup', userIds: ['u1'] } }, labels)).toBe(
      'New signup',
    );
  });

  it('summarises http_request with the stored method, defaulting to GET', () => {
    expect(summarizeStep({ type: 'http_request', config: { method: 'POST', url: 'https://x.test/hook' } }, labels)).toBe(
      'POST https://x.test/hook',
    );
    expect(summarizeStep({ type: 'http_request', config: { url: 'https://x.test/hook' } }, labels)).toBe('GET https://x.test/hook');
  });

  it('says "Configured" for a complete step without a more specific summary', () => {
    expect(summarizeStep({ type: 'send_notification', config: { userIds: ['u1'], title: '  ' } }, labels)).toBeUndefined();
    expect(summarizeStep({ type: 'manual_step', config: { title: 'Approve', approvers: ['u1'] } }, labels)).toBe('Approve');
    expect(summarizeStep({ type: 'update_contact', config: { contactId: 'c1', phone: '1' } }, labels)).toBe('Configured');
  });

  it('has no summary for a step that is empty or still missing required fields', () => {
    expect(summarizeStep({ type: 'send_notification', config: {} }, labels)).toBeUndefined();
    expect(summarizeStep({ type: 'send_email', config: { subject: 'No recipient yet' } }, labels)).toBeUndefined();
    expect(summarizeStep({ type: 'http_request', config: { method: 'GET' } }, labels)).toBeUndefined();
    expect(summarizeStep({ type: 'send_email' }, labels)).toBeUndefined();
  });

  it('shows a delay as a humanised duration, not the raw number (the QA "Wait 3600 seconds")', () => {
    expect(summarizeStep({ type: 'delay', config: { seconds: 3600 } }, labels)).toBe('Wait 1 hour');
    expect(summarizeStep({ type: 'delay', config: { seconds: '3600' } }, labels)).toBe('Wait 1 hour');
    expect(summarizeStep({ type: 'delay', config: { minutes: 90 } }, labels)).toBe('Wait 1 hour 30 minutes');
    expect(summarizeStep({ type: 'delay', config: { hours: 48 } }, labels)).toBe('Wait 2 days');
    expect(summarizeStep({ type: 'delay', config: { days: 1 } }, labels)).toBe('Wait 1 day');
    expect(summarizeStep({ type: 'delay', config: { seconds: 45 } }, labels)).toBe('Wait 45 seconds');
  });

  it('reads the delay field the way the engine does: the first set unit wins', () => {
    expect(summarizeStep({ type: 'delay', config: { days: 2, hours: 5, seconds: 9 } }, labels)).toBe('Wait 2 days');
    expect(summarizeStep({ type: 'delay', config: { days: 0, minutes: 5 } }, labels)).toBe('Wait 5 minutes');
  });

  it('has no delay summary until a positive duration is set', () => {
    expect(getConfigSummary('delay', {}, labels)).toBe('');
    expect(getConfigSummary('delay', { seconds: 0 }, labels)).toBe('');
    expect(getConfigSummary('delay', { seconds: '{{variables.wait}}' }, labels)).toBe('');
  });

  it('truncates long messages', () => {
    const summary = getConfigSummary('post_chat_message', { message: 'x'.repeat(100) }, labels);
    expect(summary).toBe(`${'x'.repeat(60)}...`);
  });
});

describe('WeldMerge action summaries', () => {
  it('says what an issue step creates or acts on', () => {
    expect(getConfigSummary('merge.create_issue', { title: 'Fix login' }, labels)).toBe('Fix login');
    expect(getConfigSummary('merge.update_issue', { issue: 'PLAT-209' }, labels)).toBe('PLAT-209');
    expect(getConfigSummary('merge.comment_on_issue', { issue: '{{trigger.record.key}}', body: 'x' }, labels)).toBe('{{trigger.record.key}}');
    expect(getConfigSummary('merge.update_issue', {}, labels)).toBe('');
    expect(getConfigSummary('merge.update_finding', { findingId: '{{trigger.record.id}}', status: 'open' }, labels)).toBe('{{trigger.record.id}}');
    expect(getConfigSummary('merge.update_finding', {}, labels)).toBe('');
  });
});

describe('previewEmailStep', () => {
  const emailLabels: EmailPreviewLabels = {
    from: 'From',
    to: 'To',
    subject: 'Subject',
    defaultAccount: 'Use default account',
    subjectPlaceholder: 'Enter subject...',
    bodyPlaceholder: 'Start typing your email...',
  };
  const accounts = [
    { id: 'acc_1', email: 'sales@acme.test', displayName: 'Sales' },
    { id: 'acc_2', email: 'support@acme.test' },
  ];

  it('lists From, To and Subject, with the account by name', () => {
    const preview = previewEmailStep(
      { from: 'acc_1', to: '{{contact.email}}', subject: 'Quick question', body: 'Hi' },
      emailLabels,
      accounts,
    );
    expect(preview.rows).toEqual([
      { label: 'From', value: 'Sales', placeholder: 'Use default account' },
      { label: 'To', value: '{{contact.email}}' },
      { label: 'Subject', value: 'Quick question', placeholder: 'Enter subject...' },
    ]);
  });

  it('names an account without a display name by its address', () => {
    expect(previewEmailStep({ from: 'acc_2' }, emailLabels, accounts).rows[0].value).toBe('support@acme.test');
  });

  it('leaves From to its placeholder for the default account or one that is gone', () => {
    expect(previewEmailStep({}, emailLabels, accounts).rows[0].value).toBe('');
    expect(previewEmailStep({ from: 'acc_deleted' }, emailLabels, accounts).rows[0].value).toBe('');
  });

  it('shows an HTML body as the text a reader sees, one line per block', () => {
    const preview = previewEmailStep(
      { body: '<p>Hi {{contact.firstName}},</p><p>Tom &amp; I have a <strong>question</strong>.</p><ul><li>One</li><li>Two</li></ul>' },
      emailLabels,
      accounts,
    );
    expect(preview.body).toBe('Hi {{contact.firstName}},\nTom & I have a question.\nOne\nTwo');
  });

  it('keeps a plain-text body as typed, tags included', () => {
    const preview = previewEmailStep({ body: 'Use <b> for bold\n\n\nBye', isHtml: false }, emailLabels, accounts);
    expect(preview.body).toBe('Use <b> for bold\n\nBye');
  });

  it('is empty, with the placeholder, for a step that has no config yet', () => {
    const preview = previewEmailStep(undefined, emailLabels, accounts);
    expect(preview.body).toBe('');
    expect(preview.bodyPlaceholder).toBe('Start typing your email...');
  });
});

describe('formatDuration', () => {
  it('picks the largest unit and pluralises it', () => {
    expect(formatDuration(1, labels.duration)).toBe('1 second');
    expect(formatDuration(60, labels.duration)).toBe('1 minute');
    expect(formatDuration(120, labels.duration)).toBe('2 minutes');
    expect(formatDuration(3600, labels.duration)).toBe('1 hour');
    expect(formatDuration(7200, labels.duration)).toBe('2 hours');
    expect(formatDuration(86_400, labels.duration)).toBe('1 day');
    expect(formatDuration(259_200, labels.duration)).toBe('3 days');
  });

  it('keeps the two largest units of an uneven span', () => {
    expect(formatDuration(90, labels.duration)).toBe('1 minute 30 seconds');
    expect(formatDuration(5400, labels.duration)).toBe('1 hour 30 minutes');
    expect(formatDuration(129_600, labels.duration)).toBe('1 day 12 hours');
    // the third unit is dropped
    expect(formatDuration(86_400 + 3600 + 60, labels.duration)).toBe('1 day 1 hour');
  });

  it('is empty for a span that is not positive', () => {
    expect(formatDuration(0, labels.duration)).toBe('');
    expect(formatDuration(-5, labels.duration)).toBe('');
    expect(formatDuration(Number.NaN, labels.duration)).toBe('');
  });
});
