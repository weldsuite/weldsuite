import { CircleAlert } from 'lucide-react'
import { Label } from '@weldsuite/ui/components/label'
import { usePortal } from '@/components/portal-context'

/** What a control needs to be wired to its label, hint and error. */
export interface FieldControlProps {
  id: string
  'aria-invalid': boolean
  'aria-describedby': string | undefined
}

interface FieldProps {
  id: string
  label: string
  /** Shows the "required" mark and says so to a screen reader. */
  required?: boolean
  hint?: string
  error?: string
  children: (control: FieldControlProps) => React.ReactNode
}

/**
 * A label, a control, a hint and an error, tied together: the label is the
 * control's own, the hint and (while there is one) the error are in its
 * `aria-describedby`, and `aria-invalid` follows the error. An error reads
 * with a "Error" prefix and an icon, so it is not told by colour alone.
 */
export function Field({ id, label, required, hint, error, children }: Readonly<FieldProps>) {
  const { t } = usePortal()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ')
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? (
          <>
            <span aria-hidden="true" className="text-destructive">
              *
            </span>
            <span className="sr-only">({t.details.required})</span>
          </>
        ) : null}
      </Label>
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': describedBy || undefined })}
      {error ? (
        <p id={errorId} className="flex items-start gap-1.5 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            <span className="sr-only">{t.details.errorLabel}: </span>
            {error}
          </span>
        </p>
      ) : null}
    </div>
  )
}
