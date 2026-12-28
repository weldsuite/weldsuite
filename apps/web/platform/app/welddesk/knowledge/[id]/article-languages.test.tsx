import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const versions = [
  { id: 'a1', locale: 'en', translationOfId: null, status: 'published' },
  { id: 'a2', locale: 'nl', translationOfId: 'a1', status: 'review' },
  { id: 'a3', locale: 'fr', translationOfId: 'a1', status: 'imported' },
];
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/queries/use-desk-knowledge-queries', () => ({
  useArticleTranslations: () => ({ data: versions, isLoading: false }),
  useCreateArticleTranslation: () => ({ mutateAsync: vi.fn() }),
}));

import { ArticleLanguages } from './article-languages';

it('writes the status of each language version in words', () => {
  render(
    <I18nProvider initialLanguage="nl">
      <ArticleLanguages articleId="a1" />
    </I18nProvider>,
  );
  expect(screen.getByRole('button', { name: /Nederlands/ })).not.toHaveTextContent('review');
  // A status this version does not know stays as it is.
  expect(screen.getByRole('button', { name: /Frans/ })).toHaveTextContent('imported');
});
