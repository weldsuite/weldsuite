/** A 1px rule across its container, in the subtle stroke colour. */
export function Line({ className }: Readonly<{ className?: string }>) {
  return (
    <svg aria-hidden="true" className={className} width="100%" height="1">
      <line x1="0" y1="0.5" x2="100%" y2="0.5" className="stroke-subtle-stroke" />
    </svg>
  )
}
