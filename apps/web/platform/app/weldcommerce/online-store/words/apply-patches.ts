/** The RFC 6902 operations the store assistant proposes, applied to a copy of the draft. */
import type { StorePatch } from '@weldsuite/app-api-client/schemas/commerce-assistant';

type Container = Record<string, unknown> | unknown[];

function segmentsOf(path: string): string[] {
  if (!path.startsWith('/')) throw new Error(`Not a path: ${path}`);
  return path
    .slice(1)
    .split('/')
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
}

/** The object or list a path's last part is in. */
function parentOf(document: unknown, path: string): { parent: Container; key: string } {
  const parts = segmentsOf(path);
  const key = parts.pop() as string;
  let node: unknown = document;
  for (const part of parts) {
    node = typeof node === 'object' && node !== null && Object.hasOwn(node, part) ? (node as Record<string, unknown>)[part] : undefined;
  }
  // A patch must never reach a prototype.
  if (typeof node !== 'object' || node === null || key === '__proto__') throw new Error(`Nothing at ${path}`);
  return { parent: node as Container, key };
}

function indexIn(list: unknown[], key: string, forAdd: boolean): number {
  if (forAdd && key === '-') return list.length;
  const index = Number(key);
  if (!Number.isInteger(index) || index < 0 || index > list.length - (forAdd ? 0 : 1)) throw new Error(`No item ${key}`);
  return index;
}

function take(document: unknown, path: string): unknown {
  const { parent, key } = parentOf(document, path);
  if (Array.isArray(parent)) return parent.splice(indexIn(parent, key, false), 1)[0];
  if (!Object.hasOwn(parent, key)) throw new Error(`Nothing at ${path}`);
  const value = parent[key];
  delete parent[key];
  return value;
}

function put(document: unknown, path: string, value: unknown): void {
  const { parent, key } = parentOf(document, path);
  if (Array.isArray(parent)) parent.splice(indexIn(parent, key, true), 0, value);
  else parent[key] = value;
}

/** Throws when a patch does not fit the document; nothing is changed then, as it works on a copy. */
export function applyPatches<T>(document: T, patches: readonly StorePatch[]): T {
  const copy = structuredClone(document);
  for (const patch of patches) {
    if (patch.op === 'add') put(copy, patch.path, structuredClone(patch.value));
    else if (patch.op === 'remove') take(copy, patch.path);
    else if (patch.op === 'move') put(copy, patch.path, take(copy, patch.from ?? ''));
    else {
      take(copy, patch.path);
      put(copy, patch.path, structuredClone(patch.value));
    }
  }
  return copy;
}
