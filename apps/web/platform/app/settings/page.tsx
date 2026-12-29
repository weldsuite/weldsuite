
import * as React from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { ProfileSection, type ProfileData } from '@/components/settings';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { WorkingHoursEditor, DEFAULT_HOURS } from '@/components/working-hours/working-hours-editor';
import {
  useWorkingHours,
  useUpdateWorkingHours,
  type WorkingHours,
} from '@/hooks/queries/use-settings-queries';
import {
  useSelfProfile,
  useUpdateSelfProfile,
  useUploadSelfAvatar,
} from '@/hooks/queries/use-self-profile-queries';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { useCurrentUserAvatar } from '@/hooks/use-member-avatar';
import { useI18n } from '@/lib/i18n/provider';
import { toast } from 'sonner';
import { getBrowserTimezone } from '@/lib/timezones';
import {
  hasProfileErrors,
  normalizePhone,
  resolveProfileTimezone,
  validateProfile,
} from '@/lib/profile-validation';
import { SettingsProfileSkeleton } from '@/app/settings/skeletons';

const EMPTY_PROFILE: ProfileData = {
  name: '',
  email: '',
  nickname: '',
  phone: '',
  jobTitle: '',
  bio: '',
  timezone: 'UTC',
  avatar: '',
};

/** The fields Save sends; the avatar is saved by its own upload. */
const EDITABLE_FIELDS = ['name', 'nickname', 'phone', 'jobTitle', 'bio', 'timezone'] as const;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function SettingsProfilePage() {
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [profileData, setProfileData] = React.useState<ProfileData>(EMPTY_PROFILE);
  // What the form was filled with, or last saved: Cancel puts it back, and
  // only a difference from it counts as an unsaved change.
  const [loadedProfile, setLoadedProfile] = React.useState<ProfileData>(EMPTY_PROFILE);
  // The zone shown is the browser's, not a saved one: picking that same zone is still something to save.
  const [timezonePrefilled, setTimezonePrefilled] = React.useState(false);
  const [timezonePicked, setTimezonePicked] = React.useState(false);
  const profileChanged =
    EDITABLE_FIELDS.some((field) => profileData[field] !== loadedProfile[field]) ||
    (timezonePrefilled && timezonePicked);
  const { t } = useI18n();
  const ts = t.settings.profile;

  // The profile is shared with the rest of the app (it is where your avatar
  // everywhere comes from), so saves and uploads go through its cache.
  const { data: profile, isPending, isError } = useSelfProfile();
  const updateProfile = useUpdateSelfProfile();
  const uploadAvatar = useUploadSelfAvatar();
  // The same picture the sidebar, your messages and your teammates show.
  const avatar = useCurrentUserAvatar();
  const { isPersonal } = usePersonalWorkspace();
  const saving = updateProfile.isPending || uploadAvatar.isPending;

  // Fill the form from the first profile that arrives; a later refetch must
  // not overwrite what the user is typing.
  const formFilled = React.useRef(false);
  React.useEffect(() => {
    if (!profile || formFilled.current) return;
    formFilled.current = true;
    // 'UTC' is the API's untouched default, not a choice: show the
    // browser's zone instead. That is no edit of the user's, so it doesn't
    // offer Save by itself; the next save sends it along.
    const tz = resolveProfileTimezone(profile.timezone, getBrowserTimezone());
    const filled: ProfileData = {
      name: profile.name || '',
      email: profile.email || '',
      nickname: profile.nickname || '',
      phone: profile.phone || '',
      jobTitle: profile.jobTitle || '',
      bio: profile.bio || '',
      timezone: tz.timezone,
      avatar: profile.picture || '',
    };
    setLoadedProfile(filled);
    setProfileData(filled);
    setTimezonePrefilled(tz.prefilled);
  }, [profile]);

  React.useEffect(() => {
    if (isError) toast.error(ts.messages.loadFailed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per failed load; ts.messages.loadFailed shouldn't re-toast on locale change.
  }, [isError]);

  const handleProfileChange = (field: string, value: string) => {
    setProfileData(prev => ({
      ...prev,
      [field]: value,
    }));
    if (field === 'timezone') setTimezonePicked(true);
  };

  const handleProfileSave = async () => {
    if (hasProfileErrors(validateProfile(profileData))) return;
    try {
      await updateProfile.mutateAsync({
        name: profileData.name.trim(),
        nickname: profileData.nickname,
        phone: normalizePhone(profileData.phone),
        jobTitle: profileData.jobTitle,
        bio: profileData.bio,
        // The Timezone picker enables Save, so it has to be sent — omitting it
        // silently discarded the edit while still toasting success.
        timezone: profileData.timezone,
      });
      toast.success(ts.messages.updateSuccess);
      setLoadedProfile(profileData);
      setTimezonePrefilled(false);
      setTimezonePicked(false);
    } catch (error) {
      console.error('Error saving profile:', error);
      toast.error(ts.messages.updateFailed);
    }
  };

  const handleAvatarUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    try {
      // The API takes the image as a base64 data URL.
      const imageUrl = await uploadAvatar.mutateAsync({
        file: await readAsDataUrl(file),
        fileName: file.name,
        contentType: file.type,
      });
      if (imageUrl) {
        setProfileData(prev => ({ ...prev, avatar: imageUrl }));
        toast.success(ts.messages.avatarSuccess);
      } else {
        toast.error(ts.messages.avatarFailed);
      }
    } catch (error) {
      console.error('Error uploading avatar:', error);
      toast.error(ts.messages.avatarFailed);
    } finally {
      input.value = '';
    }
  };

  if (isPending) {
    return <SettingsProfileSkeleton />;
  }

  return (
    <div className="space-y-12">
      <ProfileSection
        profileData={{ ...profileData, avatar: avatar ?? profileData.avatar }}
        profileChanged={profileChanged}
        loading={saving}
        profileSaving={updateProfile.isPending}
        showJobTitle={!isPersonal}
        fileInputRef={fileInputRef}
        onProfileChange={handleProfileChange}
        onProfileSave={handleProfileSave}
        onProfileCancel={() => {
          setProfileData(loadedProfile);
          setTimezonePicked(false);
        }}
        onAvatarUpload={handleAvatarUpload}
      />
      {!isPersonal && (
        <>
          <hr className="border-border" />
          <WorkingHoursCard />
        </>
      )}
    </div>
  );
}

