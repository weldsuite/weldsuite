import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Aperture, CalendarDays, FileImage, MapPin } from 'lucide-react';
import type { Photo } from '@weldsuite/app-api-client/schemas/photos';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useCan } from '@weldsuite/permissions/react';
import { usePhotoMutations } from '@/hooks/queries/use-photo-queries';
import { formatFileSize } from '@/app/welddrive/components/drive-file-card';
import { useI18n } from '@/lib/i18n/provider';
import { takenLabel } from '../lib/photo-dates';

/** `2026-12-24T20:15`, what a date and time field holds. */
const fieldDate = (iso: string) => iso.slice(0, 16);

const mapLink = (latitude: number, longitude: number) =>
  `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=15/${latitude}/${longitude}`;

/** What a photo says of itself. Its owner writes the description and corrects the date. Give it the photo's id as `key`. */
export function PhotoInfo({ photo }: Readonly<{ photo: Photo }>) {
  const { t } = useI18n();
  const texts = t.weldphotos.info;
  const id = useId();
  const canEdit = useCan('photos:update') && photo.isMine && !photo.deletedAt;
  const { update } = usePhotoMutations();
  const [description, setDescription] = useState(photo.description ?? '');
  const [takenAt, setTakenAt] = useState(fieldDate(photo.takenAt));

  // What is stored, or on its way there, so nothing is sent twice.
  const saved = useRef({ description: photo.description ?? '', takenAt: fieldDate(photo.takenAt) });
  const save = (input: Parameters<typeof update.mutate>[0]['input']) =>
    // Not `mutate`'s own `onError`: that stays silent once the viewer has closed.
    void update.mutateAsync({ id: photo.id, input }).catch(() => toast.error(t.weldphotos.errors.save));

  const saveDescription = () => {
    const next = description.trim();
    if (!canEdit || next === saved.current.description) return;
    saved.current.description = next;
    save({ description: next || null });
  };
  const saveTakenAt = () => {
    if (!canEdit || !takenAt || takenAt === saved.current.takenAt) return;
    saved.current.takenAt = takenAt;
    save({ takenAt: `${takenAt}:00.000Z` });
  };

  // Escape, or going to the next photo, takes the fields away without a blur: what was typed is saved then.
  const saveAll = useRef(() => undefined as void);
  useEffect(() => {
    saveAll.current = () => {
      saveDescription();
      saveTakenAt();
    };
  });
  useEffect(() => () => saveAll.current(), []);

  const facts = [
    photo.width && photo.height ? `${photo.width} × ${photo.height}` : null,
    formatFileSize(photo.fileSize),
  ].filter(Boolean);

  return (
    <div className="space-y-5 p-4 text-sm">
      {canEdit ? (
        <div className="space-y-2">
          <Label htmlFor={`${id}-description`}>{texts.description}</Label>
          <Textarea
            id={`${id}-description`}
            value={description}
            maxLength={5000}
            rows={3}
            placeholder={texts.descriptionPlaceholder}
            onChange={(event) => setDescription(event.target.value)}
            onBlur={saveDescription}
          />
        </div>
      ) : (
        photo.description && <p className="whitespace-pre-wrap">{photo.description}</p>
      )}
      {canEdit ? (
        <div className="space-y-2">
          <Label htmlFor={`${id}-taken`}>{texts.taken}</Label>
          <Input
            id={`${id}-taken`}
            type="datetime-local"
            value={takenAt}
            onChange={(event) => setTakenAt(event.target.value)}
            onBlur={() => {
              if (takenAt) saveTakenAt();
              else setTakenAt(saved.current.takenAt);
            }}
          />
        </div>
      ) : (
        <p className="flex items-center gap-3">
          <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {takenLabel(photo.takenAt)}
        </p>
      )}
      <p className="flex items-start gap-3">
        <FileImage className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0">
          <span className="block [overflow-wrap:anywhere]">{photo.name}</span>
          <span className="text-muted-foreground">{facts.join(' · ')}</span>
        </span>
      </p>
      {photo.camera && (
        <p className="flex items-center gap-3">
          <Aperture className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {photo.camera}
        </p>
      )}
      {photo.latitude !== null && photo.longitude !== null && (
        <p className="flex items-start gap-3">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span>
            <a href={mapLink(photo.latitude, photo.longitude)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
              {texts.showOnMap}
            </a>
            <span className="block text-muted-foreground">{texts.placePrivate}</span>
          </span>
        </p>
      )}
    </div>
  );
}
