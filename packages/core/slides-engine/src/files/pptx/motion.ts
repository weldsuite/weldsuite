/**
 * Transitions and animations in PresentationML: `<p:transition>` and the
 * `<p:timing>` tree, both ways.
 *
 * PowerPoint stores an animation as a preset id plus the behaviours that play
 * it. The writer writes both, so PowerPoint plays the effect and shows its
 * name; presets PowerPoint draws in ways WeldSlides does not (bounce,
 * swivel) are written with a fade's behaviours under their own id. The
 * reader goes by the preset id and keeps what it does not know as a fade.
 */

import { attrs, esc, localName, type XmlElement } from '@weldsuite/zip-xml';
import type { Presentation } from '../../model/presentation';
import type { EffectClass, EffectNode, EffectTrigger, SlideNode, Transition } from '../../model/types';
import { ANIMATIONS, animationPreset, presetPath, transitionPreset } from '../../motion/catalog';
import { attr, kid, kids, num } from './xml';

const NS_P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
const NS_P159 = 'http://schemas.microsoft.com/office/powerpoint/2015/09/main';
const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

const DIR_CODE: Record<string, string> = { left: 'l', right: 'r', up: 'u', down: 'd', leftUp: 'lu', rightUp: 'ru', leftDown: 'ld', rightDown: 'rd' };
const CODE_DIR = Object.fromEntries(Object.entries(DIR_CODE).map(([k, v]) => [v, k]));

/** The transition element itself (`<p:fade/>`), without the wrapper. */
function transitionBody(t: Transition): string | null {
  const o = t.option ?? transitionPreset(t.type)?.options?.[0];
  switch (t.type) {
    case 'cut':
      return o === 'black' ? '<p:cut thruBlk="1"/>' : '<p:cut/>';
    case 'fade':
      return o === 'black' ? '<p:fade thruBlk="1"/>' : '<p:fade/>';
    case 'push':
      return `<p:push dir="${DIR_CODE[o ?? 'up'] ?? 'u'}"/>`;
    case 'wipe':
      return `<p:wipe dir="${DIR_CODE[o ?? 'left'] ?? 'l'}"/>`;
    case 'split': {
      const orient = o?.startsWith('horz') ? 'horz' : 'vert';
      return `<p:split orient="${orient}" dir="${o?.endsWith('In') ? 'in' : 'out'}"/>`;
    }
    case 'randomBars':
      return `<p:randomBar dir="${o === 'horz' ? 'horz' : 'vert'}"/>`;
    case 'shape':
      return o === 'diamond' ? '<p:diamond/>' : o === 'plus' ? '<p:plus/>' : '<p:circle/>';
    case 'uncover':
      return `<p:pull dir="${DIR_CODE[o ?? 'left'] ?? 'l'}"/>`;
    case 'cover':
      return `<p:cover dir="${DIR_CODE[o ?? 'left'] ?? 'l'}"/>`;
    case 'zoom':
      return `<p:zoom dir="${o === 'out' ? 'out' : 'in'}"/>`;
    case 'dissolve':
      return '<p:dissolve/>';
    case 'checker':
      return `<p:checker dir="${o === 'vert' ? 'vert' : 'horz'}"/>`;
    case 'blinds':
      return `<p:blinds dir="${o === 'vert' ? 'vert' : 'horz'}"/>`;
    case 'clock':
      return `<p:wheel spokes="${Number(o) || 1}"/>`;
    default:
      return null;
  }
}

