import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { getLocale } from '@weldsuite/i18n';
import { useCan } from '@weldsuite/permissions/react';
import { PHOTO_FINGERPRINTS_MAX, type KnownPhoto } from '@weldsuite/app-api-client/schemas/photos';
import { DRIVE_MAX_FILE_BYTES } from '@weldsuite/core-api-client/schemas/storage';
import { Progress } from '@weldsuite/ui/components/progress';
import { DropArea, DropAreaOverlay } from '@weldsuite/ui/components/drop-area';
import { inPortions, photoKeys } from '@/hooks/queries/use-photo-queries';
import { useFileUpload } from '@/hooks/use-file-upload';
import { useAppApi } from '@/lib/api/use-app-api';
import { useAuth } from '@/lib/auth';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { PHOTO_ACCEPT, asPhotoFile, fingerprintOf } from './lib/photo-files';
import { readPhotoMetadata } from './lib/photo-metadata';
import { makePictures } from './lib/photo-pictures';

/** Photos on their way at the same time. */
const AT_ONCE = 3;

interface UploadContextValue {
  canUpload: boolean;
  /** Uploads photos and videos, into an album when given. Goes on when the person opens another page. */
  upload: (files: readonly File[], albumId?: string) => Promise<void>;
  /** Asks for files and uploads them. */
  choose: (albumId?: string) => void;
  /** The album that photos dropped on the page go into. */
  setDropAlbum: (albumId: string | undefined) => void;
}

const UploadContext = createContext<UploadContextValue | null>(null);

export function usePhotoUpload(): UploadContextValue {
  const value = useContext(UploadContext);
  if (!value) throw new Error('usePhotoUpload needs a PhotoUploadProvider');
  return value;
}

/** The browser's own "Leave site?" question, while photos are on their way. */
function askBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault();
}

/** Runs `work` for each item, a few at a time. */
async function eachOf<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values();
  const worker = async () => {
    for (const item of queue) await work(item);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}

interface NewFile {
  file: File;
  fingerprint: string;
}

/** What came of an upload. */
interface Outcome {
  added: string[];
  already: string[];
  failed: number;
  storageFull?: string;
}

/** Sends the files to WeldPhotos. */
function useSendPhotos() {
  const { photos } = useAppApi();
  const { userId, orgId } = useAuth();
  const { uploadFile, forgetUpload } = useFileUpload({ folder: 'photos', resumeScope: `photos/${orgId ?? ''}/${userId ?? ''}` });

  /** Leaves out what is there already; what is in the trash comes out of it. */
  const splitKnown = useCallback(
    async (files: readonly File[]): Promise<{ fresh: NewFile[]; already: string[] }> => {
      const byFingerprint = new Map<string, File>();
      for (const file of files) byFingerprint.set(await fingerprintOf(file), file);
      const fingerprints = [...byFingerprint.keys()];
      const known: KnownPhoto[] = [];
      for (let at = 0; at < fingerprints.length; at += PHOTO_FINGERPRINTS_MAX) {
        known.push(...(await photos.known(fingerprints.slice(at, at + PHOTO_FINGERPRINTS_MAX))).data);
      }
      for (const { fingerprint } of known) byFingerprint.delete(fingerprint);
      const trashed = known.filter((photo) => photo.inTrash).map((photo) => photo.id);
      if (trashed.length > 0) await inPortions(trashed, photos.restore);
      return {
        fresh: Array.from(byFingerprint, ([fingerprint, file]) => ({ file, fingerprint })),
        already: known.map((photo) => photo.id),
      };
    },
    [photos],
  );

  /** One photo: the original, its record, then its small pictures. Its id. */
  const sendOne = useCallback(
    async ({ file, fingerprint }: NewFile, signal: AbortSignal, onStorageFull: (message: string) => void): Promise<string | null> => {
      const metadata = await readPhotoMetadata(file);
      const { thumb, preview, ...size } = await makePictures(file);
      if (signal.aborted) return null;
      const stored = await uploadFile(file, { signal, onStorageFull });
      if (!stored) return null;
      const input = { fileKey: stored.fileKey, name: file.name.slice(0, 255), mimeType: file.type, fingerprint, ...metadata, ...size };
      const { id } = (await photos.create(input)).data;
      forgetUpload(file);
      // The photo is in; without a picture it shows a placeholder.
      try {
        if (thumb) await photos.putPicture(id, 'thumb', thumb);
        if (preview) await photos.putPicture(id, 'preview', preview);
      } catch (error) {
        console.error('[weldphotos] a small picture was not stored', error);
      }
      return id;
    },
    [photos, uploadFile, forgetUpload],
  );

  return useCallback(
    async (files: readonly File[], signal: AbortSignal, onDone: (done: number) => void): Promise<Outcome> => {
      const { fresh, already } = await splitKnown(files);
      const outcome: Outcome = { added: [], already, failed: 0 };
      let done = files.length - fresh.length;
      onDone(done);
      await eachOf(fresh, async (item) => {
        if (signal.aborted || outcome.storageFull) return;
        const id = await sendOne(item, signal, (message) => {
          outcome.storageFull = message;
        }).catch(() => null);
        if (signal.aborted) return;
        if (id) outcome.added.push(id);
        else outcome.failed += 1;
        done += 1;
        onDone(done);
      });
      return outcome;
    },
    [splitKnown, sendOne],
  );
}

