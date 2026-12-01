import { describe, it, expect, vi } from 'vitest';
import {
  deriveEventTypes,
  triggerMatchesEvent,
  matchAndDispatchWorkflowTriggers,
  evalFilters,
  integrationTriggerMatches,
  matchAndDispatchIntegrationTriggers,
  workflowInstanceIdForEvent,
  MAX_ENTITY_WORKFLOW_DEPTH,
} from './workflow-dispatch';

describe('workflowInstanceIdForEvent', () => {
  it('joins eventId and workflowId under 64 chars', () => {
    expect(workflowInstanceIdForEvent('evt_abc', 'wf_1')).toBe('evt_abc-wf_1');
  });

  it('truncates when the joined id would exceed 64 chars', () => {
    const eventId = `evt_${'a'.repeat(30)}`;
    const workflowId = `wf_${'b'.repeat(40)}`;
    const id = workflowInstanceIdForEvent(eventId, workflowId);
    expect(id).toHaveLength(64);
    expect(id.startsWith('evt_')).toBe(true);
  });
});

describe('deriveEventTypes', () => {
  it('returns just the action for non-update events', () => {
    expect(deriveEventTypes('created')).toEqual(['created']);
  });

  it('fans out updated into change-derived event types', () => {
    const types = deriveEventTypes('updated', {
      status: { old: 'open', new: 'closed' },
      assigneeId: { old: null, new: 'u1' },
      tags: { old: [], new: ['vip'] },
      priority: { old: 'low', new: 'high' },
    });
    expect(types).toEqual(['updated', 'status_changed', 'assigned', 'tagged', 'priority_changed']);
  });

  it('reads the WeldDesk inbox state as state_changed', () => {
    expect(deriveEventTypes('updated', { state: { old: 'open', new: 'closed' } })).toEqual(['updated', 'state_changed']);
  });

  it('only adds the event types whose fields actually changed', () => {
    expect(deriveEventTypes('updated', { status: { old: 'a', new: 'b' } })).toEqual([
      'updated',
      'status_changed',
    ]);
  });
});

describe('triggerMatchesEvent', () => {
  const base = { type: 'entity_event', entityType: 'company', eventType: 'created' };

  it('matches entity type + event type', () => {
    expect(triggerMatchesEvent(base, 'company', ['created'], {})).toBe(true);
  });

  it('rejects a different entity type or event type', () => {
    expect(triggerMatchesEvent(base, 'person', ['created'], {})).toBe(false);
    expect(triggerMatchesEvent(base, 'company', ['updated'], {})).toBe(false);
  });

  it('ignores non-entity_event or disabled triggers', () => {
    expect(triggerMatchesEvent({ type: 'schedule' }, 'company', ['created'], {})).toBe(false);
    expect(triggerMatchesEvent({ ...base, isEnabled: false }, 'company', ['created'], {})).toBe(false);
  });

  it('reads entityType/eventType from the nested config too', () => {
    const t = { type: 'entity_event', config: { entityType: 'lead', eventType: 'created' } };
    expect(triggerMatchesEvent(t, 'lead', ['created'], {})).toBe(true);
  });

  it('applies config filters', () => {
    const t = {
      type: 'entity_event',
      entityType: 'company',
      eventType: 'created',
      config: { filters: [{ field: 'country', operator: 'eq', value: 'BE' }] },
    };
    expect(triggerMatchesEvent(t, 'company', ['created'], { country: 'BE' })).toBe(true);
    expect(triggerMatchesEvent(t, 'company', ['created'], { country: 'NL' })).toBe(false);
  });
});