/** A slide's `<p:transition>`: the effect, its duration and how the slide advances. */
export function transitionXml(slide: SlideNode): string {
  const t = slide.transition;
  const advance = attrs({
    advClick: slide.advanceOnClick === false ? '0' : undefined,
    advTm: slide.advanceAfter !== undefined ? Math.round(slide.advanceAfter) : undefined,
  });
  if (!t) return `<p:transition${advance}/>`;
  const duration = Math.round(t.duration ?? transitionPreset(t.type)?.duration ?? 700);
  const spd = duration < 600 ? 'fast' : duration < 1100 ? 'med' : 'slow';
  if (t.type === 'morph') {
    const option = { words: 'byWord', chars: 'byChar' }[t.option ?? ''] ?? 'byObject';
    return `<mc:AlternateContent xmlns:mc="${NS_MC}"><mc:Choice xmlns:p159="${NS_P159}" xmlns:p14="${NS_P14}" Requires="p159"><p:transition spd="${spd}" p14:dur="${duration}"${advance}><p159:morph option="${option}"/></p:transition></mc:Choice><mc:Fallback><p:transition spd="${spd}"${advance}><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>`;
  }
  if (t.type === 'reveal') {
    const dir = t.option === 'right' ? 'r' : 'l';
    return `<mc:AlternateContent xmlns:mc="${NS_MC}"><mc:Choice xmlns:p14="${NS_P14}" Requires="p14"><p:transition spd="${spd}" p14:dur="${duration}"${advance}><p14:reveal dir="${dir}"/></p:transition></mc:Choice><mc:Fallback><p:transition spd="${spd}"${advance}><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>`;
  }
  const body = transitionBody(t) ?? '<p:fade/>';
  return `<mc:AlternateContent xmlns:mc="${NS_MC}"><mc:Choice xmlns:p14="${NS_P14}" Requires="p14"><p:transition spd="${spd}" p14:dur="${duration}"${advance}>${body}</p:transition></mc:Choice><mc:Fallback><p:transition spd="${spd}"${advance}>${body}</p:transition></mc:Fallback></mc:AlternateContent>`;
}

/** The transition and advance settings of a `<p:transition>` element. */
export function readTransition(el: XmlElement | undefined): Pick<SlideNode, 'transition' | 'advanceOnClick' | 'advanceAfter'> {
  if (!el) return {};
  const out: Pick<SlideNode, 'transition' | 'advanceOnClick' | 'advanceAfter'> = {};
  if (attr(el, 'advClick') === '0' || attr(el, 'advClick') === 'false') out.advanceOnClick = false;
  const advTm = attr(el, 'advTm');
  if (advTm !== undefined && Number.isFinite(Number(advTm))) out.advanceAfter = Math.max(0, Number(advTm));
  const body = el.children[0];
  if (!body) return out;
  const spd = attr(el, 'spd');
  const dur = num(attr(el, 'dur'), spd === 'fast' ? 500 : spd === 'slow' ? 1500 : 750);
  const name = localName(body.name);
  const dir = attr(body, 'dir');
  const make = (type: string, option?: string): Transition => ({ type, ...(option ? { option } : {}), duration: Math.min(dur, 30000) });
  switch (name) {
    case 'cut':
      out.transition = make('cut', attr(body, 'thruBlk') === '1' ? 'black' : undefined);
      break;
    case 'fade':
      out.transition = make('fade', attr(body, 'thruBlk') === '1' ? 'black' : undefined);
      break;
    case 'push':
      out.transition = make('push', CODE_DIR[dir ?? 'u']);
      break;
    case 'wipe':
      out.transition = make('wipe', CODE_DIR[dir ?? 'l']);
      break;
    case 'split':
      out.transition = make('split', `${attr(body, 'orient') === 'horz' ? 'horz' : 'vert'}${dir === 'in' ? 'In' : 'Out'}`);
      break;
    case 'randomBar':
      out.transition = make('randomBars', dir === 'horz' ? 'horz' : 'vert');
      break;
    case 'circle':
    case 'diamond':
    case 'plus':
      out.transition = make('shape', name);
      break;
    case 'pull':
      out.transition = make('uncover', CODE_DIR[dir ?? 'l']);
      break;
    case 'cover':
      out.transition = make('cover', CODE_DIR[dir ?? 'l']);
      break;
    case 'zoom':
      out.transition = make('zoom', dir === 'out' ? 'out' : 'in');
      break;
    case 'dissolve':
      out.transition = make('dissolve');
      break;
    case 'checker':
      out.transition = make('checker', dir === 'vert' ? 'vert' : 'horz');
      break;
    case 'blinds':
      out.transition = make('blinds', dir === 'vert' ? 'vert' : 'horz');
      break;
    case 'wheel':
      out.transition = make('clock', String(num(attr(body, 'spokes'), 1)));
      break;
    case 'morph':
      out.transition = make('morph', { byWord: 'words', byChar: 'chars' }[attr(body, 'option') ?? ''] ?? 'objects');
      break;
    case 'reveal':
      out.transition = make('reveal', dir === 'r' ? 'right' : 'left');
      break;
    default:
      // PowerPoint's 3D and newer transitions: the nearest WeldSlides has.
      out.transition = make('fade');
  }
  return out;
}

