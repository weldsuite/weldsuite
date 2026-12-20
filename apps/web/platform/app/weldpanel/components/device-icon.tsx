import { Laptop, Monitor, Smartphone, Tablet, TvMinimal, type LucideIcon } from 'lucide-react';
import type { PanelScreenSize } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { BrandMark, LetterTile, type BrandMarkKey } from './brand-marks';

/**
 * The icon in front of a row of the overview's Devices block: a device for
 * device types and screen sizes, the brand mark of a browser or system (the
 * names the collector writes, `rust/modules/panel/src/collector/user_agent.rs`),
 * a letter tile for a browser without a mark (Samsung Internet, Yandex, UC
 * Browser), and an empty slot for an unknown value. Decorative: the row's
 * label names it.
 */

export type DeviceIconList = 'devices' | 'browsers' | 'operatingSystems' | 'screenSizes';

const DEVICE_TYPES: Readonly<Record<string, LucideIcon>> = { desktop: Monitor, mobile: Smartphone, tablet: Tablet };

const SCREEN_SIZES: Readonly<Partial<Record<PanelScreenSize, LucideIcon>>> = {
  mobile: Smartphone,
  tablet: Tablet,
  laptop: Laptop,
  desktop: Monitor,
  wide: TvMinimal,
};

const BROWSERS: Readonly<Record<string, BrandMarkKey>> = {
  Chrome: 'chrome',
  Safari: 'safari',
  Firefox: 'firefox',
  Edge: 'edge',
  Opera: 'opera',
  Vivaldi: 'vivaldi',
  DuckDuckGo: 'duckduckgo',
  'Internet Explorer': 'internetexplorer',
};

const SYSTEMS: Readonly<Record<string, BrandMarkKey>> = {
  Windows: 'windows',
  'Windows Phone': 'windows',
  macOS: 'apple',
  iOS: 'apple',
  Android: 'android',
  Linux: 'linux',
  ChromeOS: 'chrome',
};

function lookup<T>(table: Readonly<Record<string, T>>, value: string): T | undefined {
  return Object.hasOwn(table, value) ? table[value] : undefined;
}

export function DeviceIcon({ list, value }: Readonly<{ list: DeviceIconList; value: string }>) {
  if (list === 'devices' || list === 'screenSizes') {
    const Icon = lookup<LucideIcon | undefined>(list === 'devices' ? DEVICE_TYPES : SCREEN_SIZES, value);
    return (
      <span className="flex" data-device-icon={Icon ? value : 'none'}>
        {Icon ? <Icon aria-hidden className="size-4 text-muted-foreground" /> : <span aria-hidden className="size-4" />}
      </span>
    );
  }
  const brand = lookup(list === 'browsers' ? BROWSERS : SYSTEMS, value);
  if (brand) {
    return (
      <span className="flex" data-device-icon={brand}>
        <BrandMark brand={brand} />
      </span>
    );
  }
  const letter = /[\p{L}\p{N}]/u.exec(value)?.[0];
  return (
    <span className="flex" data-device-icon={letter ? 'letter' : 'none'}>
      {letter ? <LetterTile letter={letter.toLocaleUpperCase()} /> : <span aria-hidden className="size-4" />}
    </span>
  );
}
