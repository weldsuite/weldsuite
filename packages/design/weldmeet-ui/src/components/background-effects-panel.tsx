import { useEffect, useRef } from 'react';
import { ImagePlus, Ban, Loader2, X, User, VideoOff } from 'lucide-react';
import { cn } from '@weldsuite/ui/lib/utils';
import type { VirtualBackgroundType } from '../hooks/use-virtual-background';
import { useIsMobile } from '../hooks/use-is-mobile';
import type { MeetingPeer } from '../types';
import type { BackgroundGalleryId, BackgroundImageId } from '../labels/meet-labels';
import { useMeetLabels } from '../providers/meet-labels-provider';

/** A stock background; its name is `MeetLabels.effects.images[id]`. */
interface BackgroundImage {
  id: BackgroundImageId;
  url: string;
}

const PROFESSIONAL_BACKGROUNDS: BackgroundImage[] = [
  { id: 'modernOffice', url: 'https://images.unsplash.com/photo-1497366216548-37526070297c?w=1920&q=80' },
  { id: 'bookshelf', url: 'https://images.unsplash.com/photo-1507842217343-583bb7270b66?w=1920&q=80' },
  { id: 'workspace', url: 'https://images.unsplash.com/photo-1524758631624-e2822e304c36?w=1920&q=80' },
  { id: 'minimalist', url: 'https://images.unsplash.com/photo-1618221195710-dd6b41faaea6?w=1920&q=80' },
  { id: 'conference', url: 'https://images.unsplash.com/photo-1497366811353-6870744d04b2?w=1920&q=80' },
  { id: 'library', url: 'https://images.unsplash.com/photo-1521587760476-6c12a4b040da?w=1920&q=80' },
  { id: 'loft', url: 'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?w=1920&q=80' },
  { id: 'meetingRoom', url: 'https://images.unsplash.com/photo-1497215842964-222b430dc094?w=1920&q=80' },
  { id: 'coWorking', url: 'https://images.unsplash.com/photo-1497215728101-856f4ea42174?w=1920&q=80' },
  { id: 'glassOffice', url: 'https://images.unsplash.com/photo-1497366754035-f200968a6e72?w=1920&q=80' },
  { id: 'startup', url: 'https://images.unsplash.com/photo-1497366412874-3415097a27e7?w=1920&q=80' },
  { id: 'cornerOffice', url: 'https://images.unsplash.com/photo-1604328698692-f76ea9498e76?w=1920&q=80' },
  { id: 'whiteboard', url: 'https://images.unsplash.com/photo-1572025442646-866d16c84a54?w=1920&q=80' },
  { id: 'lounge', url: 'https://images.unsplash.com/photo-1540932239986-30128078f3c5?w=1920&q=80' },
  { id: 'brickWall', url: 'https://images.unsplash.com/photo-1464938050520-ef2571e0d6e0?w=1920&q=80' },
  { id: 'penthouse', url: 'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?w=1920&q=80' },
];

