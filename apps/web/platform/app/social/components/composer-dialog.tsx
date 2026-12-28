import { useState, useEffect, useMemo, useRef } from 'react';
import { ImagePlus, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Label } from '@weldsuite/ui/components/label';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Input } from '@weldsuite/ui/components/input';
import {
  useSocialAccounts,
  useSocialMedia,
  useSocialTimezones,
  useSocialSettings,
  useCreateSocialPost,
  useUpdateSocialPost,
  useCreateSocialMedia,
  useCreateSocialApproval,
  usePublishSocialPost,
} from '@/hooks/queries/use-social-queries';
import { useFileUpload } from '@/hooks/use-file-upload';
import type { SocialAccount, SocialMedia } from '@weldsuite/app-api-client/domains/social';
import { SocialPlatformIcon } from '@/components/social/social-platform-icon';
import {
  getBrowserTimezone,
  instantToZonedWallClock,
  zonedWallClockToInstant,
  TIMEZONES,
} from '@/lib/timezones';
import { isConnected, isMediaUrl, toastError } from '../lib/feedback';
import { AddAccountDialog } from './add-account-dialog';

interface SocialPost {
  id: string;
  content?: string | null;
  /** Legacy alias used by some callers; prefer `targetAccountIds`. */
  accountIds?: string[] | null;
  targetAccountIds?: string[] | null;
  mediaIds?: string[] | null;
  scheduledAt?: string | null;
  timezone?: string | null;
  status?: string | null;
  /** When it was approved, as long as that approval counts. */
  approvedAt?: string | null;
}

interface ComposerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editPost?: SocialPost | null;
  defaultAccountIds?: string[];
}

