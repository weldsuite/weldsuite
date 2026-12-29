import { useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';

/** The end of a `ConversationList` (its `footer`): asks for the next page once it scrolls into view. */
export function LoadMoreSentinel({
  label,
  isLoadingMore,
  onLoadMore,
}: Readonly<{
  /** What it says while the next page loads. */
  label: string;
  isLoadingMore: boolean;
  onLoadMore: () => void;
}>) {
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = sentinel.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && !isLoadingMore) onLoadMore();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [isLoadingMore, onLoadMore]);

  return (
    <div ref={sentinel} className="flex items-center justify-center py-4 text-xs text-muted-foreground">
      {isLoadingMore && (
        <>
          <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
          {label}
        </>
      )}
    </div>
  );
}
