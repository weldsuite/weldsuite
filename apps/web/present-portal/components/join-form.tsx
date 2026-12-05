import { useId, useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@weldsuite/ui/components/button'
import { Input } from '@weldsuite/ui/components/input'
import { Label } from '@weldsuite/ui/components/label'
import { usePortal } from '@/components/portal-context'
import { JOIN_CODE_LENGTH, isJoinCode, normalizeJoinCode } from '@/lib/join-code'

/** The code field: the audience types what the presenter's screen shows, and `/<code>` joins it. */
export function JoinForm({ initialCode = '' }: Readonly<{ initialCode?: string }>) {
  const { t } = usePortal()
  const navigate = useNavigate()
  const id = useId()
  const [code, setCode] = useState(normalizeJoinCode(initialCode))
  const [invalid, setInvalid] = useState(false)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!isJoinCode(code)) {
      setInvalid(true)
      return
    }
    void navigate({ to: '/$code', params: { code } })
  }

  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-3 text-left" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-code`}>{t.join.codeLabel}</Label>
        <Input
          id={`${id}-code`}
          name="code"
          value={code}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          maxLength={JOIN_CODE_LENGTH + 4}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          className="h-12 text-center font-mono text-2xl tracking-[0.3em] tabular-nums"
          onChange={(e) => {
            setCode(normalizeJoinCode(e.target.value))
            setInvalid(false)
          }}
        />
        {invalid ? (
          <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
            {t.join.invalidCode}
          </p>
        ) : null}
      </div>
      <Button type="submit" size="lg">
        {t.join.submit}
      </Button>
    </form>
  )
}
