import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

interface ImagePreviewProps {
  src: string;
  alt: string;
  /** 1 fits the image in the window (or shows it at its own size when smaller). */
  zoom: number;
  /** Degrees clockwise, in quarter turns. */
  rotation: number;
  /** Clicking next to the image closes the preview. */
  onClose: () => void;
  /** The browser can't show the image. */
  onError: () => void;
}

/** Room left around an image that fits. */
const PADDING = 32;

/**
 * The size at which a `width` × `height` image fits the window, given the
 * quarter turns it has made: on its side, its width needs the window's height.
 */
export function fitImage(
  image: { width: number; height: number },
  frame: { width: number; height: number },
  rotation: number,
): { width: number; height: number } {
  const sideways = Math.abs(rotation / 90) % 2 === 1;
  const across = sideways ? image.height : image.width;
  const down = sideways ? image.width : image.height;
  const scale = Math.min(1, frame.width / across, frame.height / down);
  return { width: image.width * scale, height: image.height * scale };
}

/**
 * An image that zooms by growing in the page rather than by a transform, so
 * the window scrolls to every corner of it. (A transform grows an element
 * around its middle, and what then sticks out at the top and left can't be
 * scrolled to.)
 */
export function ImagePreview({ src, alt, zoom, rotation, onClose, onError }: Readonly<ImagePreviewProps>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const measure = () =>
      setFrame({
        width: Math.max(1, node.offsetWidth - PADDING * 2),
        height: Math.max(1, node.offsetHeight - PADDING * 2),
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const fitted = frame && natural ? fitImage(natural, frame, rotation) : null;
  const width = fitted ? fitted.width * zoom : 0;
  const height = fitted ? fitted.height * zoom : 0;
  const sideways = Math.abs(rotation / 90) % 2 === 1;

  // Zoom around what is in the middle of the window, not around the corner.
  const shownZoom = useRef(zoom);
  useLayoutEffect(() => {
    const node = scrollRef.current;
    const ratio = zoom / shownZoom.current;
    shownZoom.current = zoom;
    if (!node || ratio === 1) return;
    node.scrollLeft = (node.scrollLeft + node.clientWidth / 2) * ratio - node.clientWidth / 2;
    node.scrollTop = (node.scrollTop + node.clientHeight / 2) * ratio - node.clientHeight / 2;
  }, [zoom]);

  return (
    <div
      ref={scrollRef}
      role="presentation"
      className="flex min-w-0 flex-1 overflow-auto"
      onClick={(e) => {
        if (!(e.target instanceof HTMLImageElement)) onClose();
      }}
    >
      {/* `m-auto` centres the image while it fits; unlike centring the flex line, it never pushes a bigger one past the top left. */}
      <div
        className="relative m-auto shrink-0"
        style={{ width: sideways ? height : width, height: sideways ? width : height }}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          onError={onError}
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            // An SVG without a size of its own reports none: give it the window's.
            const own = naturalWidth > 0 && naturalHeight > 0;
            setNatural(own ? { width: naturalWidth, height: naturalHeight } : { width: 1600, height: 1200 });
          }}
          className={cn(
            'absolute left-1/2 top-1/2 max-w-none select-none shadow-[0_8px_36px_rgba(0,0,0,0.14)] transition-[rotate] duration-200',
            !fitted && 'invisible',
          )}
          style={{ width, height, translate: '-50% -50%', rotate: `${rotation}deg` }}
        />
      </div>
    </div>
  );
}
