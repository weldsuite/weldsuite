import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const env = vi.hoisted(() => ({ allowed: new Set<string>() }));

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => env.allowed.has(permission) }),
}));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelUrlSync: () => undefined,
}));
vi.mock('@/components/panel-entity-list', () => ({
  PanelEntityList: ({ createButton }: { createButton?: { label: string; onClick: () => void } }) =>
    createButton ? (
      <button type="button" onClick={createButton.onClick}>
        {createButton.label}
      </button>
    ) : null,
}));
vi.mock('./generate-pick-list-dialog', () => ({ GeneratePickListDialog: () => <div role="dialog" /> }));
vi.mock('./start-picking-button', () => ({ StartPickingButton: () => null }));

import { PickListsList } from './pick-lists-list';

const t = en.common.weldstash.pickLists;
const renderList = () => render(<PickListsList pickLists={[]} isLoading={false} search="" onSearchChange={vi.fn()} />);

beforeEach(() => {
  env.allowed = new Set(['weldstash:picklists:create']);
});

describe('PickListsList', () => {
  it('opens the generate dialog', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: t.newPickList }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('offers no new pick list to who may not create one', () => {
    env.allowed = new Set();
    renderList();
    expect(screen.queryByRole('button', { name: t.newPickList })).not.toBeInTheDocument();
  });
});