describe('matchAndDispatchWorkflowTriggers', () => {
  function fakeDb(indexRows: unknown[]) {
    return {
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            where: async () => indexRows,
          }),
        }),
      }),
    } as any;
  }

  it('dispatches a CF Workflow for each matching trigger', async () => {
    const create = vi.fn(async () => undefined);
    const db = fakeDb([
      {
        workflowId: 'wf_1',
        triggerId: 'trg_1',
        eventType: 'created',
        filters: null,
        workflowName: 'A',
      },
    ]);

    await matchAndDispatchWorkflowTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'u1',
      entityType: 'company',
      entityId: 'company_1',
      action: 'created',
      data: {},
    });

    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          workflowId: 'wf_1',
          triggerId: 'trg_1',
          triggerType: 'entity_event',
          source: 'weldconnect',
        }),
      }),
    );
  });

  it('starts a user-initiated event at chain depth 0', async () => {
    const create = vi.fn(async () => undefined);
    const db = fakeDb([
      { workflowId: 'wf_1', triggerId: 'trg_1', eventType: 'created', filters: null, workflowName: 'A' },
    ]);

    await matchAndDispatchWorkflowTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'u1',
      entityType: 'company',
      entityId: 'company_1',
      action: 'created',
      data: {},
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ chainDepth: 0 }) }),
    );
  });

  it('dispatches one level deeper than the run that caused the event', async () => {
    const create = vi.fn(async () => undefined);
    const db = fakeDb([
      { workflowId: 'wf_1', triggerId: 'trg_1', eventType: 'created', filters: null, workflowName: 'A' },
    ]);

    await matchAndDispatchWorkflowTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'u1',
      entityType: 'company',
      entityId: 'company_1',
      action: 'created',
      data: {},
      workflowDepth: 0,
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ chainDepth: 1 }) }),
    );
  });

  it('stops dispatching once the chain reaches MAX_ENTITY_WORKFLOW_DEPTH', async () => {
    const create = vi.fn(async () => undefined);
    const select = vi.fn();
    const db = { select } as any;

    await matchAndDispatchWorkflowTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'u1',
      entityType: 'company',
      entityId: 'company_1',
      action: 'created',
      data: {},
      workflowDepth: MAX_ENTITY_WORKFLOW_DEPTH - 1,
    });

    expect(create).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  it('passes a stable CF Workflow instance id when eventId is set', async () => {
    const create = vi.fn(async () => undefined);
    const db = fakeDb([
      {
        workflowId: 'wf_1',
        triggerId: 'trg_1',
        eventType: 'created',
        filters: null,
        workflowName: 'A',
      },
    ]);

    await matchAndDispatchWorkflowTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'u1',
      entityType: 'company',
      entityId: 'company_1',
      action: 'created',
      data: {},
      eventId: 'evt_abc123def456',
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'evt_abc123def456-wf_1',
        params: expect.objectContaining({
          triggerData: expect.objectContaining({ eventId: 'evt_abc123def456' }),
        }),
      }),
    );
  });

  it('omits instance id when eventId is absent', async () => {
    const create = vi.fn(async (_options: unknown) => undefined);
    const db = fakeDb([
      {
        workflowId: 'wf_1',
        triggerId: 'trg_1',
        eventType: 'created',
        filters: null,
        workflowName: 'A',
      },
    ]);

    await matchAndDispatchWorkflowTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'u1',
      entityType: 'company',
      entityId: 'company_1',
      action: 'created',
      data: {},
    });

    const arg = create.mock.calls[0]![0] as { id?: string };
    expect(arg.id).toBeUndefined();
  });

  it('skips index rows whose eventType does not match', async () => {
    const create = vi.fn(async () => undefined);
    const db = fakeDb([
      {
        workflowId: 'wf_1',
        triggerId: 'trg_1',
        eventType: 'updated',
        filters: null,
        workflowName: 'A',
      },
    ]);

    await matchAndDispatchWorkflowTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'u1',
      entityType: 'company',
      entityId: 'company_1',
      action: 'created',
      data: {},
    });

    expect(create).not.toHaveBeenCalled();
  });

  it('applies index-row filters before dispatching', async () => {
    const create = vi.fn(async () => undefined);
    const db = fakeDb([
      {
        workflowId: 'wf_1',
        triggerId: 'trg_1',
        eventType: 'created',
        filters: [{ field: 'country', operator: 'eq', value: 'BE' }],
        workflowName: 'A',
      },
    ]);

    await matchAndDispatchWorkflowTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'u1',
      entityType: 'company',
      entityId: 'company_1',
      action: 'created',
      data: { country: 'NL' },
    });

    expect(create).not.toHaveBeenCalled();
  });

  it('no-ops when the EXECUTE_WORKFLOW binding is absent', async () => {
    await expect(
      matchAndDispatchWorkflowTriggers({
        env: {},
        db: fakeDb([]),
        workspaceId: 'ws_1',
        userId: 'u1',
        entityType: 'company',
        entityId: 'c1',
        action: 'created',
        data: {},
      }),
    ).resolves.toBeUndefined();
  });

  describe('concurrency limit (settings.maxConcurrentRuns)', () => {
    /**
     * A fake supporting BOTH query shapes `dispatchEntityMatches` can issue:
     * the trigger-index join (`select().from().innerJoin().where()`) and the
     * concurrency count (`select().from().where()`, no join) — plus `insert`
     * for the skipped-execution row.
     */
    function concurrencyFakeDb(indexRows: unknown[], activeRunCount: number) {
      const insert = vi.fn(() => ({ values: vi.fn(async () => undefined) }));
      const select = vi.fn(() => ({
        from: () => ({
          innerJoin: () => ({ where: async () => indexRows }),
          where: async () => [{ count: activeRunCount }],
        }),
      }));
      return { select, insert, db: { select, insert } as any };
    }

    it('skips dispatch and records a skipped execution when already at the limit', async () => {
      const create = vi.fn(async () => undefined);
      const { db, insert } = concurrencyFakeDb(
        [
          {
            workflowId: 'wf_1',
            triggerId: 'trg_1',
            eventType: 'created',
            filters: null,
            workflowName: 'A',
            settings: { maxConcurrentRuns: 1 },
          },
        ],
        1, // already one active run -> at the limit
      );

      await matchAndDispatchWorkflowTriggers({
        env: { EXECUTE_WORKFLOW: { create } },
        db,
        workspaceId: 'ws_1',
        userId: 'u1',
        entityType: 'company',
        entityId: 'company_1',
        action: 'created',
        data: {},
      });

      expect(create).not.toHaveBeenCalled();
      expect(insert).toHaveBeenCalledOnce();
    });

    it('dispatches normally when under the limit', async () => {
      const create = vi.fn(async () => undefined);
      const { db, insert } = concurrencyFakeDb(
        [
          {
            workflowId: 'wf_1',
            triggerId: 'trg_1',
            eventType: 'created',
            filters: null,
            workflowName: 'A',
            settings: { maxConcurrentRuns: 2 },
          },
        ],
        1,
      );

      await matchAndDispatchWorkflowTriggers({
        env: { EXECUTE_WORKFLOW: { create } },
        db,
        workspaceId: 'ws_1',
        userId: 'u1',
        entityType: 'company',
        entityId: 'company_1',
        action: 'created',
        data: {},
      });

      expect(create).toHaveBeenCalledOnce();
      expect(insert).not.toHaveBeenCalled();
    });

    it('never touches the count query when no limit is configured', async () => {
      const create = vi.fn(async () => undefined);
      const db = fakeDb([
        { workflowId: 'wf_1', triggerId: 'trg_1', eventType: 'created', filters: null, workflowName: 'A' },
      ]);

      await matchAndDispatchWorkflowTriggers({
        env: { EXECUTE_WORKFLOW: { create } },
        db,
        workspaceId: 'ws_1',
        userId: 'u1',
        entityType: 'company',
        entityId: 'company_1',
        action: 'created',
        data: {},
      });

      // The shared fakeDb's chain only supports the join shape — reaching the
      // plain count query here would throw, so a passing dispatch proves it
      // short-circuited on the missing/undefined `settings`.
      expect(create).toHaveBeenCalledOnce();
    });
  });
});

