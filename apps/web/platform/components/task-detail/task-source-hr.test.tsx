import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { TaskHrSource } from '@weldsuite/app-api-client/domains/tasks';

const granted = vi.hoisted(() => new Set<string>());

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => granted.has(permission) }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

import { TaskSourceHr } from './task-source-hr';

const SOURCE: TaskHrSource = {
  checklistName: 'New colleague',
  checklistKind: 'onboarding',
  employeeId: 'hremp_1',
  employeeName: 'Zach Zwart',
  own: false,
};

beforeEach(() => granted.clear());

describe('TaskSourceHr', () => {
  it('links to the employee for who may open them', () => {
    granted.add('employees:read');
    render(<TaskSourceHr source={SOURCE} />);
    expect(screen.getByRole('link', { name: 'Onboarding of Zach Zwart' })).toHaveAttribute(
      'href',
      '/weldhr/employees?stack=hr_employee:hremp_1:fullscreen',
    );
  });

  it('names the employee without a link for who may not', () => {
    render(<TaskSourceHr source={{ ...SOURCE, checklistKind: 'offboarding' }} />);
    expect(screen.getByText('Offboarding of Zach Zwart')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it("links to the viewer's own tasks when it is about them", () => {
    render(<TaskSourceHr source={{ ...SOURCE, own: true }} />);
    expect(screen.getByRole('link', { name: 'Your onboarding' })).toHaveAttribute('href', '/weldhr/me/tasks');
  });
});
