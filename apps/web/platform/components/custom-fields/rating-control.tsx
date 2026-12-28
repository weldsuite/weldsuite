import { Star } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@/lib/utils';
import type { CustomFieldDefinition } from '@/lib/api/domains/settings';

const DEFAULT_MAX_RATING = 5;

/** How many stars a Rating field has (Settings › Custom fields). */
export function maxRatingOf(def: Pick<CustomFieldDefinition, 'config'>): number {
  const max = (def.config as { maxRating?: unknown } | null)?.maxRating;
  return typeof max === 'number' && max > 0 ? max : DEFAULT_MAX_RATING;
}

/** A Rating field's stars: a click sets the rating, a click on the current one clears it. */
export function RatingControl({
  def,
  value,
  isSaving,
  onChange,
  className,
}: Readonly<{
  def: Pick<CustomFieldDefinition, 'config'>;
  value: unknown;
  isSaving: boolean;
  onChange: (rating: number) => void;
  className: string;
}>) {
  const maxRating = maxRatingOf(def);
  const ratingValue = Number(value) || 0;
  return (
    <div className={className}>
      {Array.from({ length: maxRating }, (_, i) => (
        <Button
          key={i}
          type="button"
          variant="ghost"
          disabled={isSaving}
          aria-label={`${i + 1}/${maxRating}`}
          aria-pressed={i < ratingValue}
          onClick={() => onChange(ratingValue === i + 1 ? 0 : i + 1)}
          className="h-auto p-0 focus:outline-none disabled:opacity-50 has-[>svg]:px-0.5"
        >
          <Star
            className={cn(
              'h-4 w-4 transition-colors',
              i < ratingValue
                ? 'fill-yellow-400 text-yellow-400'
                : 'text-muted-foreground/30 hover:text-yellow-300',
            )}
          />
        </Button>
      ))}
    </div>
  );
}