const NATURE_BACKGROUNDS: BackgroundImage[] = [
  { id: 'mountains', url: 'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=1920&q=80' },
  { id: 'beach', url: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1920&q=80' },
  { id: 'forest', url: 'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=1920&q=80' },
  { id: 'lake', url: 'https://images.unsplash.com/photo-1439066615861-d1af74d74000?w=1920&q=80' },
  { id: 'sunset', url: 'https://images.unsplash.com/photo-1495616811223-4d98c6e9c869?w=1920&q=80' },
  { id: 'aurora', url: 'https://images.unsplash.com/photo-1483347756197-71ef80e95f73?w=1920&q=80' },
  { id: 'waterfall', url: 'https://images.unsplash.com/photo-1432405972618-c6b0cfba5428?w=1920&q=80' },
  { id: 'desert', url: 'https://images.unsplash.com/photo-1509316975850-ff9c5deb0cd9?w=1920&q=80' },
  { id: 'ocean', url: 'https://images.unsplash.com/photo-1505118380757-91f5f5632de0?w=1920&q=80' },
  { id: 'cherryBlossom', url: 'https://images.unsplash.com/photo-1522383225653-ed111181a951?w=1920&q=80' },
  { id: 'rainforest', url: 'https://images.unsplash.com/photo-1448375240586-882707db888b?w=1920&q=80' },
  { id: 'lavender', url: 'https://images.unsplash.com/photo-1499002238440-d264edd596ec?w=1920&q=80' },
  { id: 'snowyPeaks', url: 'https://images.unsplash.com/photo-1491002052546-bf38f186af56?w=1920&q=80' },
  { id: 'autumn', url: 'https://images.unsplash.com/photo-1508193638397-1c4234db14d8?w=1920&q=80' },
  { id: 'starrySky', url: 'https://images.unsplash.com/photo-1519681393784-d120267933ba?w=1920&q=80' },
  { id: 'tropical', url: 'https://images.unsplash.com/photo-1559128010-7c1ad6e1b6a5?w=1920&q=80' },
];

const COZY_BACKGROUNDS: BackgroundImage[] = [
  { id: 'livingRoom', url: 'https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?w=1920&q=80' },
  { id: 'fireplace', url: 'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?w=1920&q=80' },
  { id: 'coffeeShop', url: 'https://images.unsplash.com/photo-1559305616-3f99cd43e353?w=1920&q=80' },
  { id: 'kitchen', url: 'https://images.unsplash.com/photo-1556909114-f6e7ad7d3136?w=1920&q=80' },
  { id: 'readingNook', url: 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=1920&q=80' },
  { id: 'cabin', url: 'https://images.unsplash.com/photo-1510798831971-661eb04b3739?w=1920&q=80' },
  { id: 'sunroom', url: 'https://images.unsplash.com/photo-1600566753190-17f0baa2a6c3?w=1920&q=80' },
  { id: 'balcony', url: 'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?w=1920&q=80' },
  { id: 'bedroom', url: 'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=1920&q=80' },
  { id: 'bookshelfWall', url: 'https://images.unsplash.com/photo-1526243741027-444d633d7365?w=1920&q=80' },
  { id: 'gardenPatio', url: 'https://images.unsplash.com/photo-1600585154526-990dced4db0d?w=1920&q=80' },
  { id: 'candleRoom', url: 'https://images.unsplash.com/photo-1602028915047-37269d1a73f7?w=1920&q=80' },
  { id: 'diningRoom', url: 'https://images.unsplash.com/photo-1617806118233-18e1de247200?w=1920&q=80' },
  { id: 'plantCorner', url: 'https://images.unsplash.com/photo-1545241047-6083a3684587?w=1920&q=80' },
  { id: 'rustic', url: 'https://images.unsplash.com/photo-1600210492493-0946911123ea?w=1920&q=80' },
  { id: 'windowSeat', url: 'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=1920&q=80' },
];

const CITY_BACKGROUNDS: BackgroundImage[] = [
  { id: 'newYork', url: 'https://images.unsplash.com/photo-1496442226666-8d4d0e62e6e9?w=1920&q=80' },
  { id: 'tokyo', url: 'https://images.unsplash.com/photo-1540959733332-eab4deabeeaf?w=1920&q=80' },
  { id: 'london', url: 'https://images.unsplash.com/photo-1513635269975-59663e0ac1ad?w=1920&q=80' },
  { id: 'paris', url: 'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?w=1920&q=80' },
  { id: 'dubai', url: 'https://images.unsplash.com/photo-1512453979798-5ea266f8880c?w=1920&q=80' },
  { id: 'sanFrancisco', url: 'https://images.unsplash.com/photo-1501594907352-04cda38ebc29?w=1920&q=80' },
  { id: 'singapore', url: 'https://images.unsplash.com/photo-1525625293386-3f8f99389edd?w=1920&q=80' },
  { id: 'amsterdam', url: 'https://images.unsplash.com/photo-1534351590666-13e3e96b5017?w=1920&q=80' },
  { id: 'hongKong', url: 'https://images.unsplash.com/photo-1536599018102-9f803c140fc1?w=1920&q=80' },
  { id: 'sydney', url: 'https://images.unsplash.com/photo-1506973035872-a4ec16b8e8d9?w=1920&q=80' },
  { id: 'barcelona', url: 'https://images.unsplash.com/photo-1583422409516-2895a77efded?w=1920&q=80' },
  { id: 'chicago', url: 'https://images.unsplash.com/photo-1477959858617-67f85cf4f1df?w=1920&q=80' },
];

const ABSTRACT_BACKGROUNDS: BackgroundImage[] = [
  { id: 'gradient', url: 'https://images.unsplash.com/photo-1557683316-973673baf926?w=1920&q=80' },
  { id: 'neon', url: 'https://images.unsplash.com/photo-1550684376-efcbd6e3f031?w=1920&q=80' },
  { id: 'pastel', url: 'https://images.unsplash.com/photo-1579546929518-9e396f3cc809?w=1920&q=80' },
  { id: 'geometric', url: 'https://images.unsplash.com/photo-1558591710-4b4a1ae0f04d?w=1920&q=80' },
  { id: 'marble', url: 'https://images.unsplash.com/photo-1541123603104-512919d6a96c?w=1920&q=80' },
  { id: 'waves', url: 'https://images.unsplash.com/photo-1604076913837-52ab5f7c1ac4?w=1920&q=80' },
  { id: 'bokeh', url: 'https://images.unsplash.com/photo-1517483000871-1dbf64a6e1c6?w=1920&q=80' },
  { id: 'smoke', url: 'https://images.unsplash.com/photo-1504333638930-c8787321eee0?w=1920&q=80' },
  { id: 'watercolor', url: 'https://images.unsplash.com/photo-1553949345-eb786bb3f7ba?w=1920&q=80' },
  { id: 'darkTexture', url: 'https://images.unsplash.com/photo-1557682250-33bd709cbe85?w=1920&q=80' },
  { id: 'holographic', url: 'https://images.unsplash.com/photo-1550684848-fac1c5b4e853?w=1920&q=80' },
  { id: 'minimalLines', url: 'https://images.unsplash.com/photo-1553356084-58ef4a67b2a7?w=1920&q=80' },
];

/** The stock galleries, loaded from images.unsplash.com. Titles are `MeetLabels.effects.galleries[id]`. */
const STOCK_GALLERIES: { id: BackgroundGalleryId; images: BackgroundImage[] }[] = [
  { id: 'professional', images: PROFESSIONAL_BACKGROUNDS },
  { id: 'nature', images: NATURE_BACKGROUNDS },
  { id: 'cozy', images: COZY_BACKGROUNDS },
  { id: 'city', images: CITY_BACKGROUNDS },
  { id: 'abstract', images: ABSTRACT_BACKGROUNDS },
];

export interface BackgroundEffectsPanelProps {
  backgroundType: VirtualBackgroundType;
  backgroundValue: string | null;
  isLoading?: boolean;
  isOpen: boolean;
  /**
   * Offer the stock backgrounds (default true). They load from
   * images.unsplash.com, so a deployment that must not contact third parties
   * (the EU and self-hosted editions) turns them off: blur and an uploaded
   * image stay.
   */
  stockImages?: boolean;
  localParticipant?: MeetingPeer;
  onApplyBlur: (intensity?: number) => void | Promise<void>;
  onApplyImage: (url: string) => void | Promise<void>;
  onRemove: () => void;
  onClose: () => void;
}

function VideoPreview({ participant }: Readonly<{ participant?: MeetingPeer }>) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current && participant?.videoEnabled && participant?.videoTrack) {
      videoRef.current.srcObject = new MediaStream([participant.videoTrack]);
    } else if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, [participant?.videoEnabled, participant?.videoTrack]);

  return (
    <div className="aspect-video bg-black rounded-lg overflow-hidden">
      {participant?.videoEnabled && participant?.videoTrack ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-cover -scale-x-100"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <VideoOff className="h-8 w-8 text-muted-foreground" />
        </div>
      )}
    </div>
  );
}

