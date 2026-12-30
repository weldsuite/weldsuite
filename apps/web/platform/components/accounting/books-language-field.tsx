import { useId } from 'react';
import { Label } from '@weldsuite/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { useI18n } from '@/lib/i18n/provider';
import { booksLanguages, type BooksLanguage } from '@/lib/weldbooks/books-language';

/**
 * The language of a new entity's ledger accounts and legal texts, for a
 * country with more than one (Belgium). Renders nothing for the others.
 */
export function BooksLanguageField({
  jurisdictionCode,
  value,
  onChange,
}: Readonly<{ jurisdictionCode: string; value: BooksLanguage; onChange: (language: BooksLanguage) => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksVatReport;
  const id = useId();
  const languages = booksLanguages(jurisdictionCode);
  if (languages.length < 2) return null;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{copy.booksLanguage}</Label>
      <Select value={value} onValueChange={(next) => onChange(next as BooksLanguage)}>
        <SelectTrigger id={id} aria-describedby={`${id}-hint`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {languages.map((language) => (
            <SelectItem key={language} value={language}>
              {copy.languages[language]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {copy.booksLanguageHint}
      </p>
    </div>
  );
}
