import { cn } from '@/lib/utils';
import { APP_LOGO_IN_COLOUR, type AppLogoIconComponent } from '../lib/app-logo-icon';

interface RecordLogoTileProps {
  /** The logo of the app the record lives in (`RecordChatTypeInfo.icon`). */
  logo: AppLogoIconComponent;
  /** Names the tile for a screen reader (the record's type). Left out, it is decoration. */
  label?: string;
  /** The tile's size; 28px, a list row's avatar, by default. */
  className?: string;
  /** The logo's size; 16px by default. */
  logoClassName?: string;
}

/**
 * A record chat's avatar: a tile the shape of a person's avatar, tinted a
 * light shade of its app's logo, with the logo itself in colour in the centre
 * (WeldSheets' for a spreadsheet). The tint is the same logo, enlarged,
 * blurred and faded, so every app gets its own colour with no colour list to
 * keep.
 */
export function RecordLogoTile({ logo: Logo, label, className, logoClassName }: Readonly<RecordLogoTileProps>) {
  return (
    <span
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={cn(
        'relative flex size-7 flex-shrink-0 items-center justify-center overflow-hidden rounded-[32%] bg-background',
        className,
      )}
    >
      <span aria-hidden className="absolute inset-0 opacity-20 blur-[6px]">
        <Logo className={`size-full scale-[2] ${APP_LOGO_IN_COLOUR}`} />
      </span>
      <Logo className={cn('relative h-4 w-4', APP_LOGO_IN_COLOUR, logoClassName)} />
    </span>
  );
}