/** Picks the `<p:transition>` out of a slide, through `mc:AlternateContent` when PowerPoint wrapped it. */
export function findTransition(sld: XmlElement): XmlElement | undefined {
  for (const c of sld.children) {
    const name = localName(c.name);
    if (name === 'transition') return c;
    if (name === 'AlternateContent') {
      const choice = kid(c, 'Choice');
      const t = kid(choice, 'transition') ?? kid(kid(c, 'Fallback'), 'transition');
      if (t) return t;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- timing

const CLASS_CODE: Record<EffectClass, string> = { entrance: 'entr', exit: 'exit', emphasis: 'emph', path: 'path', media: 'mediacall' };
const CODE_CLASS: Record<string, EffectClass> = { entr: 'entrance', exit: 'exit', emph: 'emphasis', path: 'path', mediacall: 'media' };
const SUBTYPE: Record<string, number> = { top: 1, right: 2, bottom: 4, left: 8, up: 4, down: 1 };
const SUBTYPE_DIR: Record<number, string> = { 1: 'top', 2: 'right', 4: 'bottom', 8: 'left' };
const NODE_TYPE: Record<EffectTrigger, string> = { click: 'clickEffect', withPrevious: 'withEffect', afterPrevious: 'afterEffect', shape: 'clickEffect' };

class Ids {
  n = 1;
  next(): number {
    return ++this.n;
  }
}

function tgt(spid: number): string {
  return `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`;
}

function setVisibility(ids: Ids, spid: number, value: 'visible' | 'hidden', delay = 0): string {
  return `<p:set><p:cBhvr><p:cTn id="${ids.next()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="${delay}"/></p:stCondLst></p:cTn>${tgt(spid)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="${value}"/></p:to></p:set>`;
}

function animProp(ids: Ids, spid: number, dur: number, prop: string, from: string, to: string): string {
  return `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="${ids.next()}" dur="${dur}" fill="hold"/>${tgt(spid)}<p:attrNameLst><p:attrName>${prop}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="${from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="${to}"/></p:val></p:tav></p:tavLst></p:anim>`;
}

function animFilter(ids: Ids, spid: number, dur: number, filter: string, dir: 'in' | 'out'): string {
  return `<p:animEffect transition="${dir}" filter="${filter}"><p:cBhvr><p:cTn id="${ids.next()}" dur="${dur}"/>${tgt(spid)}</p:cBhvr></p:animEffect>`;
}

const WIPE_FILTER: Record<string, string> = { bottom: 'wipe(up)', top: 'wipe(down)', left: 'wipe(right)', right: 'wipe(left)' };
const SPLIT_FILTER: Record<string, string> = { vertOut: 'barn(outVertical)', vertIn: 'barn(inVertical)', horzOut: 'barn(outHorizontal)', horzIn: 'barn(inHorizontal)' };

function behaviours(e: EffectNode, spid: number, dur: number, ids: Ids): string {
  const option = e.option ?? animationPreset(e.class, e.preset)?.options?.[0];
  if (e.class === 'entrance' || e.class === 'exit') {
    const entering = e.class === 'entrance';
    const dir = entering ? 'in' : 'out';
    const show = entering ? setVisibility(ids, spid, 'visible') : '';
    const hide = entering ? '' : setVisibility(ids, spid, 'hidden', Math.max(dur - 1, 0));
    let body: string;
    switch (e.preset) {
      case 'appear':
      case 'disappear':
        return entering ? show : setVisibility(ids, spid, 'hidden');
      case 'flyIn':
      case 'flyOut': {
        const axis = option === 'left' || option === 'right' ? 'ppt_x' : 'ppt_y';
        const off = { bottom: '1+#ppt_h/2', top: '0-#ppt_h/2', left: '0-#ppt_w/2', right: '1+#ppt_w/2' }[option ?? 'bottom'] ?? '1+#ppt_h/2';
        const home = `#${axis}`;
        body = entering ? animProp(ids, spid, dur, axis, off, home) : animProp(ids, spid, dur, axis, home, off);
        break;
      }
      case 'floatIn':
      case 'floatOut': {
        const delta = option === 'down' ? '-0.1' : '+0.1';
        body = animFilter(ids, spid, dur, 'fade', dir) + (entering ? animProp(ids, spid, dur, 'ppt_y', `#ppt_y${delta}`, '#ppt_y') : animProp(ids, spid, dur, 'ppt_y', '#ppt_y', `#ppt_y${delta === '+0.1' ? '-0.1' : '+0.1'}`));
        break;
      }
      case 'wipe':
        body = animFilter(ids, spid, dur, WIPE_FILTER[option ?? 'bottom'] ?? 'wipe(up)', dir);
        break;
      case 'split':
        body = animFilter(ids, spid, dur, SPLIT_FILTER[option ?? 'vertOut'] ?? 'barn(outVertical)', dir);
        break;
      case 'zoom':
        body = entering
          ? animProp(ids, spid, dur, 'ppt_w', '0', '#ppt_w') + animProp(ids, spid, dur, 'ppt_h', '0', '#ppt_h') + animFilter(ids, spid, dur, 'fade', 'in')
          : animProp(ids, spid, dur, 'ppt_w', '#ppt_w', '0') + animProp(ids, spid, dur, 'ppt_h', '#ppt_h', '0') + animFilter(ids, spid, dur, 'fade', 'out');
        break;
      default:
        body = animFilter(ids, spid, dur, 'fade', dir);
    }
    return show + body + hide;
  }
  if (e.class === 'emphasis') {
    const cTn = (extra = '') => `<p:cTn id="${ids.next()}" dur="${dur}"${extra} fill="hold"/>`;
    switch (e.preset) {
      case 'spin': {
        const by = Math.round((e.amount ?? 360) * 60000) * (option === 'counter' ? -1 : 1);
        return `<p:animRot by="${by}"><p:cBhvr>${cTn()}${tgt(spid)}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>`;
      }
      case 'teeter':
        return `<p:animRot by="${Math.round((e.amount ?? 4) * 60000)}"><p:cBhvr>${cTn(' autoRev="1" repeatCount="2000"')}${tgt(spid)}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>`;
      case 'transparency':
        return `<p:animEffect transition="out" filter="image" prLst="opacity: ${Math.max(0, 1 - (e.amount ?? 0.5))}"><p:cBhvr>${cTn()}${tgt(spid)}</p:cBhvr></p:animEffect>`;
      case 'growShrink': {
        const s = Math.round((e.amount ?? 1.5) * 100000);
        return `<p:animScale><p:cBhvr>${cTn()}${tgt(spid)}</p:cBhvr><p:by x="${s}" y="${s}"/></p:animScale>`;
      }
      default: {
        const s = Math.round((e.amount ?? 1.05) * 100000);
        return `<p:animScale><p:cBhvr>${cTn(' autoRev="1"')}${tgt(spid)}</p:cBhvr><p:by x="${s}" y="${s}"/></p:animScale>`;
      }
    }
  }
  if (e.class === 'path') {
    const path = e.path ?? presetPath(e.preset, option);
    return `<p:animMotion origin="layout" path="${esc(`${path} E`)}" pathEditMode="relative" ptsTypes=""><p:cBhvr><p:cTn id="${ids.next()}" dur="${dur}" fill="hold"/>${tgt(spid)}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>`;
  }
  return '';
}

function effectXml(e: EffectNode, spid: number, ids: Ids, nodeType: string, delay: number): string {
  const preset = animationPreset(e.class, e.preset);
  const dur = Math.max(1, Math.round(e.duration ?? preset?.duration ?? 500));
  const subtype = e.option && SUBTYPE[e.option] ? SUBTYPE[e.option] : 0;
  const id = ids.next();
  const extra = attrs({
    accel: e.accel ? Math.round(e.accel * 100000) : undefined,
    decel: e.decel ? Math.round(e.decel * 100000) : undefined,
    repeatCount: e.repeat !== undefined ? (e.repeat === 0 ? 'indefinite' : Math.round(e.repeat * 1000)) : undefined,
    autoRev: e.autoReverse,
  });
  return `<p:par><p:cTn id="${id}" presetID="${preset?.pptxId ?? 10}" presetClass="${CLASS_CODE[e.class]}" presetSubtype="${subtype}"${extra} fill="hold" grpId="0" nodeType="${nodeType}"><p:stCondLst><p:cond delay="${Math.round(delay)}"/></p:stCondLst><p:childTnLst>${behaviours(e, spid, dur, ids)}</p:childTnLst></p:cTn></p:par>`;
}

/** Click groups: each starts on a click and holds runs of effects that start together. */
function groups(effects: EffectNode[]): EffectNode[][][] {
  const clicks: EffectNode[][][] = [];
  for (const e of effects) {
    if (e.trigger === 'click' || !clicks.length) clicks.push([[e]]);
    else if (e.trigger === 'afterPrevious') clicks[clicks.length - 1]!.push([e]);
    else {
      const click = clicks[clicks.length - 1]!;
      click[click.length - 1]!.push(e);
    }
  }
  return clicks;
}

/** A slide's `<p:timing>`, or nothing when it has no animations. */
export function timingXml(p: Presentation, slide: SlideNode, shapeIds: Map<string, number>): string {
  const all = p.effects(slide.id).filter((e) => shapeIds.has(e.target) && e.class !== 'media');
  if (!all.length) return '';
  const ids = new Ids();
  const main = all.filter((e) => e.trigger !== 'shape');
  const interactive = new Map<string, EffectNode[]>();
  for (const e of all) {
    if (e.trigger !== 'shape' || !e.triggerShape || !shapeIds.has(e.triggerShape)) continue;
    interactive.set(e.triggerShape, [...(interactive.get(e.triggerShape) ?? []), e]);
  }

  const sequence = (effects: EffectNode[], firstDelay: string) =>
    groups(effects)
      .map((click, ci) => {
        let offset = 0;
        const subs = click
          .map((run) => {
            const start = offset;
            let longest = 0;
            const inner = run
              .map((e, ri) => {
                const dur = e.duration ?? animationPreset(e.class, e.preset)?.duration ?? 500;
                longest = Math.max(longest, (e.delay ?? 0) + dur);
                const nodeType = ri === 0 ? NODE_TYPE[e.trigger === 'shape' && ri === 0 ? 'click' : e.trigger] : 'withEffect';
                return effectXml(e, shapeIds.get(e.target)!, ids, nodeType, e.delay ?? 0);
              })
              .join('');
            offset += longest;
            return `<p:par><p:cTn id="${ids.next()}" fill="hold"><p:stCondLst><p:cond delay="${Math.round(start)}"/></p:stCondLst><p:childTnLst>${inner}</p:childTnLst></p:cTn></p:par>`;
          })
          .join('');
        const delay = ci === 0 ? firstDelay : 'indefinite';
        return `<p:par><p:cTn id="${ids.next()}" fill="hold"><p:stCondLst><p:cond delay="${delay}"/></p:stCondLst><p:childTnLst>${subs}</p:childTnLst></p:cTn></p:par>`;
      })
      .join('');

  // The first click group starts by itself when its first effect isn't on click.
  const mainXml = main.length
    ? `<p:seq concurrent="1" nextAc="seek"><p:cTn id="${ids.next()}" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${sequence(main, main[0]!.trigger === 'click' ? 'indefinite' : '0')}</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>`
    : '';
  const interactiveXml = [...interactive]
    .map(([shape, effects]) => {
      const spid = shapeIds.get(shape)!;
      return `<p:seq concurrent="1" nextAc="seek"><p:cTn id="${ids.next()}" restart="whenNotActive" fill="hold" evtFilter="cancelBubble" nodeType="interactiveSeq"><p:stCondLst><p:cond evt="onClick" delay="0">${tgt(spid)}</p:cond></p:stCondLst><p:endSync evt="end" delay="0"><p:rtn val="all"/></p:endSync><p:childTnLst>${sequence(effects, '0')}</p:childTnLst></p:cTn><p:nextCondLst><p:cond evt="onClick" delay="0">${tgt(spid)}</p:cond></p:nextCondLst></p:seq>`;
    })
    .join('');
  const targets = [...new Set(all.map((e) => shapeIds.get(e.target)!))];
  const bld = targets.map((spid) => `<p:bldP spid="${spid}" grpId="0"/>`).join('');
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>${mainXml}${interactiveXml}</p:childTnLst></p:cTn></p:par></p:tnLst>${bld ? `<p:bldLst>${bld}</p:bldLst>` : ''}</p:timing>`;
}

// ---------------------------------------------------------------- reading

/** An effect as read, before it gets an id, a slide and an order. */
export type ReadEffect = Omit<EffectNode, 'id' | 'kind' | 'slide' | 'order' | 'target'> & { spid: string; triggerSpid?: string };

function firstSpid(el: XmlElement): string | undefined {
  const stack = [el];
  while (stack.length) {
    const cur = stack.pop()!;
    if (localName(cur.name) === 'spTgt') return attr(cur, 'spid');
    stack.push(...cur.children);
  }
  return undefined;
}

function find(el: XmlElement, name: string): XmlElement | undefined {
  const stack = [el];
  while (stack.length) {
    const cur = stack.pop()!;
    if (localName(cur.name) === name) return cur;
    for (let i = cur.children.length - 1; i >= 0; i--) stack.push(cur.children[i]!);
  }
  return undefined;
}

function behaviourDuration(cTn: XmlElement): number | undefined {
  let best: number | undefined;
  const walk = (el: XmlElement, depth: number) => {
    for (const c of el.children) {
      if (localName(c.name) === 'cTn' && depth > 0) {
        const d = Number(attr(c, 'dur'));
        if (Number.isFinite(d) && d > 1) best = Math.max(best ?? 0, d);
      }
      walk(c, depth + 1);
    }
  };
  walk(cTn, 0);
  return best;
}

function readEffect(cTn: XmlElement, trigger: EffectTrigger, triggerSpid?: string): ReadEffect | null {
  const cls = CODE_CLASS[attr(cTn, 'presetClass') ?? ''];
  const spid = firstSpid(cTn);
  if (!cls || !spid) return null;
  const pptxId = num(attr(cTn, 'presetID'), 10);
  const known = ANIMATIONS.find((a) => a.class === cls && a.pptxId === pptxId);
  const preset = known?.preset ?? (cls === 'entrance' || cls === 'exit' ? 'fade' : cls === 'emphasis' ? 'pulse' : cls === 'path' ? 'custom' : 'play');
  const out: ReadEffect = { class: cls, preset, trigger, spid };
  if (triggerSpid) out.triggerSpid = triggerSpid;
  const subtype = num(attr(cTn, 'presetSubtype'), 0);
  const dir = SUBTYPE_DIR[subtype];
  const option = known?.options && dir ? (known.options.includes(dir) ? dir : undefined) : undefined;
  if (option) out.option = option;
  const delay = num(attr(kid(kid(cTn, 'stCondLst'), 'cond'), 'delay'), 0);
  if (delay > 0) out.delay = Math.min(delay, 60000);
  const dur = behaviourDuration(cTn);
  if (dur !== undefined) out.duration = Math.min(dur, 60000);
  const accel = num(attr(cTn, 'accel'), 0);
  const decel = num(attr(cTn, 'decel'), 0);
  if (accel) out.accel = Math.min(1, accel / 100000);
  if (decel) out.decel = Math.min(1, decel / 100000);
  const repeat = attr(cTn, 'repeatCount');
  if (repeat === 'indefinite') out.repeat = 0;
  else if (repeat) out.repeat = Math.min(100, Math.max(1, Number(repeat) / 1000));
  if (cls === 'path') {
    const motion = find(cTn, 'animMotion');
    let path = attr(motion, 'path')?.trim();
    // PowerPoint ends a motion path with `E`.
    if (path && /e$/i.test(path)) path = path.slice(0, -1).trimEnd();
    if (path && path.length <= 4000 && /^[MLCZmlcz0-9.,\s+\-eE]+$/.test(path)) out.path = path;
    out.preset = 'custom';
  }
  return out;
}

/** Effects of the click groups of a sequence, in play order. */
function readSequence(seqCTn: XmlElement, out: ReadEffect[], triggerSpid?: string): void {
  for (const click of kids(kid(seqCTn, 'childTnLst'), 'par')) {
    const clickCTn = kid(click, 'cTn');
    for (const sub of kids(kid(clickCTn, 'childTnLst'), 'par')) {
      const subCTn = kid(sub, 'cTn');
      for (const fx of kids(kid(subCTn, 'childTnLst'), 'par')) {
        const cTn = kid(fx, 'cTn');
        if (!cTn) continue;
        const nodeType = attr(cTn, 'nodeType');
        const trigger: EffectTrigger = triggerSpid
          ? out.length && nodeType !== 'clickEffect'
            ? nodeType === 'afterEffect'
              ? 'afterPrevious'
              : 'withPrevious'
            : 'shape'
          : nodeType === 'withEffect'
            ? 'withPrevious'
            : nodeType === 'afterEffect'
              ? 'afterPrevious'
              : 'click';
        const e = readEffect(cTn, trigger, trigger === 'shape' ? triggerSpid : undefined);
        if (e) out.push(e);
      }
    }
  }
}

/** The effects of a slide's `<p:timing>`. Effects on paragraphs of a shape apply to the shape. */
export function readTiming(timing: XmlElement | undefined): ReadEffect[] {
  if (!timing) return [];
  const root = kid(kid(kid(timing, 'tnLst'), 'par'), 'cTn');
  const out: ReadEffect[] = [];
  for (const seq of kids(kid(root, 'childTnLst'), 'seq')) {
    const cTn = kid(seq, 'cTn');
    if (!cTn) continue;
    const nodeType = attr(cTn, 'nodeType');
    if (nodeType === 'mainSeq') readSequence(cTn, out);
    else if (nodeType === 'interactiveSeq') {
      const trigger = firstSpid(kid(cTn, 'stCondLst') ?? cTn);
      const effects: ReadEffect[] = [];
      readSequence(cTn, effects, trigger);
      out.push(...effects);
    }
  }
  return out.slice(0, 500);
}
