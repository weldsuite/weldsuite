import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopHistoryButtons } from './desktop-history-buttons';
import { DesktopStatusBar } from './desktop-status-bar';

const shell = vi.hoisted(() => ({ chrome: null as 'windows' | 'mac' | null }));

vi.mock('@/lib/desktop-chrome', () => ({ desktopChrome: () => shell.chrome }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const format = (template: string, params: Record<string, unknown>) =>
    template.replace(/\{(\w+)\}/g, (_match, key: string) => String(params[key]));
  return { useI18n: () => ({ t: en, format }) };
});

beforeEach(() => {
  shell.chrome = 'windows';
});

describe('DesktopStatusBar', () => {
  const line = () => screen.getByTestId('desktop-status-bar').textContent;

  it('is not there in a browser', () => {
    shell.chrome = null;
    const { container } = render(<DesktopStatusBar count={3} />);
    expect(container.innerHTML).toBe('');
  });

  it('counts the rows and the selected ones', () => {
    const { rerender } = render(<DesktopStatusBar count={1} noun="people" />);
    expect(line()).toBe('1 person');
    rerender(<DesktopStatusBar count={10} noun="people" selected={1} />);
    expect(line()).toBe('10 people, 1 selected');
  });

  it('says there is more than what is loaded', () => {
    render(<DesktopStatusBar count={50} more />);
    expect(line()).toBe('50+ items');
  });
});

describe('DesktopHistoryButtons', () => {
  const history = Object.assign(new EventTarget(), { canGoBack: false, canGoForward: false });

  beforeEach(() => {
    Object.assign(history, { canGoBack: false, canGoForward: false });
    Object.assign(window, { navigation: history });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, 'navigation');
    vi.restoreAllMocks();
  });

  it('are not there in a browser', () => {
    shell.chrome = null;
    const { container } = render(<DesktopHistoryButtons />);
    expect(container.innerHTML).toBe('');
  });

  it('can be used once there is somewhere to go', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
    render(<DesktopHistoryButtons />);
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();

    history.canGoBack = true;
    act(() => void history.dispatchEvent(new Event('currententrychange')));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Forward' })).toBeDisabled();
  });
});
