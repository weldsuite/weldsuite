import { ErrorState } from '@weldsuite/ui/components/error-banner';

/** A page of a custom object that could not load, which is not the same as one that does not exist. */
export function LoadFailed({ onRetry }: Readonly<{ onRetry: () => void }>) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <ErrorState onRetry={onRetry} />
    </div>
  );
}