function WorkingHoursCard() {
  const t = useTranslations();
  const { can } = usePermissions();
  const canEditSelf = can('working-hours:edit-self') || can('team:update');

  const { data: workingHours, isLoading } = useWorkingHours();
  const updateMutation = useUpdateWorkingHours();

  const [hours, setHours] = React.useState<WorkingHours>(DEFAULT_HOURS);
  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // The change that still waits for its save.
  const unsavedRef = React.useRef<WorkingHours | null>(null);

  React.useEffect(() => {
    if (workingHours) setHours(workingHours);
  }, [workingHours]);

  const save = async () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const next = unsavedRef.current;
    if (!next) return;
    unsavedRef.current = null;
    try {
      await updateMutation.mutateAsync(next);
    } catch {
      toast.error(t('sweep.settings.workingHours.updateFailed'));
    }
  };
  const saveRef = React.useRef(save);
  React.useEffect(() => {
    saveRef.current = save;
  });

  // Leaving within the half second sends the change instead of dropping it.
  React.useEffect(() => () => void saveRef.current(), []);

  const handleChange = (next: WorkingHours) => {
    setHours(next);
    unsavedRef.current = next;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void saveRef.current(), 500);
  };

  return (
    <Card className="border-0 shadow-none bg-transparent py-0 gap-0">
      <CardHeader className="px-0">
        <CardTitle>{t('sweep.settings.workingHours.title')}</CardTitle>
        <CardDescription>
          {t('sweep.settings.workingHours.description')}
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {isLoading ? (
          <PageLoader fullScreen={false} />
        ) : (
          <>
            {!canEditSelf && (
              <p className="text-sm text-muted-foreground mb-4">
                {t('sweep.settings.workingHours.locked')}
              </p>
            )}
            <WorkingHoursEditor
              value={hours}
              onChange={handleChange}
              disabled={!canEditSelf}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
