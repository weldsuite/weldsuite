/**
 * A presentation: its nodes by id and the text model holding every story.
 * Changed only through ops (ops/apply.ts), so every replica that runs the
 * same ops in the same order holds the same presentation.
 *
 * Nodes are replaced, never mutated: an op that changes a node puts a new
 * object in the map, so renderers can cache per node by object identity.
 *
 * References between nodes (a slide's layout, an element's owner and group)
 * can dangle after concurrent edits: someone deleted the layout while
 * someone else made a slide on it. Readers use the `effective…` methods,
 * which fall back the way PowerPoint would, so a dangling reference never
 * breaks a replica.
 */

import { compareOrder } from '@weldsuite/board-engine';
import { DocModel, type DocSnapshot } from '@weldsuite/docs-engine';
import { compareCodeUnits } from './compare';
import {
  NOTES_STORY_PREFIX,
  SNAPSHOT_VERSION,
  TEXT_STORY_PREFIX,
  type EffectNode,
  type ElementNode,
  type ElementType,
  type LayoutNode,
  type MasterNode,
  type NodeKind,
  type NodeOf,
  type PresentationProps,
  type SlideNode,
  type SlidesNode,
  type ThemeNode,
  type CommentNode,
} from './types';

/** A whole presentation as JSON, deterministic: equal presentations give equal snapshots. */
export interface PresentationSnapshot {
  version: number;
  props: PresentationProps;
  /** Sorted by id. */
  nodes: SlidesNode[];
  /** The text model: element text and speaker notes. */
  text: DocSnapshot;
}

/** Element types whose text lives in a story `t:<id>`. */
export const TEXT_TYPES: readonly ElementType[] = ['shape', 'table'];

export function textStoryId(elementId: string): string {
  return TEXT_STORY_PREFIX + elementId;
}

export function notesStoryId(slideId: string): string {
  return NOTES_STORY_PREFIX + slideId;
}

/**
 * The node a story belongs to: `t:<element>`, `n:<slide>`, and the cells of a
 * table whose id is its element's (`cell:<element>:<row>:<col>`). Null for
 * any other story (nested tables in cells, the text model's own body).
 */
export function storyOwner(storyId: string): string | null {
  if (storyId.startsWith(TEXT_STORY_PREFIX)) return storyId.slice(TEXT_STORY_PREFIX.length);
  if (storyId.startsWith(NOTES_STORY_PREFIX)) return storyId.slice(NOTES_STORY_PREFIX.length);
  if (storyId.startsWith('cell:')) return storyId.split(':')[1] ?? null;
  return null;
}

/** Story ids a node owns (whether or not they exist yet). */
export function ownedStoryIds(node: SlidesNode): string[] {
  if (node.kind === 'element' && TEXT_TYPES.includes(node.type)) return [textStoryId(node.id)];
  if (node.kind === 'slide') return [notesStoryId(node.id)];
  return [];
}

export const DEFAULT_PROPS: PresentationProps = { width: 960, height: 540 };

export class Presentation {
  props: PresentationProps = { ...DEFAULT_PROPS };
  readonly nodes = new Map<string, SlidesNode>();
  text: DocModel = DocModel.create();
  /** Bumped by every applied op. */
  version = 0;
  /** Bumped when nodes are created or deleted, or their order, owner or parent changes. */
  structureVersion = 0;
  private dirty = new Set<string>();
  private indexCache: { version: number; index: Index } | null = null;

  static create(props: Partial<PresentationProps> = {}): Presentation {
    const p = new Presentation();
    p.props = { ...DEFAULT_PROPS, ...structuredClone(props) };
    return p;
  }

  static fromSnapshot(snapshot: PresentationSnapshot): Presentation {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new Error(`Unsupported presentation snapshot version ${snapshot.version}`);
    const p = new Presentation();
    p.props = structuredClone(snapshot.props);
    for (const node of snapshot.nodes) p.nodes.set(node.id, structuredClone(node));
    p.text = DocModel.fromSnapshot(snapshot.text);
    return p;
  }

  toSnapshot(): PresentationSnapshot {
    const ids = [...this.nodes.keys()].sort(compareCodeUnits);
    return {
      version: SNAPSHOT_VERSION,
      props: canonical(this.props),
      nodes: ids.map((id) => canonical(this.nodes.get(id)!)),
      text: this.text.toSnapshot(),
    };
  }

  get<K extends NodeKind>(id: string, kind: K): NodeOf<K> | undefined {
    const node = this.nodes.get(id);
    return node?.kind === kind ? (node as NodeOf<K>) : undefined;
  }

  node(id: string): SlidesNode | undefined {
    return this.nodes.get(id);
  }

