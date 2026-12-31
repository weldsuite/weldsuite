import { describe, expect, it } from 'vitest';
import { BODY, DocModel, OBJECT, writeDocx } from '@weldsuite/docs-engine';
import { en } from '@weldsuite/i18n/locales/en';
import { es } from '@weldsuite/i18n/locales/es';
import { fr } from '@weldsuite/i18n/locales/fr';
import { nl } from '@weldsuite/i18n/locales/nl';
import { TEMPLATES, templateSnapshot } from './templates';

const LANGUAGES = { en, nl, es, fr };
const allText = (doc: DocModel) => [...doc.stories.keys()].map((id) => doc.storyContent(id).text).join('\n');

describe('the built-in document templates', () => {
  it.each(TEMPLATES.map((template) => [template.id, template] as const))('%s holds all of its texts, in every hand-kept language', (id, template) => {
    for (const { welddocs } of Object.values(LANGUAGES)) {
      const strings = welddocs.templates;
      const doc = DocModel.fromSnapshot(templateSnapshot(strings, template, '30 December 2026'));
      const text = allText(doc);
      for (const [key, value] of Object.entries(strings[id])) {
        // The name is the document's own; some templates show it as their title too.
        if (key !== 'name') for (const line of value.split('\n')) expect(text).toContain(line);
      }
      expect(text).not.toContain('undefined');
    }
  });

  it('starts at the top of the page, and ends in an empty paragraph only after a table', () => {
    for (const template of TEMPLATES) {
      const { text } = templateSnapshot(en.welddocs.templates, template, 'today').stories[BODY]!;
      expect(text.startsWith('\n')).toBe(false);
      expect(text.endsWith('\n\n')).toBe(text.endsWith(`${OBJECT}\n\n`));
      expect(text.endsWith(`${OBJECT}\n`)).toBe(false);
    }
  });

  it('keeps the last item of a list at the end a list item', () => {
    for (const id of ['projectPlan', 'report', 'weeklyUpdate']) {
      const { text, paras } = templateSnapshot(en.welddocs.templates, TEMPLATES.find((template) => template.id === id)!, 'today').stories[BODY]!;
      expect(paras?.find(([at]) => at === text.length - 1)?.[1].list).toBeTruthy();
    }
  });

  it('keeps every table inside the margins', () => {
    for (const template of TEMPLATES) {
      for (const table of Object.values(templateSnapshot(en.welddocs.templates, template, 'today').tables)) {
        expect(table.cols.reduce((sum, col) => sum + col.width, 0)).toBeLessThanOrEqual(451.1);
      }
    }
  });

  it('gives its headings one colour, also one added later', () => {
    const report = TEMPLATES.find((template) => template.id === 'report')!;
    const { styles } = templateSnapshot(en.welddocs.templates, report, 'today');
    expect(styles.heading1!.text!.color).toBe(report.accent);
  });

  it('downloads as a Word file', async () => {
    for (const template of TEMPLATES) {
      const bytes = await writeDocx(DocModel.fromSnapshot(templateSnapshot(en.welddocs.templates, template, 'today')), { images: async () => null });
      expect(bytes.length).toBeGreaterThan(1000);
    }
  });
});