describe('evalFilters', () => {
  it('passes when filters are empty/absent', () => {
    expect(evalFilters(undefined, {})).toBe(true);
    expect(evalFilters([], { a: 1 })).toBe(true);
  });

  it('applies eq/contains/exists operators', () => {
    expect(evalFilters([{ field: 'channel', operator: 'eq', value: 'C1' }], { channel: 'C1' })).toBe(true);
    expect(evalFilters([{ field: 'channel', operator: 'eq', value: 'C1' }], { channel: 'C2' })).toBe(false);
    expect(evalFilters([{ field: 'text', operator: 'contains', value: 'deploy' }], { text: 'please deploy now' })).toBe(true);
    expect(evalFilters([{ field: 'user', operator: 'exists', value: null }], { user: 'U1' })).toBe(true);
    expect(evalFilters([{ field: 'user', operator: 'exists', value: null }], {})).toBe(false);
  });
});

describe('integrationTriggerMatches', () => {
  const base = { type: 'integration_event', provider: 'slack', event: 'slack.message' };

  it('matches provider + event', () => {
    expect(integrationTriggerMatches(base, 'slack', 'slack.message', undefined, {})).toBe(true);
  });

  it('rejects a different provider or event', () => {
    expect(integrationTriggerMatches(base, 'google_sheets', 'slack.message', undefined, {})).toBe(false);
    expect(integrationTriggerMatches(base, 'slack', 'slack.slash_command', undefined, {})).toBe(false);
  });

  it('ignores non-integration_event or disabled triggers', () => {
    expect(integrationTriggerMatches({ type: 'entity_event' }, 'slack', 'slack.message', undefined, {})).toBe(false);
    expect(integrationTriggerMatches({ ...base, isEnabled: false }, 'slack', 'slack.message', undefined, {})).toBe(false);
  });

  it('reads provider/event from the nested config', () => {
    const t = { type: 'integration_event', config: { provider: 'slack', event: 'slack.message' } };
    expect(integrationTriggerMatches(t, 'slack', 'slack.message', undefined, {})).toBe(true);
  });

  it('honours a pinned integrationId', () => {
    const t = { ...base, integrationId: 'int_1' };
    expect(integrationTriggerMatches(t, 'slack', 'slack.message', 'int_1', {})).toBe(true);
    expect(integrationTriggerMatches(t, 'slack', 'slack.message', 'int_2', {})).toBe(false);
  });

  it('applies filters', () => {
    const t = { ...base, filters: [{ field: 'channel', operator: 'eq', value: 'C1' }] };
    expect(integrationTriggerMatches(t, 'slack', 'slack.message', undefined, { channel: 'C1' })).toBe(true);
    expect(integrationTriggerMatches(t, 'slack', 'slack.message', undefined, { channel: 'C2' })).toBe(false);
  });
});

