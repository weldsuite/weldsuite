import { useMemo } from 'react';
import { Users } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { useBoundAudienceCount, useBoundTopics } from '@/hooks/queries/use-bound-queries';
import { useLists } from '@/hooks/queries/use-lists-queries';
import { useReachFormat } from '@/lib/reach/format';
import type { CampaignForm } from './form';

interface StepProps {
  form: CampaignForm;
  onChange: (patch: Partial<CampaignForm>) => void;
  disabled: boolean;
}

/** Who gets the campaign: the campaign's name, the topic it is about, CRM lists to narrow it down or leave out, and a live count. */
export function AudienceStep({ form, onChange, disabled }: Readonly<StepProps>) {
  const t = useTranslations();
  const topics = useBoundTopics();
  const lists = useLists('person');

  const activeTopics = useMemo(() => (topics.data ?? []).filter((topic) => topic.archivedAt === null), [topics.data]);
  const listOptions = useMemo(
    () => (lists.data?.data ?? []).map((list) => ({ value: list.id, label: list.name, description: list.memberCount === undefined ? undefined : t('weldbound.campaigns.audience.members', { count: list.memberCount }) })),
    [lists.data, t],
  );

  const count = useBoundAudienceCount(form.topicId ? { topicId: form.topicId, listIds: form.listIds, excludeListIds: form.excludeListIds } : null);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="max-w-2xl space-y-6">
        <div className="space-y-1.5">
          <Label htmlFor="weldbound-campaign-name">{t('weldbound.campaigns.audience.name')}</Label>
          <Input id="weldbound-campaign-name" value={form.name} maxLength={255} disabled={disabled} onChange={(event) => onChange({ name: event.target.value })} />
          <p className="text-xs text-muted-foreground">{t('weldbound.campaigns.audience.nameHint')}</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="weldbound-campaign-topic">{t('weldbound.campaigns.audience.topic')}</Label>
          {topics.isError ? (
            <ErrorState message={t('weldbound.campaigns.audience.topicsFailed')} onRetry={() => void topics.refetch()} />
          ) : (
            <Select value={form.topicId ?? ''} disabled={disabled || topics.isLoading} onValueChange={(topicId) => onChange({ topicId })}>
              <SelectTrigger id="weldbound-campaign-topic">
                <SelectValue placeholder={t('weldbound.campaigns.audience.topicPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {activeTopics.map((topic) => (
                  <SelectItem key={topic.id} value={topic.id}>
                    {topic.name}
                    {topic.subscriberCount !== undefined && <span className="ml-2 text-muted-foreground">({topic.subscriberCount})</span>}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <p className="text-xs text-muted-foreground">{t('weldbound.campaigns.audience.topicHint')}</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="weldbound-campaign-include">{t('weldbound.campaigns.audience.include')}</Label>
          <MultiSelect
            id="weldbound-campaign-include"
            options={listOptions.filter((option) => !form.excludeListIds.includes(option.value))}
            value={form.listIds}
            onChange={(listIds) => onChange({ listIds })}
            disabled={disabled || lists.isLoading}
            placeholder={t('weldbound.campaigns.audience.includePlaceholder')}
            searchPlaceholder={t('weldbound.campaigns.audience.searchLists')}
            emptyText={t('weldbound.campaigns.audience.noLists')}
          />
          <p className="text-xs text-muted-foreground">{t('weldbound.campaigns.audience.includeHint')}</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="weldbound-campaign-exclude">{t('weldbound.campaigns.audience.exclude')}</Label>
          <MultiSelect
            id="weldbound-campaign-exclude"
            options={listOptions.filter((option) => !form.listIds.includes(option.value))}
            value={form.excludeListIds}
            onChange={(excludeListIds) => onChange({ excludeListIds })}
            disabled={disabled || lists.isLoading}
            placeholder={t('weldbound.campaigns.audience.excludePlaceholder')}
            searchPlaceholder={t('weldbound.campaigns.audience.searchLists')}
            emptyText={t('weldbound.campaigns.audience.noLists')}
          />
        </div>
      </div>

      <aside aria-labelledby="weldbound-audience-count" className="h-fit rounded-lg border bg-card p-4">
        <h2 id="weldbound-audience-count" className="mb-2 flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Users className="size-4" aria-hidden />
          {t('weldbound.campaigns.audience.countTitle')}
        </h2>
        <div role="status" aria-live="polite">
          {form.topicId ? <AudienceCount count={count} /> : <p className="text-sm text-muted-foreground">{t('weldbound.campaigns.audience.countNoTopic')}</p>}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{t('weldbound.campaigns.audience.countNote')}</p>
      </aside>
    </div>
  );
}

/** How many contacts the chosen topic and lists reach right now. */
function AudienceCount({ count }: Readonly<{ count: ReturnType<typeof useBoundAudienceCount> }>) {
  const t = useTranslations();
  const format = useReachFormat();
  if (count.isLoading) return <Skeleton className="h-9 w-24" />;
  if (count.isError) return <ErrorState message={t('weldbound.campaigns.audience.countFailed')} onRetry={() => void count.refetch()} />;
  return (
    <>
      <p className="text-3xl font-bold tabular-nums">{format.number(count.data?.count ?? 0)}</p>
      <p className="text-sm text-muted-foreground">{t('weldbound.campaigns.audience.countLabel')}</p>
      {count.data?.count === 0 && <InfoBanner variant="warning" className="mt-3">{t('weldbound.campaigns.audience.countZero')}</InfoBanner>}
    </>
  );
}
