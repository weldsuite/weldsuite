/**
 * The phone route form: what the editor edits and how it becomes the
 * `PUT /api/desk/phone/routes` body. Validation runs the shared Zod schema the
 * server uses (`upsertDeskPhoneRouteSchema`), and server 400 / 404 answers are
 * mapped onto the same field keys. Pure, so it can be tested without rendering.
 *
 * Field keys: `voiceAgentId`, `forwardToE164`, `greeting`, `language`,
 * `departmentId`, `ringSeconds`, `maxWaitSeconds`, `voicemailGreeting`,
 * `menuPrompt`, `menuChoices`, `fallbackDigit` and `choice.<index>.<field>`; for
 * a number on a carrier (recorded audio instead of spoken text): `greetingAudio`,
 * `voicemailAudio` and `menuPromptAudio`, and `action` for a refused action.
 */

import {
  DESK_PHONE_MENU_DIGITS,
  upsertDeskPhoneRouteSchema,
  type DeskPhoneRouteAction,
  type DeskPhoneRouteOptionsInput,
  type UpsertDeskPhoneRoute,
} from '@weldsuite/core-api-client/schemas/desk-phone';
import type { DeskPhoneRoute } from '@/hooks/queries/use-desk-phone-settings-queries';

export type MenuDigit = (typeof DESK_PHONE_MENU_DIGITS)[number];
export type MenuChoiceAction = 'ai_agent' | 'agents' | 'forward' | 'voicemail';
export type UnansweredAction = 'voicemail' | 'hangup';

export { DESK_PHONE_MENU_DIGITS };
/** The actions of a number's route, in the order the select lists them. */
export const ROUTE_ACTIONS: DeskPhoneRouteAction[] = ['agents', 'menu', 'voicemail', 'ai_agent', 'forward', 'hangup'];
export const MENU_CHOICE_ACTIONS: MenuChoiceAction[] = ['agents', 'voicemail', 'ai_agent', 'forward'];
export const MAX_MENU_CHOICES = 9;

// Mirror DESK_PHONE_DEFAULT_RING_SECONDS / DESK_PHONE_DEFAULT_MAX_WAIT_SECONDS in
// packages/core/db/src/schema/desk-phone-routes.ts (kept out of the SPA bundle).
export const DEFAULT_RING_SECONDS = 25;
export const DEFAULT_MAX_WAIT_SECONDS = 300;
export const DEFAULT_LANGUAGE = 'en-US';
export const COMMON_LANGUAGES = ['en-US', 'en-GB', 'nl-NL', 'nl-BE', 'de-DE', 'fr-FR', 'es-ES', 'it-IT', 'pt-PT'] as const;

/** The languages an AI voice agent on a carrier number speaks: the ones its fixed sentences exist in. */
export const VOICE_AGENT_LANGUAGES = ['en-US', 'en-GB', 'nl-NL', 'nl-BE', 'fr-FR', 'es-ES'] as const;

export interface MenuChoiceValues {
  /** Identifies the row in the editor, so removing another row never reuses its inputs. Not sent. */
  uid: string;
  digit: MenuDigit;
  label: string;
  action: MenuChoiceAction;
  voiceAgentId: string;
  /** A team id; empty rings every available agent. */
  departmentId: string;
  forwardToE164: string;
}

export interface PhoneRouteFormValues {
  action: DeskPhoneRouteAction;
  voiceAgentId: string;
  forwardToE164: string;
  greeting: string;
  language: string;
  /** A team id; empty rings every available agent. */
  departmentId: string;
  ringSeconds: number | undefined;
  maxWaitSeconds: number | undefined;
  whenUnanswered: UnansweredAction;
  voicemailGreeting: string;
  menuPrompt: string;
  /** Storage keys of recorded clips (numbers on a carrier): the greeting, the voicemail prompt, the menu's prompt. */
  greetingAudioKey: string;
  voicemailAudioKey: string;
  menuPromptAudioKey: string;
  menuChoices: MenuChoiceValues[];
  /** One of the choices' digits; empty hangs up. */
  fallbackDigit: MenuDigit | '';
}

export type FieldErrorCode =
  | 'required'
  | 'tooLong'
  | 'e164'
  | 'ringRange'
  | 'maxWaitRange'
  | 'digitUsed'
  | 'fallbackInvalid'
  | 'choicesRange'
  | 'languageInvalid'
  | 'recordingRequired'
  | 'invalid';

