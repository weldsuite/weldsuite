import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { useState, type ComponentProps } from 'react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { Task } from '@/hooks/use-crm-tasks';
import { TaskDialog } from './task-dialog';

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
const { uploadFile } = vi.hoisted(() => ({ uploadFile: vi.fn() }));
vi.mock('@/hooks/use-file-upload', () => ({
  useFileUpload: () => ({ uploadFile, isUploading: false, progress: 0, currentFileName: '' }),
}));

vi.mock('@/hooks/queries/use-github-queries', () => ({
  useLinkedRepos: () => ({ data: { data: [] } }),
}));

// jsdom has no layout, so ranges have no rectangles: the description's caret scrolling reads them.
const NO_RECT = { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON: () => ({}) } as DOMRect;
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => NO_RECT;

type Props = ComponentProps<typeof TaskDialog>;

const BASE: Omit<Props, 'onSave' | 'onUpdate'> = {
  open: true,
  onOpenChange: () => {},
  editingTask: null,
  availableAssignees: [
    { id: 'user_ada', name: 'Ada Lovelace' },
    { id: 'user_grace', name: 'Grace Hopper' },
  ],
  availableCompanies: [{ id: 'proj_1', name: 'Website' }],
  availableStatuses: [
    { id: 'todo', label: 'To Do' },
    { id: 'doing', label: 'Doing', color: '#f59e0b' },
  ],
  availableLabels: [{ id: 'lab_1', name: 'Bug', color: '#ef4444' }],
  defaultStatus: 'todo',
  recordRowLabel: 'Project',
  recordSearchPlaceholder: 'Search projects',
  isPending: false,
};

function renderDialog(props: Partial<Props> = {}) {
  const onSave = vi.fn();
  const onUpdate = vi.fn();
  render(
    <I18nProvider initialLanguage="en">
      <TaskDialog {...BASE} onSave={onSave} onUpdate={onUpdate} {...props} />
    </I18nProvider>,
  );
  return { onSave, onUpdate };
}