/** Runs the consumer's (possibly async) image callback, logging a rejection instead of dropping it. */
function applyImage(onApplyImage: (url: string) => void | Promise<void>, url: string): void {
  void Promise.resolve(onApplyImage(url)).catch((err: unknown) => {
    console.warn('[BackgroundEffectsPanel] applying the image background failed:', err);
  });
}

function BackgroundGrid({ images, backgroundType, backgroundValue, isLoading, onApplyImage }: Readonly<{
  images: BackgroundImage[];
  backgroundType: VirtualBackgroundType;
  backgroundValue: string | null;
  isLoading: boolean;
  onApplyImage: (url: string) => void | Promise<void>;
}>) {
  const names = useMeetLabels().effects.images;
  return (
    <div className="grid grid-cols-4 gap-1.5">
      {images.map((bg) => (
        <button
          key={bg.id}
          onClick={() => applyImage(onApplyImage, bg.url)}
          disabled={isLoading}
          className={cn(
            'relative aspect-square rounded-lg overflow-hidden border-2 transition-colors',
            backgroundType === 'image' && backgroundValue === bg.url
              ? 'border-primary ring-1 ring-primary'
              : 'border-transparent hover:border-primary/50',
          )}
        >
          <img
            src={bg.url}
            alt={names[bg.id]}
            className="w-full h-full object-cover"
            loading="lazy"
          />
        </button>
      ))}
    </div>
  );
}