/** A message from the client check (a code the editor translates) or from the server (shown as is). */
export type FieldError = { code: FieldErrorCode } | { message: string };
export type FormErrors = Record<string, FieldError>;

let choiceCounter = 0;
const nextChoiceUid = () => `choice-${++choiceCounter}`;

export function emptyChoice(digit: MenuDigit): MenuChoiceValues {
  return { uid: nextChoiceUid(), digit, label: '', action: 'agents', voiceAgentId: '', departmentId: '', forwardToE164: '' };
}

/** The digits no choice uses yet, in keypad order. */
export function unusedDigits(choices: ReadonlyArray<Pick<MenuChoiceValues, 'digit'>>): MenuDigit[] {
  const used = new Set(choices.map((c) => c.digit));
  return DESK_PHONE_MENU_DIGITS.filter((d) => !used.has(d));
}

export function emptyRouteValues(): PhoneRouteFormValues {
  return {
    action: 'hangup',
    voiceAgentId: '',
    forwardToE164: '',
    greeting: '',
    language: DEFAULT_LANGUAGE,
    departmentId: '',
    ringSeconds: DEFAULT_RING_SECONDS,
    maxWaitSeconds: DEFAULT_MAX_WAIT_SECONDS,
    whenUnanswered: 'voicemail',
    voicemailGreeting: '',
    menuPrompt: '',
    greetingAudioKey: '',
    voicemailAudioKey: '',
    menuPromptAudioKey: '',
    menuChoices: [],
    fallbackDigit: '',
  };
}

/** The form for a number: its stored route, or a fresh one (hang up) when it has none. */
export function routeToValues(route: DeskPhoneRoute | undefined): PhoneRouteFormValues {
  const base = emptyRouteValues();
  if (!route) return base;
  const o = route.options ?? {};
  return {
    ...base,
    action: route.action,
    voiceAgentId: route.voiceAgentId ?? '',
    forwardToE164: route.forwardToE164 ?? '',
    greeting: o.greeting ?? '',
    language: o.language ?? DEFAULT_LANGUAGE,
    departmentId: o.departmentId ?? '',
    ringSeconds: o.ringSeconds ?? DEFAULT_RING_SECONDS,
    maxWaitSeconds: o.maxWaitSeconds ?? DEFAULT_MAX_WAIT_SECONDS,
    whenUnanswered: o.whenUnanswered ?? 'voicemail',
    voicemailGreeting: o.voicemailGreeting ?? '',
    menuPrompt: o.menu?.prompt ?? '',
    greetingAudioKey: o.greetingAudioKey ?? '',
    voicemailAudioKey: o.voicemailAudioKey ?? '',
    menuPromptAudioKey: o.menu?.promptAudioKey ?? '',
    menuChoices: (o.menu?.choices ?? []).map((c) => ({
      uid: nextChoiceUid(),
      digit: c.digit,
      label: c.label ?? '',
      action: c.action,
      voiceAgentId: c.voiceAgentId ?? '',
      departmentId: c.departmentId ?? '',
      forwardToE164: c.forwardToE164 ?? '',
    })),
    fallbackDigit: o.menu?.fallbackDigit ?? '',
  };
}

/**
 * Whether the unanswered action runs: ring agents, an AI voice agent that
 * hands the caller over to them (asked only for carrier numbers; Telnyx's
 * agent transfers by itself), or a keypad choice that rings agents.
 */
export function usesQueue(values: Pick<PhoneRouteFormValues, 'action' | 'menuChoices'>): boolean {
  return (
    values.action === 'agents' ||
    values.action === 'ai_agent' ||
    (values.action === 'menu' && values.menuChoices.some((c) => c.action === 'agents'))
  );
}

/** Whether a voicemail can be left: a voicemail route, a voicemail choice, or "when nobody answers" = voicemail. */
export function usesVoicemail(values: PhoneRouteFormValues): boolean {
  if (values.action === 'voicemail') return true;
  if (values.action === 'agents' || values.action === 'ai_agent') return values.whenUnanswered === 'voicemail';
  if (values.action === 'menu') {
    return (
      values.menuChoices.some((c) => c.action === 'voicemail') ||
      (usesQueue(values) && values.whenUnanswered === 'voicemail')
    );
  }
  return false;
}