/** Opens a row of the properties column and picks one of its options. */
async function pick(user: UserEvent, row: RegExp, option: string | RegExp) {
  await user.click(screen.getByRole('button', { name: row }));
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('TaskDialog properties', () => {
  it('saves the status, priority and duration picked in their rows', async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog();

    await user.type(screen.getByPlaceholderText('Task name...'), 'Write the launch post');
    await pick(user, /^Status/, 'Doing');
    await pick(user, /^Priority/, 'High');
    await pick(user, /^Priority/, 'None');
    await pick(user, /^Priority/, 'High');
    await pick(user, /^Duration/, '1h');
    await pick(user, /^Duration/, 'None');
    await pick(user, /^Duration/, 'Custom');
    await user.type(screen.getByRole('spinbutton', { name: 'Custom (minutes)' }), '25');
    await user.keyboard('{Escape}');
    await pick(user, /^Due date/, 'None');
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ title: 'Write the launch post', status: 'doing', priority: 'high', duration: 25 }));
  });

  it('sends a duration that an edit clears', async () => {
    const user = userEvent.setup();
    const editingTask = { id: 'task_1', title: 'Call Ada', status: 'todo', duration: 30 } as unknown as Props['editingTask'];
    const { onUpdate } = renderDialog({ editingTask });

    await pick(user, /^Duration/, 'None');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onUpdate).toHaveBeenCalledWith('task_1', expect.objectContaining({ duration: null }));
  });

  it('closes the due date calendar once a day is picked, so Create is reachable', async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog();

    await user.type(screen.getByPlaceholderText('Task name...'), 'Ship it');
    await user.click(screen.getByRole('button', { name: /^Due date/ }));
    const days = await screen.findAllByRole('gridcell');
    const day = days.map((cell) => cell.querySelector('button:not([disabled])')).find((b): b is HTMLButtonElement => Boolean(b));
    expect(day).toBeTruthy();
    await user.click(day as HTMLButtonElement);

    await waitFor(() => expect(screen.queryByRole('grid')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Create task' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ title: 'Ship it', dueDate: expect.any(Date) }));
  });

  it('shows the priority and status a new task is saved with', async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog({ availableStatuses: [{ id: 'stage_a', label: 'Open' }], defaultStatus: undefined });

    expect(screen.getByRole('button', { name: /^Priority\s*Medium/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Status\s*Open/ })).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Task name...'), 'Call back');
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ priority: 'medium', status: 'stage_a' }));
  });

  it('starts a new task in the To Do stage, not the first stage', async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog({
      availableStatuses: [
        { id: 'stg_backlog', label: 'Backlog', systemStatus: 'backlog' },
        { id: 'stg_todo', label: 'To Do', systemStatus: 'todo' },
      ],
      defaultStatus: undefined,
    });

    expect(screen.getByRole('button', { name: /^Status\s*To Do/ })).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Task name...'), 'Call back');
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ status: 'stg_todo' }));
  });

  it('picks, clears and creates labels', async () => {
    const user = userEvent.setup();
    const onCreateLabel = vi.fn().mockResolvedValue({ id: 'lab_2', name: 'Docs', color: '#3b82f6' });
    const { onSave } = renderDialog({ onCreateLabel });

    await user.type(screen.getByPlaceholderText('Task name...'), 'Fix the docs');
    await user.click(screen.getByRole('button', { name: /^Labels/ }));
    await user.click(await screen.findByRole('option', { name: /Bug/ }));
    await user.click(screen.getByRole('option', { name: 'None' }));
    await user.click(screen.getByRole('option', { name: /Bug/ }));
    await user.click(screen.getByRole('option', { name: 'Create label' }));
    await user.type(screen.getByRole('textbox', { name: 'Type to create a label' }), 'Docs{Enter}');
    await waitFor(() => expect(onCreateLabel).toHaveBeenCalledWith(expect.objectContaining({ name: 'Docs' })));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ labels: ['lab_1', 'lab_2'] }));
  });

  it('clears the assignees with None and picks them again', async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog({ defaultAssignee: 'user_ada' });

    await user.type(screen.getByPlaceholderText('Task name...'), 'Plan the week');
    await pick(user, /^Assignees/, 'None');
    await pick(user, /^Assignees/, /Grace Hopper/);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ assigneeIds: ['user_grace'] }));
  });

  it('repeats on a custom schedule', async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog();

    await user.type(screen.getByPlaceholderText('Task name...'), 'Water the plants');
    await pick(user, /^Repeat/, 'Weekly');
    await pick(user, /^Repeat/, 'Never');
    await pick(user, /^Repeat/, 'Custom');
    // The interval never drops below 1 while typing, so set it in one go.
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Every' }), { target: { value: '3' } });
    await user.click(screen.getByRole('button', { name: /Days/ }));
    await user.click(await screen.findByRole('menuitem', { name: /Weeks/ }));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ repeat: { frequency: 'custom', interval: 3, unit: 'weeks' } }));
  });

  it('links a project, or makes one from the search', async () => {
    const user = userEvent.setup();
    const onCreateRecord = vi.fn().mockResolvedValue({ id: 'proj_2', name: 'Acme' });
    const { onSave } = renderDialog({
      hideRecord: false,
      onCreateRecord,
      createRecordLabels: { create: 'Create project', namePlaceholder: 'Project name' },
    });

    await user.type(screen.getByPlaceholderText('Task name...'), 'Kick-off');
    // Picking a project keeps the picker open, as a search may follow.
    await pick(user, /^Project/, /Website/);
    await user.type(screen.getByPlaceholderText('Search projects'), 'Acme');
    await user.click(screen.getByRole('option', { name: 'Create project' }));
    const name = screen.getByRole('textbox', { name: 'Project name' });
    expect((name as HTMLInputElement).value).toBe('Acme');
    await user.type(name, ' Inc');
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    await waitFor(() => expect(onCreateRecord).toHaveBeenCalledWith('Acme Inc'));
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ linkedCompanyId: 'proj_2', personId: undefined }));
  });

  it('does not make a project without a name', async () => {
    const user = userEvent.setup();
    const onCreateRecord = vi.fn();
    renderDialog({ hideRecord: false, onCreateRecord, createRecordLabels: { create: 'Create project', namePlaceholder: 'Project name' } });

    await user.click(screen.getByRole('button', { name: /^Project/ }));
    await user.click(await screen.findByRole('option', { name: 'Create project' }));
    await user.type(screen.getByRole('textbox', { name: 'Project name' }), '{Enter}');
    expect(onCreateRecord).not.toHaveBeenCalled();
  });

  it('unlinks the project when it is picked again', async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog({ hideRecord: false, defaultRecord: 'proj_1' });

    await user.type(screen.getByPlaceholderText('Task name...'), 'Loose task');
    await pick(user, /^Project/, /Website/);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ linkedCompanyId: undefined }));
  });

  it('shows a fixed record as a row that cannot be changed', () => {
    renderDialog({ hideRecord: false, lockedRecord: { id: 'company_1', name: 'Acme' } });
    expect((screen.getByRole('button', { name: /Acme/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers nobody who left the workspace as a new assignee', async () => {
    const user = userEvent.setup();
    renderDialog({ availableAssignees: [{ id: 'user_ada', name: 'Ada Lovelace' }, { id: 'user_old', name: 'Old Colleague', departed: true }] });

    await user.click(screen.getByRole('button', { name: /^Assignees/ }));
    expect(await screen.findByRole('option', { name: /Ada Lovelace/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Old Colleague/ })).toBeNull();
  });

  it('keeps what is typed in the description and takes attached files', async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog();

    await user.type(screen.getByPlaceholderText('Task name...'), 'Notes');
    const description = screen.getByRole('textbox', { name: 'Add description...' });
    description.innerHTML = 'Bring the slides';
    // A caret in the text, as when typing: the field scrolls it into view.
    const caret = document.createRange();
    caret.selectNodeContents(description);
    caret.collapse(false);
    globalThis.getSelection()?.removeAllRanges();
    globalThis.getSelection()?.addRange(caret);
    fireEvent.input(description);
    fireEvent.keyDown(description, { key: 'a' });
    await user.click(screen.getByRole('button', { name: /^Attachments/ }));
    const files = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(files, { target: { files: [new File(['x'], 'agenda.txt', { type: 'text/plain' })] } });
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ description: 'Bring the slides' }));
  });
});

