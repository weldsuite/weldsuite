import { describe, expect, it } from 'vitest'
import { calendarLocationOf, isHttpUrl, joinUrlOf, locationKindOf } from '@/lib/location'

describe('where a booking takes place', () => {
  it('joins a video booking by its WeldMeet link, else the page link', () => {
    expect(joinUrlOf({ locationType: 'video', locationValue: 'https://zoom.example.org/x', meetingUrl: ' https://meet.example.org/y ' })).toBe('https://meet.example.org/y')
    expect(joinUrlOf({ locationType: 'video', locationValue: ' https://zoom.example.org/x ', meetingUrl: null })).toBe('https://zoom.example.org/x')
    expect(joinUrlOf({ locationType: 'video', locationValue: '  ', meetingUrl: '' })).toBeNull()
    expect(joinUrlOf({ locationType: 'phone', locationValue: '+31 20 123', meetingUrl: 'https://meet.example.org/y' })).toBeNull()
  })

  it('puts the join link or the typed place in a calendar entry', () => {
    expect(calendarLocationOf({ locationType: 'video', locationValue: null, meetingUrl: 'https://meet.example.org/y' })).toBe('https://meet.example.org/y')
    expect(calendarLocationOf({ locationType: 'in_person', locationValue: ' Main St 1 ' })).toBe('Main St 1')
    expect(calendarLocationOf({ locationType: 'phone', locationValue: '' })).toBeNull()
  })

  it('names the kind of place', () => {
    expect(locationKindOf({ locationType: null, locationValue: null })).toBeNull()
    expect(locationKindOf({ locationType: '', locationValue: null })).toBeNull()
    expect(locationKindOf({ locationType: 'video', locationValue: null })).toBe('weldmeet')
    expect(locationKindOf({ locationType: 'video', locationValue: 'https://zoom.example.org/x' })).toBe('video')
    expect(locationKindOf({ locationType: 'phone', locationValue: null })).toBe('phone')
    for (const type of ['in_person', 'in-person', 'inperson', 'physical']) {
      expect(locationKindOf({ locationType: type, locationValue: null })).toBe('inPerson')
    }
    expect(locationKindOf({ locationType: 'carrier-pigeon', locationValue: null })).toBe('other')
  })

  it('links only http(s) addresses', () => {
    expect(isHttpUrl('HTTPS://meet.example.org')).toBe(true)
    expect(isHttpUrl('javascript:alert(1)')).toBe(false)
  })
})