export function BackgroundEffectsPanel({
  backgroundType,
  backgroundValue,
  isLoading = false,
  isOpen,
  stockImages = true,
  localParticipant,
  onApplyBlur,
  onApplyImage,
  onRemove,
  onClose,
}: Readonly<BackgroundEffectsPanelProps>) {
  const l = useMeetLabels().effects;
  const isMobile = useIsMobile();

  // Phone: a sheet over the whole meeting view, like the other meeting panels
  // (a 380px dock is wider than the screen).
  if (isMobile && !isOpen) return null;

  return (
    <div
      className={cn(
        'flex flex-col min-h-0 overflow-hidden',
        isMobile ? 'absolute inset-0 z-40 bg-background' : 'flex-shrink-0 border-l',
      )}
      style={isMobile ? undefined : {
        width: isOpen ? 380 : 0,
        opacity: isOpen ? 1 : 0,
        transition: 'width 300ms cubic-bezier(0.25, 0.1, 0.25, 1), opacity 200ms ease',
        willChange: 'width, opacity',
      }}
    >
      <div className={cn('flex flex-col min-h-0 h-full', isMobile ? 'w-full' : 'w-[380px]')}>
        {/* Header */}
        <div className="px-4 border-b flex-shrink-0 h-[53px] flex items-center justify-between">
          <span className="text-sm font-semibold">{l.title}</span>
          <div className="flex items-center gap-2">
            {isLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
            <button
              onClick={onClose}
              aria-label={l.close}
              className="p-1 max-md:p-2.5 max-md:-mr-1.5 rounded-md hover:bg-muted transition-colors"
            >
              <X className="h-4 w-4 text-muted-foreground" />
            </button>
          </div>
        </div>

        {/* Video preview */}
        {localParticipant && (
          <div className="p-4 border-b flex-shrink-0">
            <VideoPreview participant={localParticipant} />
          </div>
        )}

        {/* Content */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          {/* Blur and personal */}
          <div className="p-4 border-b">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{l.blurAndPersonal}</span>
            <div className="flex gap-2 mt-3">
              <button
                onClick={onRemove}
                className={cn(
                  'flex flex-col items-center justify-center gap-1.5 w-[72px] h-[72px] rounded-xl transition-colors',
                  backgroundType === 'none'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted hover:bg-muted/80 text-muted-foreground',
                )}
              >
                <Ban className="h-5 w-5" />
                <span className="text-[10px] font-medium">{l.none}</span>
              </button>
              <button
                onClick={() => onApplyBlur(8)}
                disabled={isLoading}
                className={cn(
                  'flex flex-col items-center justify-center gap-1.5 w-[72px] h-[72px] rounded-xl transition-colors',
                  backgroundType === 'blur' && backgroundValue === '8'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted hover:bg-muted/80 text-muted-foreground',
                )}
              >
                <User className="h-5 w-5 opacity-60" />
                <span className="text-[10px] font-medium">{l.light}</span>
              </button>
              <button
                onClick={() => onApplyBlur(20)}
                disabled={isLoading}
                className={cn(
                  'flex flex-col items-center justify-center gap-1.5 w-[72px] h-[72px] rounded-xl transition-colors',
                  backgroundType === 'blur' && backgroundValue === '20'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted hover:bg-muted/80 text-muted-foreground',
                )}
              >
                <User className="h-5 w-5 opacity-30" />
                <span className="text-[10px] font-medium">{l.strong}</span>
              </button>
              <label
                className={cn(
                  'flex flex-col items-center justify-center gap-1.5 w-[72px] h-[72px] rounded-xl cursor-pointer transition-colors',
                  'bg-muted hover:bg-muted/80 text-muted-foreground',
                )}
              >
                <ImagePlus className="h-5 w-5" />
                <span className="text-[10px] font-medium">{l.upload}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      const url = URL.createObjectURL(file);
                      applyImage(onApplyImage, url);
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          {/* Stock galleries: Professional, Nature, Cozy home, City, Abstract */}
          {stockImages && STOCK_GALLERIES.map((gallery, index) => (
            <div key={gallery.id} className={cn('p-4', index < STOCK_GALLERIES.length - 1 && 'border-b')}>
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{l.galleries[gallery.id]}</span>
              <div className="mt-3">
                <BackgroundGrid images={gallery.images} backgroundType={backgroundType} backgroundValue={backgroundValue} isLoading={isLoading} onApplyImage={onApplyImage} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