describe('TaskDialog editing', () => {
  it('saves a task linked to a person on the person side, and closes from the cross', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const task = {
      id: 'task_1',
      title: 'Call back',
      description: '',
      status: 'todo',
      priority: null,
      assignees: [{ id: 'user_ada', name: 'Ada Lovelace' }],
      linkedPerson: { id: 'person_1', name: 'Linus' },
      labels: [],
    } as unknown as Task;
    const { onUpdate } = renderDialog({ editingTask: task, hideRecord: false, onOpenChange });

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onUpdate).toHaveBeenCalledWith('task_1', expect.objectContaining({ linkedPerson: { id: 'person_1', name: 'Linus' }, linkedCompany: null }));

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it.each([
    ['urgent', 'Urgent'],
    ['critical', 'Critical'],
  ] as const)('shows a %s task as such and keeps its priority on save', async (priority, label) => {
    const user = userEvent.setup();
    const task = { id: 'task_4', title: 'Fix the outage', description: '', status: 'todo', priority, labels: [] } as unknown as Task;
    const { onUpdate } = renderDialog({ editingTask: task, hideRecord: false });

    expect(screen.getByRole('button', { name: /^Priority/ })).toHaveTextContent(label);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onUpdate).toHaveBeenCalledWith('task_4', expect.objectContaining({ priority: undefined }));
  });
});