/**
 * How a number's route is spoken: `text` is read out by a synthetic voice
 * (Telnyx numbers); `recorded` plays clips the member recorded (numbers on a
 * carrier, which have no text to speech), kept as storage keys.
 */
export interface RouteSpeech {
  recorded: boolean;
}

const TEXT_SPEECH: RouteSpeech = { recorded: false };

type RouteMenu = NonNullable<DeskPhoneRouteOptionsInput['menu']>;

/** The greeting fields: typed text on Telnyx numbers, a recorded clip on carrier numbers. */
function agentOptions(values: PhoneRouteFormValues, speech: RouteSpeech, out: DeskPhoneRouteOptionsInput): void {
  const greeting = values.greeting.trim();
  if (!speech.recorded && greeting) out.greeting = greeting;
  if (speech.recorded && values.greetingAudioKey) out.greetingAudioKey = values.greetingAudioKey;
  if (values.departmentId) out.departmentId = values.departmentId;
}

function queueOptions(values: PhoneRouteFormValues, out: DeskPhoneRouteOptionsInput): void {
  if (values.ringSeconds !== undefined) out.ringSeconds = values.ringSeconds;
  if (values.maxWaitSeconds !== undefined) out.maxWaitSeconds = values.maxWaitSeconds;
  out.whenUnanswered = values.whenUnanswered;
}

function voicemailOptions(values: PhoneRouteFormValues, speech: RouteSpeech, out: DeskPhoneRouteOptionsInput): void {
  const greeting = values.voicemailGreeting.trim();
  if (!speech.recorded && greeting) out.voicemailGreeting = greeting;
  if (speech.recorded && values.voicemailAudioKey) out.voicemailAudioKey = values.voicemailAudioKey;
}

/** The menu's prompt: typed text, or the recorded clip (none yet: left out, the server asks for it). */
function menuPrompt(values: PhoneRouteFormValues, speech: RouteSpeech): Pick<RouteMenu, 'prompt' | 'promptAudioKey'> {
  if (!speech.recorded) return { prompt: values.menuPrompt.trim() };
  return values.menuPromptAudioKey ? { promptAudioKey: values.menuPromptAudioKey } : {};
}

function menuChoice(c: MenuChoiceValues): RouteMenu['choices'][number] {
  const label = c.label.trim();
  return {
    digit: c.digit,
    ...(label ? { label } : {}),
    action: c.action,
    ...(c.action === 'ai_agent' ? { voiceAgentId: c.voiceAgentId } : {}),
    ...(c.action === 'agents' && c.departmentId ? { departmentId: c.departmentId } : {}),
    ...(c.action === 'forward' ? { forwardToE164: c.forwardToE164.trim() } : {}),
  };
}

function menuOptions(values: PhoneRouteFormValues, speech: RouteSpeech): RouteMenu {
  return {
    ...menuPrompt(values, speech),
    choices: values.menuChoices.map(menuChoice),
    ...(values.fallbackDigit ? { fallbackDigit: values.fallbackDigit } : {}),
  };
}

function options(values: PhoneRouteFormValues, speech: RouteSpeech): DeskPhoneRouteOptionsInput | null {
  const out: DeskPhoneRouteOptionsInput = {};
  if (values.action === 'agents') agentOptions(values, speech, out);
  if (values.action === 'ai_agent' && values.departmentId) out.departmentId = values.departmentId;
  out.language = values.language.trim() || DEFAULT_LANGUAGE;
  if (usesQueue(values)) queueOptions(values, out);
  if (usesVoicemail(values)) voicemailOptions(values, speech, out);
  if (values.action === 'menu') out.menu = menuOptions(values, speech);
  return out;
}

/** The request body for a number: only what the chosen action uses. */
export function valuesToInput(
  voipPhoneNumberId: string,
  values: PhoneRouteFormValues,
  speech: RouteSpeech = TEXT_SPEECH,
): UpsertDeskPhoneRoute {
  switch (values.action) {
    case 'ai_agent':
      return {
        voipPhoneNumberId,
        action: 'ai_agent',
        voiceAgentId: values.voiceAgentId,
        // Telnyx's assistant keeps its own language and transfer.
        ...(speech.recorded ? { options: options(values, speech) } : {}),
      };
    case 'forward':
      return { voipPhoneNumberId, action: 'forward', forwardToE164: values.forwardToE164.trim() };
    case 'hangup':
      return { voipPhoneNumberId, action: 'hangup' };
    default:
      return { voipPhoneNumberId, action: values.action, options: options(values, speech) };
  }
}

