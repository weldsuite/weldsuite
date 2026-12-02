import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Archive, Folder, LayoutTemplate } from 'lucide-react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ContextMenu, ContextMenuTrigger } from '@weldsuite/ui/components/context-menu';
import {
  ColoredItemContextContent,
  ColoredItemDropdown,
  hasColoredContextMenu,
  type MenuItemProps,
} from './app-sidebar-layout';

// The extra entries a colored-square item adds to its ⋮ and right-click menus.

function project(over: Partial<MenuItemProps> = {}): MenuItemProps {
  return { title: 'Website', href: '/weldflow/project/p1', icon: Folder, iconStyle: 'colored-square', ...over };
}

const extras = () => [
  { label: 'Save as template', icon: LayoutTemplate, onClick: vi.fn() },
  { label: 'Close project', icon: Archive, onClick: vi.fn() },
];

const inI18n = (ui: React.ReactNode) => render(<I18nProvider initialLanguage="en">{ui}</I18nProvider>);
const itemNames = () => screen.getAllByRole('menuitem').map((item) => item.textContent);

describe('colored-square item menus', () => {
  it('lists the extra entries after the built-in ones and before Delete, and runs them', async () => {
    const user = userEvent.setup();
    const extraActions = extras();
    inI18n(<ColoredItemDropdown item={project({ onRename: vi.fn(), onDelete: vi.fn(), extraActions })} />);
    await user.click(screen.getByRole('button', { name: /Website/ }));
    expect(itemNames()).toEqual(['Rename', 'Save as template', 'Close project', 'Delete']);
    expect(screen.getAllByRole('separator')).toHaveLength(2);
    await user.click(screen.getByRole('menuitem', { name: 'Close project' }));
    expect(extraActions[1]!.onClick).toHaveBeenCalled();
  });

  it('puts no separator above the extra entries when they come first', async () => {
    const user = userEvent.setup();
    inI18n(<ColoredItemDropdown item={project({ onDelete: vi.fn(), extraActions: extras() })} />);
    await user.click(screen.getByRole('button', { name: /Website/ }));
    expect(itemNames()).toEqual(['Save as template', 'Close project', 'Delete']);
    expect(screen.getAllByRole('separator')).toHaveLength(1);
  });

  it('shows the extra entries in the right-click menu too', async () => {
    const user = userEvent.setup();
    const extraActions = extras();
    inI18n(
      <ContextMenu>
        <ContextMenuTrigger>row</ContextMenuTrigger>
        <ColoredItemContextContent item={project({ onDuplicate: vi.fn(), extraActions })} />
      </ContextMenu>,
    );
    fireEvent.contextMenu(screen.getByText('row'));
    expect(await screen.findByRole('menuitem', { name: 'Save as template' })).toBeInTheDocument();
    expect(itemNames()).toEqual(['Duplicate', 'Save as template', 'Close project']);
    await user.click(screen.getByRole('menuitem', { name: 'Save as template' }));
    expect(extraActions[0]!.onClick).toHaveBeenCalled();
  });

  it('gives an item with only extra entries the menus', () => {
    expect(hasColoredContextMenu(project({ extraActions: extras() }))).toBe(true);
    expect(hasColoredContextMenu(project({ extraActions: [] }))).toBe(false);
    expect(hasColoredContextMenu(project({ iconStyle: 'default', extraActions: extras() }))).toBe(false);
  });
});
