import { cn } from '@weldsuite/ui/lib/utils';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Link, usePathname, useRouter } from '@/lib/router';
import { getTranslations } from '@/lib/i18n';
import { currentDeskSettingsLink, deskSettingsSections } from './settings-sections';

/**
 * The column of WeldDesk's settings pages beside each of them, grouped and
 * styled like the Integrations page's categories column. The page you are on
 * (or one of its sub-pages) is marked.
 */
export function DeskSettingsNav({ className }: Readonly<{ className?: string }>) {
  const pathname = usePathname();
  const td = getTranslations('settings').welddesk;
  const sections = deskSettingsSections();
  const current = currentDeskSettingsLink(sections, pathname);

  return (
    <nav aria-label={td.title} className={cn('space-y-6', className)}>
      {sections.map((section) => (
        <div key={section.id}>
          <h2 className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">
            {section.title}
          </h2>
          <ul className="flex flex-col gap-1">
            {section.links.map((link) => {
              const isCurrent = link.id === current?.id;
              return (
                <li key={link.id}>
                  <Link
                    href={link.href}
                    aria-current={isCurrent ? 'page' : undefined}
                    className={cn(
                      '-ml-3 mr-3 block rounded-lg px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      // The open page: weight as well as colour, so it doesn't rest on colour alone.
                      isCurrent
                        ? 'bg-accent font-medium text-foreground'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    {link.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * The same pages as a picker, for screens too narrow for the column: it shows
 * the page you are on and opens the others.
 */
export function DeskSettingsPicker({ className }: Readonly<{ className?: string }>) {
  const pathname = usePathname();
  const router = useRouter();
  const td = getTranslations('settings').welddesk;
  const sections = deskSettingsSections();
  const current = currentDeskSettingsLink(sections, pathname);

  return (
    <Select value={current?.href} onValueChange={(href) => router.push(href)}>
      <SelectTrigger aria-label={td.title} className={cn('w-full', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {sections.map((section) => (
          <SelectGroup key={section.id}>
            <SelectLabel>{section.title}</SelectLabel>
            {section.links.map((link) => (
              <SelectItem key={link.id} value={link.href}>
                {link.title}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