type PathSegment = PropertyKey;

const SIMPLE_KEYS = new Set([
  'greeting',
  'language',
  'departmentId',
  'ringSeconds',
  'maxWaitSeconds',
  'voicemailGreeting',
]);

/** The form field a Zod issue path (from the shared schema, or from the server) points at. */
export function pathToField(path: ReadonlyArray<PathSegment>): string | null {
  const [first, second, third, fourth, fifth] = path;
  if (first === 'voiceAgentId' || first === 'forwardToE164') return first;
  if (first !== 'options' || typeof second !== 'string') return null;
  if (SIMPLE_KEYS.has(second)) return second;
  if (second === 'whenUnanswered') return 'whenUnanswered';
  if (second === 'greetingAudioKey') return 'greetingAudio';
  if (second === 'voicemailAudioKey') return 'voicemailAudio';
  if (second !== 'menu') return null;
  if (third === 'prompt') return 'menuPrompt';
  if (third === 'promptAudioKey') return 'menuPromptAudio';
  if (third === 'fallbackDigit') return 'fallbackDigit';
  if (third === 'choices' && fourth === undefined) return 'menuChoices';
  if (third === 'choices' && typeof fourth === 'number' && typeof fifth === 'string') return `choice.${fourth}.${fifth}`;
  return 'menuChoices';
}

function codeFor(field: string, issueCode: string): FieldErrorCode {
  const leaf = field.startsWith('choice.') ? (field.split('.')[2] ?? '') : field;
  switch (leaf) {
    case 'ringSeconds':
      return 'ringRange';
    case 'maxWaitSeconds':
      return 'maxWaitRange';
    case 'digit':
      return 'digitUsed';
    case 'fallbackDigit':
      return 'fallbackInvalid';
    case 'menuChoices':
      return 'choicesRange';
    case 'language':
      return 'languageInvalid';
    case 'forwardToE164':
      return 'e164';
    case 'greetingAudio':
    case 'voicemailAudio':
    case 'menuPromptAudio':
      return 'invalid';
    case 'voiceAgentId':
      return 'required';
    case 'menuPrompt':
      return issueCode === 'too_big' ? 'tooLong' : 'required';
    case 'greeting':
    case 'voicemailGreeting':
    case 'label':
      return 'tooLong';
    default:
      return 'invalid';
  }
}

/** Run the shared schema; the first problem of each field, keyed by field. Empty when the body is valid. */
export function validateInput(input: UpsertDeskPhoneRoute): FormErrors {
  const parsed = upsertDeskPhoneRouteSchema.safeParse(input);
  if (parsed.success) return {};
  const errors: FormErrors = {};
  for (const issue of parsed.error.issues) {
    const field = pathToField(issue.path);
    if (field && !errors[field]) errors[field] = { code: codeFor(field, issue.code) };
  }
  return errors;
}

/** Check the form: the schema's rules, plus the picks the schema cannot know about. */
export function validateValues(
  voipPhoneNumberId: string,
  values: PhoneRouteFormValues,
  speech: RouteSpeech = TEXT_SPEECH,
): FormErrors {
  const errors = validateInput(valuesToInput(voipPhoneNumberId, values, speech));
  // A menu with no recorded prompt: the schema's "needs a prompt" belongs on the recorder, not on a text field there is none of.
  if (speech.recorded && errors.menuPrompt) {
    delete errors.menuPrompt;
    errors.menuPromptAudio = { code: 'recordingRequired' };
  }
  return errors;
}

/**
 * Map a failed save onto the form. `status` and `body` come from the
 * `ApiError`; `message` is its text. Validation answers carry Zod issues with
 * paths; a 404 names the team or voice agent in its message, a 400 can say a
 * voice agent is disabled. Anything else has no field and goes to `form`.
 */
