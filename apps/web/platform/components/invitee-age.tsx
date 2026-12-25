/**
 * In a private workspace whoever invites someone says whether they are 16 or
 * older, and invites a younger one only as their parent or guardian, agreeing
 * to it. The server asks for the same (`GET /member-limits` `asksAge`,
 * `rust/modules/core-team/src/groups/team_members/guardian.rs`) and emails
 * the parent a copy.
 *
 * The text agreed to (`common.inviteMember.guardian`) is a draft under legal
 * review: raise `TEXT_VERSION` there when it changes.
 */

import { useId } from 'react';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Label } from '@weldsuite/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { useI18n } from '@/lib/i18n/provider';

export interface InviteeAgeAnswer {
  /** Younger than 16; `null` until answered. */
  underAge: boolean | null;
  /** The inviter is their parent or guardian, and agrees. */
  guardianConsent: boolean;
}

export const NO_AGE_ANSWER: InviteeAgeAnswer = { underAge: null, guardianConsent: false };

/** What is still to be answered before the invitation can go out. */
export function missingAgeAnswer({ underAge, guardianConsent }: InviteeAgeAnswer): 'age' | 'consent' | null {
  if (underAge === null) return 'age';
  return underAge && !guardianConsent ? 'consent' : null;
}

/** The fields `POST /team-members/invite` takes for it. */
export function ageFields({ underAge, guardianConsent }: InviteeAgeAnswer) {
  return underAge ? { underAge, guardianConsent } : { underAge: false };
}

export function InviteeAge({
  name,
  value,
  onChange,
  disabled,
}: Readonly<{
  /** The invitee, as typed so far. */
  name: string;
  value: InviteeAgeAnswer;
  onChange: (value: InviteeAgeAnswer) => void;
  disabled?: boolean;
}>) {
  const { t, format } = useI18n();
  const tg = t.common.inviteMember.guardian;
  const id = useId();
  const child = name.trim();
  let answer = '';
  if (value.underAge !== null) answer = value.underAge ? 'child' : 'adult';

  return (
    <div className="space-y-2">
      <RadioGroup
        aria-label={child ? format(tg.ageLabel, { name: child }) : tg.ageUnnamed}
        value={answer}
        onValueChange={(next) => onChange({ underAge: next === 'child', guardianConsent: false })}
        disabled={disabled}
        className="flex flex-wrap gap-x-5 gap-y-2"
      >
        {(['adult', 'child'] as const).map((option) => (
          <div key={option} className="flex items-center gap-2">
            <RadioGroupItem id={`${id}-${option}`} value={option} />
            <Label htmlFor={`${id}-${option}`} className="font-normal">
              {tg[option]}
            </Label>
          </div>
        ))}
      </RadioGroup>
      {value.underAge && (
        <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3">
          <Checkbox
            id={`${id}-consent`}
            checked={value.guardianConsent}
            onCheckedChange={(checked) => onChange({ underAge: true, guardianConsent: checked === true })}
            disabled={disabled}
            aria-describedby={`${id}-note`}
            className="mt-0.5"
          />
          <div className="space-y-1">
            <Label htmlFor={`${id}-consent`} className="block leading-5 font-normal text-pretty">
              {format(tg.consent, { name: child || tg.unnamed })}
            </Label>
            <p id={`${id}-note`} className="text-xs leading-4 text-muted-foreground text-pretty">
              {tg.note}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
