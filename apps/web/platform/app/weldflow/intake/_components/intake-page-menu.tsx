import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';

type IntakePage = 'requests' | 'roadmap';

const PATHS: Record<IntakePage, string> = {
  requests: '/weldflow/intake',
  roadmap: '/weldflow/intake/roadmap',
};

/** Requests and Roadmap, the two pages of Intake: the first control in each page's header row. */
export function IntakePageMenu({ current }: Readonly<{ current: IntakePage }>) {
  const { t } = useI18n();
  const router = useRouter();
  const pages = t.projects.subNav.intake;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="h-8 px-3 text-sm text-muted-foreground shadow-none">
          {pages[current]}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuRadioGroup value={current} onValueChange={(value) => value !== current && router.push(PATHS[value as IntakePage])}>
          <DropdownMenuRadioItem value="requests">{pages.requests}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="roadmap">{pages.roadmap}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