describe('TaskDialog showing a stored description', () => {
  /** Opens a task with `description` and returns the field once the dialog has filled it. */
  async function shown(description: string, filled: string) {
    const task = { id: 'task_4', title: 'Synced issue', description, status: 'todo', priority: null, labels: [] } as unknown as Task;
    renderDialog({ editingTask: task, hideRecord: false });
    const field = screen.getByRole('textbox', { name: 'Add description...' });
    // The dialog fills the field once it has opened.
    await waitFor(() => expect(field.textContent).toContain(filled));
    return field;
  }

  it('keeps the formatting of an HTML description and drops handlers and script URLs', async () => {
    const field = await shown(
      '<p>Hello <b>world</b></p><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">run</a>',
      'Hello world',
    );
    expect(field.textContent).not.toContain('<p>');
    expect(field.querySelector('b')?.textContent).toBe('world');
    expect(field.querySelector('[onerror]')).toBeNull();
    expect(field.querySelector('img')?.getAttribute('src')).toBe('x');
    expect(field.querySelector('a')?.hasAttribute('href')).toBe(false);
  });

  it('puts an uploaded file in the description with its name as text', async () => {
    const user = userEvent.setup();
    const imageName = 'shot"><img src=y onerror="alert(1)">.png';
    const fileName = 'notes<b>.txt';
    uploadFile
      .mockResolvedValueOnce({ url: 'https://files.example.com/a.png?x=1&y=2', fileName: imageName, mimeType: 'image/png' })
      .mockResolvedValueOnce({ url: 'https://files.example.com/b.txt', fileName, mimeType: 'text/plain' });
    renderDialog();

    await user.click(screen.getByRole('button', { name: /^Attachments/ }));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], imageName, { type: 'image/png' }), new File(['y'], fileName, { type: 'text/plain' })] },
    });

    const field = screen.getByRole('textbox', { name: 'Add description...' });
    await waitFor(() => expect(field.querySelector('a')?.textContent).toBe(fileName));
    expect(field.querySelector('[onerror]')).toBeNull();
    expect(field.querySelectorAll('img')).toHaveLength(1);
    const image = field.querySelector('img');
    expect(image?.getAttribute('alt')).toBe(imageName);
    expect(image?.getAttribute('src')).toBe('https://files.example.com/a.png?x=1&y=2');
    expect(field.querySelector('a')?.getAttribute('href')).toBe('https://files.example.com/b.txt');
  });

  it('shows plain text as written and keeps only safe markdown links and images', async () => {
    const field = await shown(
      '1 < 2 & see [docs](https://example.com/a?b=1&c=2) [run](javascript:alert(1)) ![shot](x" onerror="alert(1))',
      '1 < 2 & see',
    );
    expect(field.querySelector('[onerror]')).toBeNull();
    const links = Array.from(field.querySelectorAll('a'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://example.com/a?b=1&c=2', null]);
    const image = field.querySelector('img');
    // The quote stays inside the attribute: nothing breaks out of it.
    expect(image?.getAttribute('src')).toBe('x" onerror="alert(1');
    expect(image?.getAttributeNames().sort()).toEqual(['alt', 'src']);
  });
});

describe('TaskDialog editing a task linked to a company', () => {
  it('saves it on the company side', async () => {
    const user = userEvent.setup();
    const task = { id: 'task_2', title: 'Send the quote', description: '', status: 'todo', priority: null, linkedCompany: { id: 'company_1', name: 'Acme' }, labels: [] } as unknown as Task;
    const { onUpdate } = renderDialog({ editingTask: task, hideRecord: false });

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onUpdate).toHaveBeenCalledWith('task_2', expect.objectContaining({ linkedCompany: { id: 'company_1', name: 'Acme' }, linkedPerson: null }));
  });

  it('saves a task linked to nothing without a link', async () => {
    const user = userEvent.setup();
    const task = { id: 'task_3', title: 'Tidy up', description: '', status: 'todo', priority: null, labels: [] } as unknown as Task;
    const { onUpdate } = renderDialog({ editingTask: task, hideRecord: false });

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onUpdate).toHaveBeenCalledWith('task_3', expect.objectContaining({ linkedCompany: null, linkedPerson: null }));
  });
});

describe('TaskDialog "Create more"', () => {
  function Page({ onSave }: Readonly<{ onSave: (data: { title: string }) => void }>) {
    const [open, setOpen] = useState(true);
    return (
      <I18nProvider initialLanguage="en">
        <TaskDialog
          {...BASE}
          allowCreateMore
          open={open}
          onOpenChange={setOpen}
          onSave={(data) => {
            onSave(data);
            setOpen(false);
          }}
          onUpdate={() => {}}
        />
      </I18nProvider>
    );
  }

  it('comes back empty for the next task after a save, keeping the dialog open', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Page onSave={onSave} />);

    await user.click(screen.getByRole('switch', { name: 'Create more' }));
    await user.type(screen.getByPlaceholderText('Task name...'), 'First');
    await user.click(screen.getByRole('button', { name: 'Create task' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ title: 'First' }));

    await waitFor(() => expect((screen.getByPlaceholderText('Task name...') as HTMLTextAreaElement).value).toBe(''));
    await user.type(screen.getByPlaceholderText('Task name...'), 'Second');
    await user.click(screen.getByRole('button', { name: 'Create task' }));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Second' }));
  });
});