  /** Records a change to `id` (ops call this). */
  touch(id: string, structural: boolean): void {
    this.dirty.add(id);
    if (structural) this.structureVersion++;
  }

  /** Ids changed since the last call, and forgets them. */
  takeDirty(): Set<string> {
    const out = this.dirty;
    this.dirty = new Set();
    return out;
  }

  private index(): Index {
    if (this.indexCache?.version === this.structureVersion) return this.indexCache.index;
    const index = buildIndex(this.nodes);
    this.indexCache = { version: this.structureVersion, index };
    return index;
  }

  /** Slides in show order. */
  slides(): SlideNode[] {
    return this.index().slides.map((id) => this.nodes.get(id) as SlideNode);
  }

  masters(): MasterNode[] {
    return this.index().masters.map((id) => this.nodes.get(id) as MasterNode);
  }

  themes(): ThemeNode[] {
    return this.index().themes.map((id) => this.nodes.get(id) as ThemeNode);
  }

  /** A master's layouts in order. */
  layouts(masterId: string): LayoutNode[] {
    return (this.index().layouts.get(masterId) ?? []).map((id) => this.nodes.get(id) as LayoutNode);
  }

  allLayouts(): LayoutNode[] {
    return this.masters().flatMap((m) => this.layouts(m.id));
  }

  /** The elements directly on `owner` (not in a group), in stacking order. */
  elements(ownerId: string): ElementNode[] {
    return (this.index().children.get(`${ownerId}/`) ?? []).map((id) => this.nodes.get(id) as ElementNode);
  }

  /** The elements in a group, in stacking order. */
  children(groupId: string): ElementNode[] {
    const group = this.get(groupId, 'element');
    if (!group) return [];
    return (this.index().children.get(`${group.owner}/${groupId}`) ?? []).map((id) => this.nodes.get(id) as ElementNode);
  }

  /** Every element on `owner` in paint order: each group followed by its contents. */
  paintOrder(ownerId: string): ElementNode[] {
    const out: ElementNode[] = [];
    const seen = new Set<string>();
    const visit = (list: ElementNode[]) => {
      for (const el of list) {
        if (seen.has(el.id)) continue;
        seen.add(el.id);
        out.push(el);
        if (el.type === 'group') visit(this.children(el.id));
      }
    };
    visit(this.elements(ownerId));
    return out;
  }

  /** `id` and everything in it, if it is a group; deepest last. */
  descendants(id: string): string[] {
    const out: string[] = [];
    const walk = (groupId: string) => {
      for (const c of this.children(groupId)) {
        if (out.includes(c.id)) continue;
        out.push(c.id);
        if (c.type === 'group') walk(c.id);
      }
    };
    walk(id);
    return out;
  }

  /** A slide's animation effects in order. */
  effects(slideId: string): EffectNode[] {
    return (this.index().effects.get(slideId) ?? []).map((id) => this.nodes.get(id) as EffectNode);
  }

  comments(slideId: string): CommentNode[] {
    return (this.index().comments.get(slideId) ?? []).map((id) => this.nodes.get(id) as CommentNode);
  }

  /** Everything a node takes with it when deleted: a slide's elements, effects and comments; a layout's elements; a group's contents. */
  dependents(id: string): string[] {
    const node = this.nodes.get(id);
    if (!node) return [];
    switch (node.kind) {
      case 'slide':
        return [
          ...this.paintOrder(id).map((e) => e.id),
          ...this.effects(id).map((e) => e.id),
          ...this.comments(id).map((c) => c.id),
        ];
      case 'layout':
        return this.paintOrder(id).map((e) => e.id);
      case 'master':
        return [
          ...this.paintOrder(id).map((e) => e.id),
          ...this.layouts(id).flatMap((l) => [l.id, ...this.dependents(l.id)]),
        ];
      case 'element': {
        const inside = node.type === 'group' ? this.descendants(id) : [];
        const owner = this.nodes.get(node.owner);
        const effects =
          owner?.kind === 'slide'
            ? this.effects(owner.id)
                .filter((e) => e.target === id || inside.includes(e.target))
                .map((e) => e.id)
            : [];
        return [...inside, ...effects];
      }
      default:
        return [];
    }
  }

  /** The layout a slide uses: its own, or the first layout of the first master when that is gone. */
  effectiveLayout(slide: SlideNode): LayoutNode | undefined {
    return this.get(slide.layout, 'layout') ?? this.allLayouts()[0];
  }

  /** The master a layout belongs to, or the first master. */
  effectiveMaster(layout: LayoutNode | undefined): MasterNode | undefined {
    return (layout && this.get(layout.master, 'master')) ?? this.masters()[0];
  }