describe('matchAndDispatchIntegrationTriggers', () => {
  function fakeDb(indexRows: unknown[]) {
    return {
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            where: async () => indexRows,
          }),
        }),
      }),
    } as any;
  }

  it('dispatches a CF Workflow for each matching integration trigger', async () => {
    const create = vi.fn(async () => undefined);
    const db = fakeDb([
      {
        workflowId: 'wf_1',
        triggerId: 'trg_1',
        integrationId: null,
        filters: null,
        workflowName: 'A',
      },
    ]);

    await matchAndDispatchIntegrationTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'system',
      provider: 'slack',
      event: 'slack.message',
      integrationId: 'int_1',
      data: { channel: 'C1' },
    });

    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          workflowId: 'wf_1',
          triggerId: 'trg_1',
          triggerType: 'integration_event',
          source: 'integration',
        }),
      }),
    );
  });

  it('skips rows pinned to a different integrationId', async () => {
    const create = vi.fn(async () => undefined);
    const db = fakeDb([
      {
        workflowId: 'wf_1',
        triggerId: 'trg_1',
        integrationId: 'int_other',
        filters: null,
        workflowName: 'A',
      },
    ]);

    await matchAndDispatchIntegrationTriggers({
      env: { EXECUTE_WORKFLOW: { create } },
      db,
      workspaceId: 'ws_1',
      userId: 'system',
      provider: 'slack',
      event: 'slack.message',
      integrationId: 'int_1',
      data: {},
    });

    expect(create).not.toHaveBeenCalled();
  });

  it('no-ops when the EXECUTE_WORKFLOW binding is absent', async () => {
    await expect(
      matchAndDispatchIntegrationTriggers({
        env: {},
        db: fakeDb([]),
        workspaceId: 'ws_1',
        userId: 'system',
        provider: 'slack',
        event: 'slack.message',
        data: {},
      }),
    ).resolves.toBeUndefined();
  });
});
