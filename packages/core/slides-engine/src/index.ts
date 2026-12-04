/**
 * @weldsuite/slides-engine: WeldSlides' presentation model, ops, operational
 * transform and editing commands. Runs in the browser (the editor) and on
 * Node (the PresentationRoom on collab-rooms); no DOM.
 */

export * from './model/types';
export { PRESET_GEOMETRIES, CONNECTOR_GEOMETRIES, isPresetGeometry } from './model/geometry-names';
export {
  LIMITS,
  PRESENTATION_KEYS,
  isAnyPatch,
  isColor,
  isFill,
  isId,
  isImmutableKey,
  isLine,
  isNode,
  isPatchFor,
  isPresentationPatch,
  isRequiredKey,
  isSrc,
  isValueFor,
  keyAllowed,
} from './model/schema';
export {
  DEFAULT_PROPS,
  Presentation,
  TEXT_TYPES,
  canonical,
  notesStoryId,
  ownedStoryIds,
  storyOwner,
  textStoryId,
} from './model/presentation';
export type { PresentationSnapshot } from './model/presentation';
export {
  BODY_FONT,
  DEFAULT_COLORS,
  DEFAULT_FONTS,
  DEFAULT_TEXT_STYLES,
  FOOTER_PLACEHOLDERS,
  HEADING_FONT,
  STANDARD_LAYOUTS,
  defaultDesign,
  newPresentation,
  slideFromLayout,
} from './model/defaults';

export { applyOp } from './ops/apply';
export { composeSets } from './ops/compose';
export { isWellFormedOp } from './ops/shape';
export { lifelines, transform } from './ops/transform';
export { NOOP, TEXT_OP_TYPES, batch, isNoop, normalize, textOp, touchedIds, unbatch } from './ops/types';
export type { Op, OpOf, OpType, SimpleOp } from './ops/types';
export { validateOp } from './ops/validate';
export { isWellFormedSnapshot } from './serialize/snapshot-shape';

export {
  createSlidesClient,
  createSlidesRoom,
  restoreSlidesRoom,
  slidesAdapter,
} from './collab/adapter';
export type {
  SlidesAdapter,
  SlidesClient,
  SlidesClientMessage,
  SlidesClientOptions,
  SlidesCommittedOp,
  SlidesPeer,
  SlidesPresence,
  SlidesRoomCore,
  SlidesRoomOptions,
  SlidesServerMessage,
} from './collab/adapter';

export {
  addSlide,
  deleteElements,
  deleteSlides,
  duplicateElements,
  duplicateSlides,
  groupElements,
  insertElements,
  moveSlides,
  reorderElements,
  setSlideLayout,
  setStoryText,
  ungroup,
} from './editing/commands';
export type { MakeId, NewElement, StackMove } from './editing/commands';

export { DEFAULT_COLOR_CONTEXT, DEFAULT_COLOR_MAP, contrastRatio, cssColor, luminance, resolveColor, rgba } from './resolve/color';
export type { ColorContext, ColorMap, ResolvedColor } from './resolve/color';
export {
  DEFAULT_INSETS,
  LEVELS,
  colorContext,
  effectiveLook,
  levelNamedStyles,
  levelOfStyle,
  levelStyleId,
  levelStyles,
  ownerChain,
  placeholderChain,
  textFamily,
  themeFont,
} from './resolve/inherit';
export type { EffectiveLook, OwnerChain, TextFamily } from './resolve/inherit';

export { PathBuilder, builtinGuides, customOutline, evalGuides, svgPathData, translatePath } from './geometry/path-builder';
export type { CustomGeometry, CustomPath, CustomPathCmd, OutlinePart } from './geometry/path-builder';
export { connectionSites, hasOutline, presetOutline, textRect } from './geometry/presets';

export { layoutStoryParagraphs, layoutTextBox, positionAt, textArea, textStyleKit } from './layout/text';
export type { PlacedParagraph, TextBoxLayout, TextEnv, TextStyleKit } from './layout/text';

export {
  TEXT_PLACEHOLDERS,
  applyMatrix,
  buildDesignDisplay,
  buildSlideDisplay,
  multiply,
  paintOf,
  paragraphTextItems,
  pollDisplayItems,
  rotateAbout,
  slideBackground,
  strokeOf,
} from './display/display';
export type { DisplayEnv, DisplayItem, Matrix, Paint, PaintStop, ShadowSpec, SlideDisplay, StrokeSpec } from './display/display';
export { displayToSvg, escapeXml, pathData } from './display/svg';
export type { SvgOptions } from './display/svg';

export { ANIMATIONS, TRANSITIONS, animationPreset, presetPath, transitionPreset } from './motion/catalog';
export type { AnimationPreset, TransitionPreset } from './motion/catalog';
export * from './files/pptx';

export { SPEC_LAYOUTS, SPEC_LIMITS, applySpec, bulletContent, parseDeckSpec, presentationFromSpec } from './spec/spec';
export type { DeckSpec, SlideSpec, SpecBullet, SpecLayout } from './spec/spec';
export { audienceSnapshot, deckText, mediaRefs, outline, pollManifest, renderSlideSvg } from './server/audience';
export type { OutlineSlide, PollManifestEntry } from './server/audience';
