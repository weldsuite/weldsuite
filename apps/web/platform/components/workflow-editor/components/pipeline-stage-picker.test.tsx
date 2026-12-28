import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { installPointerPolyfills } from '@/app/weldbooks/banking/feeds/test-support';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@/hooks/queries/use-pipelines-queries', () => ({
  usePipelines: () => ({ data: { data: [{ id: 'pl_1', name: 'Sales' }, { id: 'pl_2', name: 'Partners' }] }, isLoading: false }),
  usePipelineStages: (pipeline?: string) => ({
    data: { data: [{ id: `${pipeline}_won`, name: `Won in ${pipeline}`, position: 1 }] },
    isLoading: false,
  }),
}));
vi.mock('./localized-variable-input', () => ({ VariableInput: () => null }));

import { ActionConfigForm } from './action-config-form';

let saved: Record<string, unknown> = {};
function Form({ actionType, initial }: { actionType: string; initial: Record<string, unknown> }) {
  const [config, setConfig] = useState(initial);
  saved = config;
  return <ActionConfigForm actionType={actionType} config={config} onChange={setConfig} />;
}

describe.each(['create_deal', 'move_deal_stage'])('pipeline and stage of a %s step', (actionType) => {
  beforeAll(installPointerPolyfills);

  const choose = async (box: number, option: string) => {
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('combobox')[box]!);
    await user.click(await screen.findByRole('option', { name: option }));
  };

  it('saves the chosen pipeline and lets a stage be chosen', async () => {
    render(<Form actionType={actionType} initial={{}} />);
    await choose(0, 'Sales');
    expect(saved.pipeline).toBe('pl_1');
    await choose(1, 'Won in pl_1');
    expect(saved).toMatchObject({ pipeline: 'pl_1', stageId: 'pl_1_won' });
  });

  it('clears the stage when another pipeline is chosen', async () => {
    render(<Form actionType={actionType} initial={{ pipeline: 'pl_1', stageId: 'pl_1_won' }} />);
    await choose(0, 'Partners');
    expect(saved.pipeline).toBe('pl_2');
    expect(saved.stageId).toBeUndefined();
  });
});