export function serverErrorToFormErrors(
  values: PhoneRouteFormValues,
  failure: { status?: number; body?: unknown; message: string },
): FormErrors {
  const errors: FormErrors = {};
  const issues = extractIssues(failure.body);
  for (const issue of issues) {
    const field = pathToField(issue.path);
    if (field && !errors[field]) errors[field] = { message: issue.message };
  }
  if (Object.keys(errors).length > 0) return errors;

  const coded = codedErrorToFormErrors(values, failure);
  if (coded) return coded;

  missingRecordErrors(values, failure.message, errors);
  if (Object.keys(errors).length === 0) errors.form = { message: failure.message };
  return errors;
}

/**
 * A 404 that names a team or voice agent, or a 400 that says a voice agent is
 * disabled: put it on every field that picks that record.
 */
function missingRecordErrors(values: PhoneRouteFormValues, text: string, errors: FormErrors): void {
  const quoted = /ID '([^']+)' not found/.exec(text)?.[1];
  const disabled = /Voice agent (\S+) is disabled/.exec(text)?.[1];
  const entity = /^(Team|Voice agent) with ID/.exec(text)?.[1];
  const id = quoted ?? disabled;
  if (!id) return;
  const wantsTeam = entity === 'Team';
  const wantsAgent = entity === 'Voice agent' || disabled !== undefined;
  const message = { message: text };
  if (wantsAgent && values.voiceAgentId === id && values.action === 'ai_agent') errors.voiceAgentId = message;
  if (wantsTeam && values.action === 'agents' && values.departmentId === id) errors.departmentId = message;
  if (values.action !== 'menu') return;
  values.menuChoices.forEach((choice, index) => {
    if (wantsAgent && choice.action === 'ai_agent' && choice.voiceAgentId === id) errors[`choice.${index}.voiceAgentId`] = message;
    if (wantsTeam && choice.action === 'agents' && choice.departmentId === id) errors[`choice.${index}.departmentId`] = message;
  });
}

/** The `error.code` of a failed response, when the body has one. */
function errorCode(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/**
 * The 422 answers for a number on a carrier, each put on the field it is about,
 * in the server's own (translated) words: `PROMPT_REQUIRED` (a menu with no
 * recorded prompt), `ROUTE_NOT_SUPPORTED` (an AI voice agent there) and
 * `DESTINATION_BLOCKED` (a forward target the rate card does not allow).
 */
function codedErrorToFormErrors(
  values: PhoneRouteFormValues,
  failure: { body?: unknown; message: string },
): FormErrors | null {
  const code = errorCode(failure.body);
  const message = { message: failure.message };
  const errors: FormErrors = {};
  const choiceFields = (action: MenuChoiceAction, field: string) =>
    values.menuChoices.forEach((choice, index) => {
      if (choice.action === action) errors[`choice.${index}.${field}`] = message;
    });
  switch (code) {
    case 'PROMPT_REQUIRED':
      errors.menuPromptAudio = message;
      return errors;
    case 'ROUTE_NOT_SUPPORTED':
      if (values.action === 'menu') choiceFields('ai_agent', 'action');
      else errors.action = message;
      break;
    case 'DESTINATION_BLOCKED':
      if (values.action === 'menu') choiceFields('forward', 'forwardToE164');
      else errors.forwardToE164 = message;
      break;
    default:
      return null;
  }
  // A menu whose offending choice cannot be told apart is shown on the form as a whole.
  return Object.keys(errors).length > 0 ? errors : { form: message };
}

/** Where a failed response keeps its issues: on the body itself, or under `error`. */
function issuesHolder(root: { issues?: unknown; error?: unknown }): { issues?: unknown } | null {
  if (Array.isArray(root.issues)) return root;
  return typeof root.error === 'object' && root.error !== null ? (root.error as { issues?: unknown }) : null;
}

function extractIssues(body: unknown): Array<{ path: PathSegment[]; message: string }> {
  if (typeof body !== 'object' || body === null) return [];
  const holder = issuesHolder(body as { issues?: unknown; error?: unknown });
  if (!holder || !Array.isArray(holder.issues)) return [];
  const out: Array<{ path: PathSegment[]; message: string }> = [];
  for (const raw of holder.issues) {
    if (typeof raw !== 'object' || raw === null) continue;
    const { path, message } = raw as { path?: unknown; message?: unknown };
    if (!Array.isArray(path) || typeof message !== 'string') continue;
    out.push({ path: path.filter((p): p is PathSegment => typeof p === 'string' || typeof p === 'number'), message });
  }
  return out;
}
