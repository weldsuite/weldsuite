import { useId, useMemo } from 'react'
import { Globe } from 'lucide-react'
import { Label } from '@weldsuite/ui/components/label'
import { NativeSelect } from '@weldsuite/ui/components/native-select'
import { usePortal } from '@/components/portal-context'
import { browserTimeZone, knownTimeZones, offsetLabel } from '@/lib/zone'

/** The zones grouped by region (`Europe`, `America`, …), each as a city with its offset now. */
function groupZones(zones: readonly string[], now: Date): Array<{ group: string; options: Array<{ zone: string; text: string }> }> {
  const groups = new Map<string, Array<{ zone: string; text: string }>>()
  for (const zone of zones) {
    const slash = zone.indexOf('/')
    const group = slash === -1 ? zone : zone.slice(0, slash)
    const city = (slash === -1 ? zone : zone.slice(slash + 1)).replaceAll('_', ' ')
    const list = groups.get(group) ?? []
    list.push({ zone, text: `${city} (${offsetLabel(zone, now)})` })
    groups.set(group, list)
  }
  return [...groups.entries()].map(([group, options]) => ({ group, options }))
}

/**
 * The zone the times are shown in. The browser's own `<select>`: the list has
 * hundreds of zones, and the platform picker brings type-ahead and the touch
 * wheel, with nothing to build or get wrong for a screen reader.
 */
export function TimezoneSelect({ value, pageZone, now, onChange }: Readonly<{ value: string; pageZone: string; now: Date; onChange: (zone: string) => void }>) {
  const { t } = usePortal()
  const id = useId()
  const hintId = useId()
  const own = browserTimeZone()
  const groups = useMemo(() => {
    const zones = knownTimeZones([value, pageZone, ...(own ? [own] : [])])
    return groupZones(
      zones.filter((zone) => zone !== own),
      now,
    )
  }, [value, pageZone, own, now])
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-muted-foreground">
        <Globe className="size-4" aria-hidden="true" />
        {t.timezone.label}
      </Label>
      <NativeSelect id={id} value={value} aria-describedby={hintId} onChange={(event) => onChange(event.target.value)}>
        {own ? (
          <optgroup label={t.timezone.yours}>
            <option value={own}>{`${own.replaceAll('_', ' ')} (${offsetLabel(own, now)})`}</option>
          </optgroup>
        ) : null}
        {groups.map(({ group, options }) => (
          <optgroup key={group} label={group}>
            {options.map((option) => (
              <option key={option.zone} value={option.zone}>
                {option.text}
              </option>
            ))}
          </optgroup>
        ))}
      </NativeSelect>
      <p id={hintId} className="text-xs text-muted-foreground">
        {t.timezone.hint}
      </p>
    </div>
  )
}
