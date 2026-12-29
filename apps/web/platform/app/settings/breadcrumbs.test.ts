import { describe, it, expect } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { buildBreadcrumbSegments } from './breadcrumbs';

const labels = (pathname: string) =>
  buildBreadcrumbSegments(pathname, en.settings.title, en.settings.menu).map((s) => s.label);

describe('buildBreadcrumbSegments', () => {
  it('shows the profile label on the settings index', () => {
    expect(labels('/settings')).toEqual([en.settings.title, 'Profile']);
  });

  it('uses the translated menu title instead of the raw segment', () => {
    expect(labels('/settings/api-keys')).toEqual([en.settings.title, 'API keys']);
    expect(labels('/settings/team')).toEqual([en.settings.title, 'Team members']);
    expect(labels('/settings/activity')).toEqual([en.settings.title, 'Activity log']);
  });

  it('labels the single sign-on page in the active locale', () => {
    expect(labels('/settings/sso')).toEqual([en.settings.title, 'Single sign-on']);
    const segments = buildBreadcrumbSegments('/settings/sso', nl.settings.title, nl.settings.menu);
    expect(segments.at(-1)?.label).toBe(nl.settings.menu.sso);
  });

  it('labels the legacy /settings/general alias like Business Settings', () => {
    expect(labels('/settings/general')).toEqual([en.settings.title, 'Business settings']);
    expect(labels('/settings/business')).toEqual([en.settings.title, 'Business settings']);
  });

  it('leaves the id of a role or custom object out until its page has named it', () => {
    expect(labels('/settings/custom-objects/cobj_1')).toEqual([en.settings.title, en.settings.menu.customObjects]);
    expect(labels('/settings/desktop')).toEqual([en.settings.title, en.settings.menu.desktopApp]);
    const named = buildBreadcrumbSegments('/settings/roles/role_1', en.settings.title, en.settings.menu, {
      '/settings/roles': 'Roles',
      '/settings/roles/role_1': 'Bookkeeper',
    });
    expect(named.slice(1)).toEqual([{ label: 'Roles', href: '/settings/roles' }, { label: 'Bookkeeper' }]);
  });

  it('follows the active locale', () => {
    const segments = buildBreadcrumbSegments('/settings/general', nl.settings.title, nl.settings.menu);
    expect(segments.at(-1)?.label).toBe(nl.settings.menu.businessSettings);
  });

  it('keeps the weld* overrides; Apps has no page of its own, so no link (TASK-1427)', () => {
    expect(buildBreadcrumbSegments('/settings/apps/weldcrm', en.settings.title, en.settings.menu)).toEqual([
      { label: en.settings.title, href: '/settings' },
      { label: 'Apps' },
      { label: 'WeldCRM' },
    ]);
  });

  it('keeps the WeldHR override', () => {
    expect(buildBreadcrumbSegments('/settings/apps/weldhr', en.settings.title, en.settings.menu)).toEqual([
      { label: en.settings.title, href: '/settings' },
      { label: 'Apps' },
      { label: 'WeldHR' },
    ]);
  });

  it('labels the entities pages and leaves the entity id out', () => {
    expect(labels('/settings/entities')).toEqual([en.settings.title, 'Bookkeeping & payroll']);
    expect(buildBreadcrumbSegments('/settings/entities/ent_123/edit', en.settings.title, en.settings.menu)).toEqual([
      { label: en.settings.title, href: '/settings' },
      { label: 'Bookkeeping & payroll', href: '/settings/entities' },
      { label: 'Edit entity' },
    ]);
    expect(labels('/settings/entities/add')).toEqual([en.settings.title, 'Bookkeeping & payroll', 'New entity']);
  });

  it('puts an entity\'s invoice templates and their designer under the entity, without the ids', () => {
    expect(buildBreadcrumbSegments('/settings/entities/ent_123/invoice-templates', en.settings.title, en.settings.menu)).toEqual([
      { label: en.settings.title, href: '/settings' },
      { label: 'Bookkeeping & payroll', href: '/settings/entities' },
      { label: 'Edit entity', href: '/settings/entities/ent_123/edit' },
      { label: 'Invoice templates' },
    ]);
    expect(
      buildBreadcrumbSegments('/settings/entities/ent_123/invoice-templates/itpl_9', en.settings.title, en.settings.menu),
    ).toEqual([
      { label: en.settings.title, href: '/settings' },
      { label: 'Bookkeeping & payroll', href: '/settings/entities' },
      { label: 'Edit entity', href: '/settings/entities/ent_123/edit' },
      { label: 'Invoice templates', href: '/settings/entities/ent_123/invoice-templates' },
      { label: 'Edit template' },
    ]);
  });

  it('falls back to a capitalized segment for unknown paths', () => {
    expect(labels('/settings/some-new-page')).toEqual([en.settings.title, 'Some new page']);
  });
});

describe('buildBreadcrumbSegments for WeldDesk settings pages', () => {
  const pageLabels = { '/settings/apps/welddesk/chat-widget': 'Chat widget', '/settings/apps/welddesk/email': 'Email' };

  it('names a WeldDesk page by its own title, under WeldDesk', () => {
    expect(buildBreadcrumbSegments('/settings/apps/welddesk/email', en.settings.title, en.settings.menu, pageLabels)).toEqual([
      { label: en.settings.title, href: '/settings' },
      { label: en.settings.menu.apps },
      { label: 'WeldDesk', href: '/settings/apps/welddesk' },
      { label: 'Email' },
    ]);
  });

  it('leaves a chat widget\'s id out of the trail', () => {
    expect(
      buildBreadcrumbSegments('/settings/apps/welddesk/chat-widget/wgt_123', en.settings.title, en.settings.menu, pageLabels),
    ).toEqual([
      { label: en.settings.title, href: '/settings' },
      { label: en.settings.menu.apps },
      { label: 'WeldDesk', href: '/settings/apps/welddesk' },
      { label: 'Chat widget', href: '/settings/apps/welddesk/chat-widget' },
    ]);
  });

  it('links a WeldBooks bank account back to the Payment runs tab, without the account id', () => {
    expect(
      buildBreadcrumbSegments('/settings/apps/weldbooks/payment-runs/bnk_1', en.settings.title, en.settings.menu, {
        '/settings/apps/weldbooks/payment-runs': 'Payment runs',
      }),
    ).toEqual([
      { label: en.settings.title, href: '/settings' },
      { label: en.settings.menu.apps },
      { label: 'WeldBooks', href: '/settings/apps/weldbooks' },
      { label: 'Payment runs', href: '/settings/apps/weldbooks?tab=payment-runs' },
    ]);
  });

  it('labels the legal entities pages and leaves the entity id out', () => {
    expect(labels('/settings/legal-entities')).toEqual([en.settings.title, 'Legal entities']);
    expect(labels('/settings/legal-entities/lent_123')).toEqual([en.settings.title, 'Legal entities']);
    const segments = buildBreadcrumbSegments('/settings/legal-entities', nl.settings.title, nl.settings.menu);
    expect(segments.at(-1)?.label).toBe('Juridische entiteiten');
  });
});
