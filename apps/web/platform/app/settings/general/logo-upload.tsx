import { useRef, useState } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { Button } from '@weldsuite/ui/components/button';
import { Loader2, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { getLogoInitial } from './logo-initial';

/** The workspace's logo, or a private workspace's picture (`label`), with its upload and remove buttons. */
export function LogoUpload({ currentLogoUrl, companyName, label, hint, onLogoUploaded, onLogoRemoved }: Readonly<{
  currentLogoUrl: string | null;
  companyName?: string;
  /** Instead of "Company Logo". */
  label?: string;
  /** Instead of the hint about a logo. */
  hint?: string;
  onLogoUploaded: (url: string) => void;
  onLogoRemoved: () => void;
}>) {
  const t = useTranslations();
  const { getClient } = useAppApiClient();
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const initial = getLogoInitial(companyName);

  const handleFile = async (file: File) => {
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'];
    if (!allowedTypes.includes(file.type)) {
      toast.error(t('sweep.settings.business.logo.invalidFileType'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error(t('sweep.settings.business.logo.fileTooLarge'));
      return;
    }

    setUploading(true);
    try {
      const client = await getClient();

      // Step 1: Generate upload URL. app-api /api/storage/* — api-worker never
      // mounted a /storage router, so this three-step flow 404'd there. Both
      // storage endpoints answer un-enveloped (no `{ data }` wrapper), and the
      // returned uploadUrl is token-authenticated, so step 2 stays a bare fetch.
      const genRes = await client.post<{
        success: boolean;
        uploadUrl?: string;
        uploadToken?: string;
        fileKey?: string;
      }>('/storage/generate-upload-url', {
        fileName: file.name,
        contentType: file.type,
        fileSize: file.size,
        folder: 'branding',
        entityType: 'workspace-logo',
        isPublic: true,
      });

      if (!genRes?.uploadUrl || !genRes?.uploadToken || !genRes?.fileKey) {
        throw new Error(t('sweep.settings.business.logo.failedToGetUploadUrl'));
      }

      // Step 2: Upload to R2
      const uploadRes = await fetch(genRes.uploadUrl, {
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': file.type },
      });
      if (!uploadRes.ok) throw new Error(t('sweep.settings.business.logo.failedToUploadFile'));

      const etag = uploadRes.headers.get('ETag');

      // Step 3: Confirm upload
      const confirmRes = await client.post<{
        success: boolean;
        file?: { url: string };
      }>('/storage/confirm-upload', {
        uploadToken: genRes.uploadToken,
        fileKey: genRes.fileKey,
        etag: etag || undefined,
      });

      const imageUrl = confirmRes?.file?.url;
      if (!imageUrl) throw new Error(t('sweep.settings.business.logo.failedToConfirmUpload'));

      onLogoUploaded(imageUrl);
      toast.success(t('sweep.settings.business.logo.uploadedSuccessfully'));
    } catch (err) {
      console.error('Logo upload error:', err);
      toast.error(err instanceof Error ? err.message : t('sweep.settings.business.logo.failedToUpload'));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="flex items-center gap-4">
      <div className="relative">
        <Avatar className="h-20 w-20">
          {currentLogoUrl && (
            <AvatarImage src={currentLogoUrl} alt={label ?? t('sweep.settings.business.logo.alt')} />
          )}
          <AvatarFallback className="text-2xl">{initial}</AvatarFallback>
        </Avatar>
        {uploading && (
          <div className="absolute inset-0 rounded-[32%] bg-background/60 flex items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
      </div>
      <div className="flex-1">
        <p className="text-sm font-medium">{label ?? t('sweep.settings.business.logo.companyLogo')}</p>
        <p className="text-xs text-muted-foreground mb-2">{hint ?? t('sweep.settings.business.logo.uploadHint')}</p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="shadow-none"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            <Upload className="h-4 w-4 mr-0.5" />
            {t('sweep.settings.business.logo.chooseFile')}
          </Button>
          {currentLogoUrl && (
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={t('sweep.settings.business.logo.removeLogo')}
              className="h-8 w-8 rounded-md text-muted-foreground hover:bg-red-50 hover:text-red-600 hover:border-red-200 dark:hover:bg-red-950/30 dark:hover:text-red-400 dark:hover:border-red-900"
              onClick={onLogoRemoved}
              disabled={uploading}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          accept=".jpg,.jpeg,.png,.gif,.webp,.svg"
          onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
          disabled={uploading}
        />
      </div>
    </div>
  );
}
