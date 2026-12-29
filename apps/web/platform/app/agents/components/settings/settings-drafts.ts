import { useState } from 'react';

export type SchedulePreset = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'custom';

export interface RoutineDraft {
  name: string;
  instructions: string;
  preset: SchedulePreset;
  customCron: string;
  requireApproval: boolean;
}

export interface SkillDraft {
  name: string;
  instructions: string;
}

export const EMPTY_ROUTINE: RoutineDraft = {
  name: '',
  instructions: '',
  preset: 'daily',
  customCron: '',
  requireApproval: true,
};
export const EMPTY_SKILL: SkillDraft = { name: '', instructions: '' };

/**
 * What is typed in the settings sheet's own small forms and not saved yet: a
 * new routine, a new skill (both `null` while their form is closed) and a new
 * memory. Kept by the sheet, because a tab's content is gone once another tab opens.
 */
export function useSettingsDrafts() {
  const [routine, setRoutine] = useState<RoutineDraft | null>(null);
  const [skill, setSkill] = useState<SkillDraft | null>(null);
  const [memory, setMemory] = useState('');
  return { routine, setRoutine, skill, setSkill, memory, setMemory };
}

export type SettingsDrafts = ReturnType<typeof useSettingsDrafts>;
