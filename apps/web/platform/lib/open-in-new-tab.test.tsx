import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useObjectPanel } from '@/components/object-panel/use-object-panel';
import { useRouter } from '@/lib/router/use-router';
import { useRowNavigate } from '@/hooks/use-row-navigate';
import { useMiddleClickRows } from './open-in-new-tab';

const navigate = vi.hoisted(() => vi.fn());
const buildLocation = vi.hoisted(() => (options: { to: string; params: { runId: string } }) => ({
  href: options.to.replace('$runId', options.params.runId),
}));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => navigate,
  useRouter: () => ({ invalidate: vi.fn(), preloadRoute: vi.fn(), buildLocation }),
}));

function Rows({ onDelete }: Readonly<{ onDelete?: () => void }>) {
  useMiddleClickRows();
  const router = useRouter();
  const rowNavigate = useRowNavigate();
  const { open, stack } = useObjectPanel();
  return (
    <>
      <button type="button" data-row-overlay="" onClick={() => router.push('/weldmerge/issues/WEB-1')}>issue</button>
      <button type="button" data-row-overlay="" onClick={() => open({ type: 'order', id: 'ord_1' })}>order</button>
      <button
        type="button"
        data-row-overlay=""
        onClick={() => void rowNavigate({ to: '/weldhr/payroll/runs/$runId', params: { runId: 'run_1' } })}
      >
        run
      </button>
      <button type="button" onClick={onDelete}>delete</button>
      <p data-testid="stack">{stack.length}</p>
    </>
  );
}

const middleClick = (name: string) =>
  fireEvent(screen.getByRole('button', { name }), new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));

describe('opening a row in a new tab', () => {
  let opened: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    navigate.mockClear();
    window.history.replaceState(null, '', '/weldcommerce/orders?view=open');
    opened = vi.spyOn(window, 'open').mockReturnValue(null);
  });
  afterEach(() => opened.mockRestore());

  it.each([{ metaKey: true }, { ctrlKey: true }])('opens a page on %o-click and keeps the list', (keys) => {
    render(<Rows />);
    fireEvent.click(screen.getByRole('button', { name: 'issue' }), keys);
    expect(opened).toHaveBeenCalledWith('http://localhost:3000/weldmerge/issues/WEB-1', '_blank', 'noopener');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does so for a row that names its route', () => {
    render(<Rows />);
    fireEvent.click(screen.getByRole('button', { name: 'run' }), { ctrlKey: true });
    expect(opened).toHaveBeenCalledWith('http://localhost:3000/weldhr/payroll/runs/run_1', '_blank', 'noopener');
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'run' }));
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('opens a record beside the same list, with its filters', () => {
    render(<Rows />);
    fireEvent.click(screen.getByRole('button', { name: 'order' }), { ctrlKey: true });
    expect(String(opened.mock.calls[0]?.[0])).toMatch(/\/weldcommerce\/orders\?view=open&stack=order(:|%3A)ord_1$/);
    expect(screen.getByTestId('stack')).toHaveTextContent('0');
  });

  it('does the same with the middle mouse button', () => {
    render(<Rows />);
    middleClick('issue');
    expect(opened).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('leaves a plain click as it was', () => {
    render(<Rows />);
    fireEvent.click(screen.getByRole('button', { name: 'issue' }));
    fireEvent.click(screen.getByRole('button', { name: 'order' }));
    expect(navigate).toHaveBeenCalledWith({ to: '/weldmerge/issues/WEB-1' });
    expect(screen.getByTestId('stack')).toHaveTextContent('1');
    expect(opened).not.toHaveBeenCalled();
  });

  it('never presses another button on a middle click', () => {
    const onDelete = vi.fn();
    render(<Rows onDelete={onDelete} />);
    middleClick('delete');
    expect(onDelete).not.toHaveBeenCalled();
  });
});