  /** The theme a master uses, or the first theme. */
  effectiveTheme(master: MasterNode | undefined): ThemeNode | undefined {
    return (master && this.get(master.theme, 'theme')) ?? this.themes()[0];
  }

  /** Master, layout and theme behind a slide. */
  chain(slide: SlideNode): { layout?: LayoutNode; master?: MasterNode; theme?: ThemeNode } {
    const layout = this.effectiveLayout(slide);
    const master = this.effectiveMaster(layout);
    return { layout, master, theme: this.effectiveTheme(master) };
  }

  /** The group an element is drawn in: its parent if that is still a group on the same owner. */
  effectiveParent(el: ElementNode): string | null {
    const p = el.parent ?? null;
    return p !== null && inValidGroup(el, this.nodes) ? p : null;
  }

  /** 1-based number of a slide in show order (hidden slides count). */
  slideNumber(slideId: string): number {
    return this.index().slides.indexOf(slideId) + (this.props.firstSlideNumber ?? 1);
  }

  /** Every id in use by a node or by the text model, so fresh ids avoid both. */
  hasId(id: string): boolean {
    return this.nodes.has(id) || this.text.hasId(id);
  }

  get size(): number {
    return this.nodes.size;
  }
}

interface Index {
  themes: string[];
  masters: string[];
  slides: string[];
  layouts: Map<string, string[]>;
  /** Elements by `<owner>/<group or empty>`, in stacking order. */
  children: Map<string, string[]>;
  effects: Map<string, string[]>;
  comments: Map<string, string[]>;
}

function buildIndex(nodes: Map<string, SlidesNode>): Index {
  const themes: ThemeNode[] = [];
  const masters: MasterNode[] = [];
  const slides: SlideNode[] = [];
  const layouts = new Map<string, LayoutNode[]>();
  const children = new Map<string, ElementNode[]>();
  const effects = new Map<string, EffectNode[]>();
  const comments = new Map<string, CommentNode[]>();
  const push = <T>(map: Map<string, T[]>, key: string, v: T) => {
    const list = map.get(key);
    if (list) list.push(v);
    else map.set(key, [v]);
  };
  for (const node of nodes.values()) {
    switch (node.kind) {
      case 'theme':
        themes.push(node);
        break;
      case 'master':
        masters.push(node);
        break;
      case 'layout':
        push(layouts, node.master, node);
        break;
      case 'slide':
        slides.push(node);
        break;
      case 'element': {
        const p = node.parent ?? null;
        push(children, `${node.owner}/${p !== null && inValidGroup(node, nodes) ? p : ''}`, node);
        break;
      }
      case 'effect':
        push(effects, node.slide, node);
        break;
      case 'comment':
        push(comments, node.slide, node);
        break;
    }
  }
  const byOrder = (a: { order: string; id: string }, b: { order: string; id: string }) => compareOrder(a, b);
  const ids = <T extends { id: string }>(list: T[]) => list.map((n) => n.id);
  const sortMap = <T extends { order: string; id: string }>(map: Map<string, T[]>) =>
    new Map([...map].map(([k, list]) => [k, ids(list.sort(byOrder))]));
  return {
    themes: ids(themes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))),
    masters: ids(masters.sort(byOrder)),
    slides: ids(slides.sort(byOrder)),
    layouts: sortMap(layouts),
    children: sortMap(children),
    effects: sortMap(effects),
    comments: new Map([...comments].map(([k, list]) => [k, ids(list.sort((a, b) => (a.id < b.id ? -1 : 1)))])),
  };
}

/**
 * Whether an element sits in a real group: its parent is a group on the same
 * owner, and so on up, without a loop. Two people grouping crosswise at once
 * can make a loop; those elements are then drawn at the top level.
 */
function inValidGroup(el: ElementNode, nodes: Map<string, SlidesNode>): boolean {
  const seen = new Set<string>([el.id]);
  let current: ElementNode = el;
  for (;;) {
    const p = current.parent ?? null;
    if (p === null) return true;
    if (seen.has(p)) return false;
    const parent = nodes.get(p);
    if (!parent || parent.kind !== 'element' || parent.type !== 'group' || parent.owner !== el.owner) return current !== el;
    seen.add(p);
    current = parent;
  }
}

/**
 * A deep copy with object keys in sorted order. Replicas reach the same
 * presentation through different paths (a client rebases, the room does
 * not), which can leave keys in a different order; snapshots must not depend
 * on that.
 */
export function canonical<T>(value: T): T {
  if (Array.isArray(value)) return value.map(canonical) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort(compareCodeUnits)) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = canonical(v);
    }
    return out as T;
  }
  return value;
}
