/** Where something was read: the app, the title, when, and the words that say it. */
import type { KnowSource } from '@weldsuite/app-api-client/schemas/know-assistant';
import { AppIcon } from '@/components/app-icon';
import { Link } from '@/lib/router';
import { useKnowFormat } from './format';

export function SourceLine({ source }: Readonly<{ source: KnowSource }>) {
  const { day } = useKnowFormat();
  const title = source.url ? (
    <Link href={source.url} className="underline underline-offset-4">
      {source.title}
    </Link>
  ) : (
    source.title
  );
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span aria-hidden="true" className="mt-0.5 shrink-0">
        <AppIcon icon={source.app} className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{title}</p>
        {source.quote ? <q className="mt-0.5 block text-muted-foreground">{source.quote}</q> : null}
      </div>
      {source.at ? (
        <time dateTime={source.at} className="shrink-0 text-[13px] text-muted-foreground">
          {day(source.at)}
        </time>
      ) : null}
    </li>
  );
}
