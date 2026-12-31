import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { NO_REMINDERS, REMINDER_PRESETS, type ReminderValues } from '../lib/reminders';
import { ReminderSettings } from './reminder-settings';

const tr = en.weldsign.editor.review.reminderSettings;

/** The settings as a page holds them: what is saved comes back. */
function renderSettings(initial: ReminderValues, editable = true) {
  const save = vi.fn();
  function Page() {
    const [settings, setSettings] = useState(initial);
    return (
      <ReminderSettings
        settings={settings}
        editable={editable}
        save={(input) => {
          save(input);
          setSettings((now) => ({ ...now, ...input }));
        }}
      />
    );
  }
  render(
    <I18nProvider initialLanguage="en">
      <Page />
    </I18nProvider>,
  );
  return save;
}

const menu = () => screen.getByRole('combobox', { name: tr.title });

async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(menu());
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${name}`) }));
}

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

afterEach(() => cleanup());

describe('ReminderSettings', () => {
  it('names the standard schedule and says on which days it sends, without number fields', () => {
    renderSettings(REMINDER_PRESETS.standard);
    expect(menu()).toHaveTextContent(tr.standard);
    expect(menu()).toHaveAccessibleDescription('After 3, 6, and 9 days, to anyone who has not signed yet.');
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('saves a ready-made schedule from the menu, which says when each one sends', async () => {
    const user = userEvent.setup();
    const save = renderSettings(REMINDER_PRESETS.standard);
    await user.click(menu());
    expect(screen.getByRole('option', { name: /^Every day/ })).toHaveTextContent('After 1, 2, 3, 4, and 5 days');
    await user.click(screen.getByRole('option', { name: /^Every week/ }));
    expect(save).toHaveBeenCalledExactlyOnceWith(REMINDER_PRESETS.weekly);
    expect(screen.getByText(/^After 7, 14, and 21 days/)).toBeInTheDocument();
  });

  it('opens the fields on Custom without changing anything yet, and stays there on a ready-made schedule’s numbers', async () => {
    const user = userEvent.setup();
    const save = renderSettings(REMINDER_PRESETS.standard);
    await choose(user, tr.custom);
    expect(save).not.toHaveBeenCalled();
    expect(menu()).toHaveTextContent(tr.custom);
    expect(screen.getByLabelText(tr.first)).toHaveValue(3);
    expect(screen.getByLabelText(tr.count)).toHaveValue(3);
    expect(screen.getByLabelText(tr.between)).toHaveValue(3);
  });

  it('saves each number within its limits, on leaving the field or on Enter', async () => {
    const user = userEvent.setup();
    const save = renderSettings({ reminderAfterDays: 2, reminderEveryDays: 5, reminderMaxCount: 3 });
    expect(menu()).toHaveTextContent(tr.custom);
    const first = screen.getByLabelText(tr.first);
    await user.clear(first);
    await user.type(first, '200');
    await user.tab();
    expect(save).toHaveBeenLastCalledWith({ reminderAfterDays: 90 });

    const count = screen.getByLabelText(tr.count);
    await user.clear(count);
    await user.type(count, '0{Enter}');
    expect(save).toHaveBeenLastCalledWith({ reminderMaxCount: 1 });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('asks for the time between reminders only when there is more than one', async () => {
    const user = userEvent.setup();
    renderSettings({ reminderAfterDays: 1, reminderEveryDays: 5, reminderMaxCount: 1 });
    expect(screen.getByLabelText(tr.first)).toHaveAccessibleDescription(tr.days.one);
    expect(screen.getByText('After 1 day, to anyone who has not signed yet.')).toBeInTheDocument();
    expect(screen.queryByLabelText(tr.between)).toBeNull();
    const count = screen.getByLabelText(tr.count);
    await user.clear(count);
    await user.type(count, '2{Enter}');
    expect(screen.getByLabelText(tr.between)).toHaveAccessibleDescription(tr.days.other);
  });

  it('keeps what was saved when a field is left empty', async () => {
    const user = userEvent.setup();
    const save = renderSettings({ reminderAfterDays: 2, reminderEveryDays: 5, reminderMaxCount: 3 });
    await user.clear(screen.getByLabelText(tr.first));
    await user.tab();
    expect(screen.getByLabelText(tr.first)).toHaveValue(2);
    expect(save).not.toHaveBeenCalled();
  });

  it('turns reminders off, and starts Custom from the standard schedule after that', async () => {
    const user = userEvent.setup();
    const save = renderSettings({ reminderAfterDays: 2, reminderEveryDays: 5, reminderMaxCount: 3 });
    await choose(user, tr.off);
    expect(save).toHaveBeenLastCalledWith(NO_REMINDERS);
    expect(screen.getByText(tr.none)).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    await choose(user, tr.custom);
    expect(save).toHaveBeenLastCalledWith(REMINDER_PRESETS.standard);
    expect(screen.getByLabelText(tr.first)).toHaveValue(3);
  });

  it('only says when reminders go out to someone who may not change them', () => {
    renderSettings({ reminderAfterDays: 2, reminderEveryDays: 5, reminderMaxCount: 3 }, false);
    expect(screen.getByText(/^After 2, 7, and 12 days/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });
});