function UploadProgress({ done, count, label }: Readonly<{ done: number; count: number; label: string }>) {
  return (
    <div className="mt-1 w-56">
      <Progress value={(done / count) * 100} aria-label={label} className="h-1.5" />
    </div>
  );
}

/** Makes `usePhotoUpload` work below it, and takes photos dropped anywhere on the page. */
export function PhotoUploadProvider({ children }: Readonly<{ children: ReactNode }>) {
  const { t } = useI18n();
  const texts = t.weldphotos.upload;
  const { photos } = useAppApi();
  const queryClient = useQueryClient();
  const canUpload = useCan('photos:create');
  const send = useSendPhotos();
  const inputRef = useRef<HTMLInputElement>(null);
  const chosenAlbum = useRef<string | undefined>(undefined);
  const dropAlbum = useRef<string | undefined>(undefined);

  const upload = useCallback(
    async (chosen: readonly File[], into?: string) => {
      const files = chosen.flatMap((file) => asPhotoFile(file) ?? []).filter((file) => file.size > 0 && file.size <= DRIVE_MAX_FILE_BYTES);
      const count = (n: number, one: string, other: string) => plural(n, { one, other }, getLocale());
      const skipped = chosen.length - files.length;
      if (skipped > 0) toast.error(count(skipped, texts.skippedOne, texts.skippedMany));
      if (files.length === 0) return;

      const cancelling = new AbortController();
      const { signal } = cancelling;
      const toastId = toast.loading(texts.preparing);
      const show = (done: number) => {
        if (signal.aborted) return;
        const label = texts.progress.replace('{done}', String(done)).replace('{count}', String(files.length));
        toast.loading(label, {
          id: toastId,
          description: <UploadProgress done={done} count={files.length} label={label} />,
          cancel: { label: t.common.actions.cancel, onClick: () => cancelling.abort() },
        });
      };

      globalThis.addEventListener('beforeunload', askBeforeLeaving);
      try {
        const { added, already, failed, storageFull } = await send(files, signal, show);
        const ids = [...added, ...already];
        if (into && ids.length > 0) await inPortions(ids, (portion) => photos.addToAlbum(into, portion));
        // A toast that is updated keeps what it isn't told to drop.
        const done = signal.aborted ? undefined : { id: toastId, description: undefined, cancel: undefined };
        if (added.length > 0) toast.success(count(added.length, texts.addedOne, texts.addedMany), done);
        else if (signal.aborted) toast.info(texts.cancelled);
        else if (already.length > 0) toast.info(count(already.length, texts.alreadyOne, texts.alreadyMany), done);
        else toast.dismiss(toastId);
        if (storageFull) toast.error(storageFull, { id: 'storage-full' });
        else if (failed > 0) toast.error(count(failed, texts.failedOne, texts.failedMany));
      } catch (error) {
        console.error('[weldphotos] upload failed', error);
        toast.error(texts.failed, { id: toastId, description: undefined, cancel: undefined });
      } finally {
        globalThis.removeEventListener('beforeunload', askBeforeLeaving);
        void queryClient.invalidateQueries({ queryKey: photoKeys.all });
      }
    },
    [send, photos, queryClient, texts, t],
  );

  const choose = useCallback((into?: string) => {
    chosenAlbum.current = into;
    inputRef.current?.click();
  }, []);

  const setDropAlbum = useCallback((into: string | undefined) => {
    dropAlbum.current = into;
  }, []);

  const value = useMemo(() => ({ canUpload, upload, choose, setDropAlbum }), [canUpload, upload, choose, setDropAlbum]);

  return (
    <UploadContext.Provider value={value}>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={PHOTO_ACCEPT}
        className="hidden"
        aria-label={texts.button}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          void upload(files, chosenAlbum.current);
        }}
      />
      <DropArea
        className="flex min-h-0 flex-1 flex-col"
        options={{ disabled: !canUpload }}
        onDrop={(files) => void upload(files, dropAlbum.current)}
      >
        {children}
        <DropAreaOverlay title={texts.drop} />
      </DropArea>
    </UploadContext.Provider>
  );
}
