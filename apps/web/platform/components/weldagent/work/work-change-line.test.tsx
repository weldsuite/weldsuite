import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EN_LOCALE, valuesOp } from '@weldsuite/sheets-engine';
import type { WorkChangeVisual, WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { SheetController } from '@/app/weldsheets/editor/model/sheet-controller';
import { openSheets } from '@/app/weldsheets/editor/open-sheets';
import { CellLink } from './cell-link';
import { setChangeState } from './change-state';
import { ReplyWorkProvider } from './reply-context';
import { WorkChangeLine } from './work-change-line';
import { WorkProvider } from './work-context';
import { getWorkStrings } from './work-text';

const t = getWorkStrings();
const change: WorkChangeVisual = {
  type: 'work-change',
  changeId: 'chg_line',
  kind: 'sheet',
  id: 'sht_1',
  title: 'Renewals',
  range: 'A1',
  before: [[3900]],
  after: [[3200]],
};
const inChat = (children: ReactNode) => render(<WorkProvider agentName="Triage">{children}</WorkProvider>);

let controller: SheetController;
let unregister: () => void;
const cell = () => controller.engine.getValue(controller.activeSheetId, 0, 0);

beforeEach(() => {
  setChangeState(change.changeId, null);
  controller = new SheetController(null, { locale: EN_LOCALE, formulaLocale: { decimal: '.' } });
  controller.apply(valuesOp(controller.activeSheetId, { row: 0, col: 0 }, [[3200]]));
  unregister = openSheets.add(change.id, controller);
});
afterEach(() => unregister());

describe('WorkChangeLine', () => {
  it('undoes a change and does it again', async () => {
    inChat(<WorkChangeLine changes={[change]} />);
    await userEvent.click(screen.getByRole('button', { name: t.undo }));
    await userEvent.click(await screen.findByRole('button', { name: t.redo }));
    expect(await screen.findByRole('button', { name: t.undo })).toBeInTheDocument();
    expect(cell()).toBe(3200);
  });

  it('asks whether what the agent added may stay', async () => {
    inChat(<WorkChangeLine changes={[{ ...change, proposal: true }]} />);
    await userEvent.click(screen.getByRole('button', { name: t.takeOut }));
    expect(await screen.findByRole('button', { name: t.redo })).toBeInTheDocument();
    expect(cell()).toBe(3900);
  });

  it('keeps it', async () => {
    inChat(<WorkChangeLine changes={[{ ...change, proposal: true }]} />);
    await userEvent.click(screen.getByRole('button', { name: t.keep }));
    expect(screen.queryByRole('button', { name: t.keep })).not.toBeInTheDocument();
    expect(cell()).toBe(3200);
  });
});

describe('CellLink', () => {
  const sheet: WorkVisual = { type: 'work', kind: 'sheet', id: 'sht_1' };

  it('points at its cells in the spreadsheet the reply shows', async () => {
    inChat(
      <ReplyWorkProvider value={sheet}>
        <CellLink at={{ range: 'A1' }}>€ 3,200</CellLink>
      </ReplyWorkProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: '€ 3,200' }));
    expect(controller.pointer?.ranges).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 0 }]);
  });

  it('is plain text where there is no spreadsheet', () => {
    inChat(<CellLink at={{ range: 'A1' }}>€ 3,200</CellLink>);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('€ 3,200')).toBeInTheDocument();
  });
});
