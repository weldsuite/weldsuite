import { useId, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import type { FeedItems } from '@weldsuite/app-api-client/schemas/weldconnect';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { useFeedPreview, useWorkflowFeeds } from '@/hooks/queries/use-automation-queries';
import { useI18n } from '@/lib/i18n/provider';
import { feedErrorMessage, parseFeedUrl, readFeedSettings, type FeedSettings } from '../lib/feed-settings';

interface FeedTriggerFieldsProps {
  workflowId: string;
  /** The trigger as the editor holds it, unsaved changes included. */
  trigger: Record<string, unknown> | undefined;
  onChange: (settings: FeedSettings) => void;
}

/** Settings of a trigger that starts on new items in an RSS or Atom feed. */
export function FeedTriggerFields({ workflowId, trigger, onChange }: Readonly<FeedTriggerFieldsProps>) {
  const { t, language } = useI18n();
  const tf = t.weldconnect.triggerConfigDialog.feed;
  const id = useId();
  const settings = readFeedSettings(trigger);
  const url = settings.feedUrl.trim();
  const isValid = parseFeedUrl(url) !== null;

  // An address is only called wrong once the user has left the field.
  const [touched, setTouched] = useState(false);
  const showInvalid = touched && url !== '' && !isValid;

  const [checkedUrl, setCheckedUrl] = useState('');
  const isChecked = checkedUrl !== '' && checkedUrl === url;
  const { data, isFetching, isError, refetch } = useFeedPreview(checkedUrl, isChecked);
  const preview = isChecked && !isFetching ? data?.data : undefined;
  const isChecking = isChecked && isFetching;

  const { data: feeds } = useWorkflowFeeds(workflowId);
  const lastCheck = feeds?.data.find((feed) => feed.triggerId === trigger?.id && feed.url === url);

  const handleCheck = () => {
    if (isChecked) void refetch();
    else setCheckedUrl(url);
  };

  let checkError: string | null = null;
  if (preview && !preview.ok) checkError = feedErrorMessage(preview.error, tf.errors);
  else if (isChecked && !isFetching && isError) checkError = tf.errors.unknown;

  return (
    <div className="space-y-4 pt-3 border-t">
      <div className="space-y-2">
        <Label htmlFor={`${id}-url`} className="text-xs">{tf.urlLabel}</Label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">{tf.urlHint}</p>
        <Input
          id={`${id}-url`}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={2000}
          placeholder="https://"
          value={settings.feedUrl}
          onChange={(event) => onChange({ ...settings, feedUrl: event.target.value })}
          onBlur={() => setTouched(true)}
          aria-invalid={showInvalid}
          aria-describedby={showInvalid ? `${id}-hint ${id}-invalid` : `${id}-hint`}
        />
        {showInvalid && <p id={`${id}-invalid`} className="text-xs text-destructive">{tf.urlInvalid}</p>}
        <Button type="button" variant="outline" size="sm" onClick={handleCheck} disabled={!isValid || isChecking}>
          {isChecking && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          {isChecking ? tf.checking : tf.check}
        </Button>
        {/* Always in the page, so that a screen reader announces what appears in it. */}
        <div aria-live="polite">
          {preview?.ok && (
            <div className="flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-xs">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-green-600 dark:text-green-400" />
              <div className="min-w-0 space-y-1">
                <p className="break-words">
                  {tf.found.replace('{count}', String(preview.itemCount)).replace('{title}', () => preview.title || url)}
                </p>
                {preview.items[0] && (
                  <p className="break-words text-muted-foreground">
                    {tf.newest.replace('{title}', () => preview.items[0].title)}
                  </p>
                )}
              </div>
            </div>
          )}
          {checkError && (
            <div className="flex items-start gap-2 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
              <p>{checkError}</p>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label id={`${id}-items`} className="text-xs">{tf.itemsLabel}</Label>
        <RadioGroup
          value={settings.feedItems}
          onValueChange={(value) => onChange({ ...settings, feedItems: value as FeedItems })}
          aria-labelledby={`${id}-items`}
          className="flex flex-col gap-2"
        >
          <div className="flex items-center space-x-2">
            <RadioGroupItem value="new" id={`${id}-new`} />
            <Label htmlFor={`${id}-new`} className="text-sm cursor-pointer">{tf.itemsNew}</Label>
          </div>
          <div className="flex items-start space-x-2">
            <RadioGroupItem value="new_and_updated" id={`${id}-all`} aria-describedby={`${id}-all-hint`} className="mt-0.5" />
            <div className="space-y-1">
              <Label htmlFor={`${id}-all`} className="text-sm cursor-pointer">{tf.itemsAll}</Label>
              <p id={`${id}-all-hint`} className="text-xs text-muted-foreground">{tf.itemsAllHint}</p>
            </div>
          </div>
        </RadioGroup>
      </div>

      <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
        <p>{tf.timing}</p>
        {lastCheck?.lastCheckedAt && (
          <p className={lastCheck.lastError ? 'text-destructive' : undefined}>
            {(lastCheck.lastError ? tf.lastFailed : tf.lastChecked).replace(
              '{time}',
              new Date(lastCheck.lastCheckedAt).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }),
            )}
            {lastCheck.lastError && ` ${feedErrorMessage(lastCheck.lastError, tf.errors)}`}
          </p>
        )}
      </div>
    </div>
  );
}
