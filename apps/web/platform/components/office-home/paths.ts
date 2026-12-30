import type { OfficeAppKey } from './office-app';

/** The pages an office app has next to its files (`/welddocs/<id>`). */
export const homePath = (app: OfficeAppKey) => `/${app}`;
export const sharedPath = (app: OfficeAppKey) => `/${app}/shared`;
export const templatesPath = (app: OfficeAppKey) => `/${app}/templates`;
export const folderPath = (app: OfficeAppKey, id: string) => `/${app}/folders/${encodeURIComponent(id)}`;
export const filePath = (app: OfficeAppKey, id: string) => `/${app}/${encodeURIComponent(id)}`;

/** The folder a path shows, if it shows one. */
export function folderIdOf(app: OfficeAppKey, pathname: string): string | null {
  const match = new RegExp(`/${app}/folders/([^/]+)/?$`).exec(pathname);
  return match ? decodeURIComponent(match[1]!) : null;
}