function mediaKindFromMime(mimeType: string, fileName: string): 'image' | 'video' | 'gif' {
  if (mimeType === 'image/gif' || fileName.toLowerCase().endsWith('.gif')) return 'gif';
  if (mimeType.startsWith('video/')) return 'video';
  return 'image';
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/** The same ids, in any order. */
const sameIdSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** The accounts of a post; their order means nothing. */
function targetIds(post: SocialPost): string[] {
  return post.targetAccountIds?.length ? post.targetAccountIds : (post.accountIds ?? []);
}

/**
 * Whether the post's approval still covers what is in the composer: it was approved, and the text, media and
 * accounts are what they were (another time is fine). The server applies the same rule
 * (`rust/crates/core-domain/src/social_approval.rs`).
 */
function approvalStands(
  post: SocialPost | null | undefined,
  now: { content: string; accountIds: string[]; mediaIds: string[] },
): boolean {
  if (!post?.approvedAt) return false;
  return (
    now.content === (post.content ?? '') &&
    sameIds(now.mediaIds, post.mediaIds ?? []) &&
    sameIdSet(now.accountIds, targetIds(post))
  );
}

export function ComposerDialog({ open, onOpenChange, editPost, defaultAccountIds }: Readonly<ComposerDialogProps>) {
  const { t, format } = useI18n();
  const st = useTranslations();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [content, setContent] = useState('');
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [selectedMediaIds, setSelectedMediaIds] = useState<string[]>([]);
  const [scheduleMode, setScheduleMode] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [timezone, setTimezone] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [showUrlField, setShowUrlField] = useState(false);
  const [addingAccount, setAddingAccount] = useState(false);
  const { can } = usePermissions();

  const { data: accountsData } = useSocialAccounts();
  const { data: mediaData } = useSocialMedia();
  const { data: timezonesData } = useSocialTimezones();
  const { data: settingsData } = useSocialSettings();

  const createPost = useCreateSocialPost();
  const updatePost = useUpdateSocialPost();
  const createMedia = useCreateSocialMedia();
  const createApproval = useCreateSocialApproval();
  const publishPost = usePublishSocialPost();
  const { uploadFile, isUploading } = useFileUpload({
    folder: 'social-media',
    entityType: 'social',
    isPublic: true,
    allowedTypes: [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'video/mp4',
      'video/webm',
      'video/quicktime',
    ],
    maxFileSize: 25 * 1024 * 1024,
    // The upload says what went wrong (a refused type, the size, storage).
    onError: (message, fileName) =>
      toast.error(format(t.social.messages.uploadFailed, { name: fileName }), { description: message }),
  });

  // Memoised because the option list below derives from it — a fresh `[]` every
  // render would rebuild the dropdown options on every keystroke in the editor.
  const accounts = useMemo(() => accountsData?.data || [], [accountsData]);
  const mediaItems = mediaData?.data || [];
  const timezones = useMemo(
    () => (timezonesData?.data as string[] | undefined) || [],
    [timezonesData],
  );

  // The zone must never be unset: the time typed below is read as wall-clock
  // time in it, so an empty value would leave the entered time ambiguous.
  // Workspace default → viewer's own zone.
  const fallbackTimezone = settingsData?.data?.defaultTimezone || getBrowserTimezone();

  // Empty `timezone` state means "the user hasn't picked one", so the fallback
  // still applies — that way a settings fetch that lands after the dialog opens
  // can refine the default instead of being locked out.
  const effectiveTimezone = timezone || fallbackTimezone;

  // Read inside the reset effect without listing it as a dependency: settings
  // resolving mid-edit must not re-run that effect and wipe the draft.
  const fallbackTimezoneRef = useRef(fallbackTimezone);
  fallbackTimezoneRef.current = fallbackTimezone;

  // The selected zone must always be listed, or the Select renders blank — the
  // workspace default or the viewer's own zone can sit outside the API's list.
  const timezoneOptions = useMemo(() => {
    const list = timezones.length > 0 ? timezones : TIMEZONES.map((tz) => tz.id);
    return list.includes(effectiveTimezone) ? list : [effectiveTimezone, ...list];
  }, [timezones, effectiveTimezone]);

  useEffect(() => {
    if (editPost) {
      setContent(editPost.content || '');
      setSelectedAccountIds(targetIds(editPost));
      setSelectedMediaIds(editPost.mediaIds || []);
      const postTimezone = editPost.timezone || fallbackTimezoneRef.current;
      if (editPost.scheduledAt) {
        setScheduleMode(true);
        // Render the stored instant as the clock time someone in the post's own
        // zone would read — slicing the raw ISO string would show UTC instead.
        setScheduledAt(instantToZonedWallClock(editPost.scheduledAt, postTimezone));
        // Pin the zone that clock was rendered in, so the two can't drift apart.
        setTimezone(postTimezone);
      } else {
        // Clear rather than leave whatever the previous post set. Today the
        // call sites null `editPost` on close, so this branch is reached with
        // the state already reset — but the branch shouldn't depend on that:
        // an unscheduled post must never inherit a schedule.
        setScheduleMode(false);
        setScheduledAt('');
        setTimezone(editPost.timezone || '');
      }
    } else {
      setContent('');
      setSelectedAccountIds(defaultAccountIds || []);
      setSelectedMediaIds([]);
      setScheduleMode(false);
      setScheduledAt('');
      setTimezone('');
    }
    setMediaUrl('');
    setShowUrlField(false);
  }, [editPost, defaultAccountIds, open]);

  const toggleAccount = (id: string, checked: boolean) => {
    setSelectedAccountIds((prev) => {
      if (!checked) return prev.filter((v) => v !== id);
      return prev.includes(id) ? prev : [...prev, id];
    });
  };

  const toggleMedia = (id: string) => {
    setSelectedMediaIds((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id],
    );
  };

  const buildPostData = (status: string) => ({
    content,
    accountIds: selectedAccountIds,
    mediaIds: selectedMediaIds,
    status,
  });

  const handleSaveDraft = async () => {
    try {
      if (editPost) {
        await updatePost.mutateAsync({ id: editPost.id, ...buildPostData('draft') });
      } else {
        await createPost.mutateAsync(buildPostData('draft'));
      }
      toast.success(editPost ? t.social.messages.postUpdated : t.social.messages.postCreated);
      onOpenChange(false);
    } catch (err) {
      toastError(t.social.messages.draftSaveFailed, err);
    }
  };

  const handleSchedule = async () => {
    if (!scheduledAt) return;
    // The input is a bare wall clock; it means what it says in the SELECTED
    // zone, not the browser's. `new Date(scheduledAt)` would silently apply the
    // viewer's own offset and plan the post for the wrong moment.
    const instant = zonedWallClockToInstant(scheduledAt, effectiveTimezone);
    if (!instant) {
      toast.error(t.social.messages.invalidScheduleTime);
      return;
    }
    const payload = {
      ...buildPostData('scheduled'),
      scheduledAt: instant.toISOString(),
      timezone: effectiveTimezone,
    };
    try {
      if (editPost) {
        await updatePost.mutateAsync({ id: editPost.id, ...payload });
      } else {
        await createPost.mutateAsync(payload);
      }
      toast.success(t.social.messages.postScheduled);
      onOpenChange(false);
    } catch (err) {
      toastError(t.social.messages.scheduleFailed, err);
    }
  };

  const publishes = accounts.some(isConnected);
  const canPublishNow =
    can('posts:update') && accounts.some((account) => isConnected(account) && selectedAccountIds.includes(account.id));

  /** Save the post, then have it published within a minute. */
  const handlePublishNow = async () => {
    try {
      let postId = editPost?.id;
      if (postId) {
        await updatePost.mutateAsync({ id: postId, ...buildPostData('draft') });
      } else {
        const res = await createPost.mutateAsync(buildPostData('draft'));
        postId = res.data.id;
      }
      await publishPost.mutateAsync(postId);
      toast.success(t.social.publishing.publishStarted);
      onOpenChange(false);
    } catch (err) {
      toastError(t.social.publishing.publishFailed, err);
    }
  };

  const approvalRequired =
    Boolean(settingsData?.data?.defaultApprovalRequired) &&
    !approvalStands(editPost, { content, accountIds: selectedAccountIds, mediaIds: selectedMediaIds });

  /** Save with the planned time + open an approval request. */
  const handleSubmitForApproval = async () => {
    if (!scheduledAt) return;
    const instant = zonedWallClockToInstant(scheduledAt, effectiveTimezone);
    if (!instant) {
      toast.error(t.social.messages.invalidScheduleTime);
      return;
    }
    try {
      let postId = editPost?.id;
      const payload = {
        ...buildPostData('pending_approval'),
        scheduledAt: instant.toISOString(),
        timezone: effectiveTimezone,
      };
      if (!postId) {
        const res = await createPost.mutateAsync(payload);
        postId = res.data?.id;
      } else {
        await updatePost.mutateAsync({ id: postId, ...payload });
      }
      if (postId) {
        await createApproval.mutateAsync({
          postId,
          status: 'pending',
          submissionNotes: undefined,
        });
      }
      toast.success(t.social.messages.approvalSubmitted);
      onOpenChange(false);
    } catch (err) {
      toastError(t.social.messages.approvalFailed, err);
    }
  };

  const registerUploadedMedia = async (uploaded: {
    fileName: string;
    url: string;
    mimeType: string;
    fileSize: number;
  }) => {
    const res = await createMedia.mutateAsync({
      fileName: uploaded.fileName,
      url: uploaded.url,
      mimeType: uploaded.mimeType,
      fileSize: uploaded.fileSize,
      mediaType: mediaKindFromMime(uploaded.mimeType, uploaded.fileName),
      status: 'ready',
      thumbnailUrl: uploaded.mimeType.startsWith('image/') ? uploaded.url : undefined,
    });
    const newId = res.data?.id;
    if (newId) setSelectedMediaIds((prev) => [...prev, newId]);
  };

  const handleFilePick = async (files: FileList | null) => {
    if (!files?.length) return;
    try {
      for (const file of Array.from(files)) {
        // A failed upload has been reported by the hook's onError.
        const uploaded = await uploadFile(file);
        if (uploaded) await registerUploadedMedia(uploaded);
      }
    } catch (err) {
      toastError(t.social.messages.mediaAddFailed, err);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAddMediaUrl = async () => {
    const url = mediaUrl.trim();
    if (!url) return;
    // Only a real link: anything else would sit in the library as a broken image.
    if (!isMediaUrl(url)) {
      toast.error(t.social.messages.invalidMediaUrl);
      return;
    }
    try {
      const res = await createMedia.mutateAsync({
        fileName: new URL(url).pathname.split('/').pop() || 'image',
        url,
        mediaType: 'image',
        status: 'ready',
      });
      const newId = res.data?.id;
      if (newId) setSelectedMediaIds((prev) => [...prev, newId]);
      setMediaUrl('');
    } catch (err) {
      toastError(t.social.messages.mediaAddFailed, err);
    }
  };

  const isLoading =
    createPost.isPending ||
    updatePost.isPending ||
    createApproval.isPending ||
    publishPost.isPending ||
    createMedia.isPending ||
    isUploading;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editPost ? t.social.posts.editPost : t.social.posts.newPost}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Account selection — checkboxes, not a Popover MultiSelect: Radix
              Dialog traps pointer events so a portaled popover cannot be clicked. */}
          <div className="space-y-1.5">
            <Label>{t.social.accounts.connectedAccounts}</Label>
            {accounts.length === 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-muted-foreground">
                  {st('sweep.miscA.composerDialog.noAccountsHint')}
                </p>
                {can('posts:create') && (
                  <Button type="button" variant="outline" size="sm" onClick={() => setAddingAccount(true)}>
                    <Plus className="mr-1.5 h-4 w-4" />
                    {t.social.accounts.addAccount}
                  </Button>
                )}
              </div>
            ) : (
              <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
                {accounts.map((account: SocialAccount) => {
                  const checked = selectedAccountIds.includes(account.id);
                  const platformName =
                    t.social.accounts.platforms[
                      account.platform as keyof typeof t.social.accounts.platforms
                    ] ?? account.platform;
                  const named = account.username
                    ? `${account.name} (@${account.username})`
                    : account.name;
                  return (
                    <label
                      key={account.id}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) => toggleAccount(account.id, Boolean(v))}
                      />
                      <SocialPlatformIcon platform={account.platform} colored className="h-4 w-4" />
                      <span className="min-w-0 flex-1 truncate text-sm">{named}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {publishes && !isConnected(account)
                          ? `${platformName} · ${t.social.publishing.planning}`
                          : platformName}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Content */}
          <div className="space-y-1.5">
            <Label>{t.social.posts.content}</Label>
            <Textarea
              placeholder={t.social.compose.whatToShare}
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            <p className="text-right text-xs text-muted-foreground">
              {st('sweep.miscA.composerDialog.charactersCount', { count: content.length })}
            </p>
          </div>

          {/* Media */}
          <div className="space-y-2">
            <Label>{t.social.media.title}</Label>
            {mediaItems.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {mediaItems.map((item: SocialMedia) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => toggleMedia(item.id)}
                    className={`relative flex h-16 w-16 items-center justify-center overflow-hidden rounded border-2 text-xs ${
                      selectedMediaIds.includes(item.id)
                        ? 'border-primary'
                        : 'border-transparent'
                    }`}
                  >
                    {item.thumbnailUrl || item.url ? (
                      <img
                        src={item.thumbnailUrl || item.url || undefined}
                        alt={item.fileName || st('sweep.miscA.composerDialog.mediaAlt')}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="text-muted-foreground">{item.fileName}</span>
                    )}
                  </button>
                ))}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime"
              multiple
              className="hidden"
              onChange={(e) => void handleFilePick(e.target.files)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
              >
                {isUploading ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <ImagePlus className="mr-1.5 h-4 w-4" />
                )}
                {isUploading
                  ? st('sweep.miscA.composerDialog.uploading')
                  : st('sweep.miscA.composerDialog.chooseFiles')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowUrlField((v) => !v)}
              >
                {st('sweep.miscA.composerDialog.orPasteUrl')}
              </Button>
            </div>

            {showUrlField && (
              <div className="flex gap-2">
                <Input
                  type="url"
                  inputMode="url"
                  placeholder="https://..."
                  aria-label={st('sweep.miscA.composerDialog.orPasteUrl')}
                  value={mediaUrl}
                  onChange={(e) => setMediaUrl(e.target.value)}
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleAddMediaUrl()}
                  disabled={!mediaUrl || createMedia.isPending}
                >
                  {st('sweep.miscA.composerDialog.add')}
                </Button>
              </div>
            )}
          </div>

          {/* Schedule toggle */}
          <div className="flex items-center gap-2">
            <Checkbox
              checked={scheduleMode}
              onCheckedChange={(v) => setScheduleMode(Boolean(v))}
              id="schedule-toggle"
            />
            <Label htmlFor="schedule-toggle">{t.social.posts.schedulePost}</Label>
          </div>

          {scheduleMode && (
            <div className="space-y-3 pl-6">
              <div className="space-y-1.5">
                <Label>{t.social.posts.scheduledFor}</Label>
                <Input
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                />
              </div>
              {/* Always rendered: the zone decides what the time above means,
                  so hiding it when the API list is empty would leave the entered
                  time unexplained. Falls back to the locally derived list. */}
              <div className="space-y-1.5">
                <Label>{t.social.settings.defaultTimezone}</Label>
                <Select value={effectiveTimezone} onValueChange={setTimezone}>
                  <SelectTrigger>
                    <SelectValue placeholder={st('sweep.miscA.composerDialog.selectTimezone')} />
                  </SelectTrigger>
                  <SelectContent>
                    {timezoneOptions.map((tz) => (
                      <SelectItem key={tz} value={tz}>
                        {tz}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => void handleSaveDraft()}
            disabled={isLoading || !content}
          >
            {t.social.posts.saveDraft}
          </Button>
          {!scheduleMode && !approvalRequired && canPublishNow && (
            <Button onClick={() => void handlePublishNow()} disabled={isLoading || !content}>
              {t.social.publishing.publishNow}
            </Button>
          )}
          {scheduleMode && approvalRequired && (
            <Button
              variant="secondary"
              onClick={() => void handleSubmitForApproval()}
              disabled={
                isLoading ||
                !content ||
                !scheduledAt ||
                selectedAccountIds.length === 0
              }
            >
              {t.social.posts.submitForApproval}
            </Button>
          )}
          {scheduleMode && !approvalRequired && (
            <Button
              variant="secondary"
              onClick={() => void handleSchedule()}
              disabled={
                isLoading ||
                !content ||
                !scheduledAt ||
                selectedAccountIds.length === 0
              }
            >
              {t.social.actions.schedule}
            </Button>
          )}
        </DialogFooter>
        <AddAccountDialog
          open={addingAccount}
          onOpenChange={setAddingAccount}
          onAdded={(id) => toggleAccount(id, true)}
        />
      </DialogContent>
    </Dialog>
  );
}
