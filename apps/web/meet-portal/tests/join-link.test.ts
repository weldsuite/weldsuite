import { describe, expect, it } from 'vitest'
import { meetingPath, parseMeetingLink } from '@/lib/join-link'

describe('parseMeetingLink', () => {
  it("reads the portal's link, with or without scheme and host", () => {
    const ref = { workspaceId: 'ws_123', joinCode: 'abc-defg-hij' }
    expect(parseMeetingLink('https://meet.example.org/ws_123/abc-defg-hij')).toEqual(ref)
    expect(parseMeetingLink('meet.example.org/ws_123/abc-defg-hij')).toEqual(ref)
    expect(parseMeetingLink('  ws_123/abc-defg-hij ')).toEqual(ref)
    expect(parseMeetingLink('http://localhost:3036/ws_123/abc-defg-hij?x=1#y')).toEqual(ref)
  })

  it("reads the platform's join link", () => {
    expect(parseMeetingLink('https://app.example.org/w/ws_123/weldmeet/join/abc')).toEqual({ workspaceId: 'ws_123', joinCode: 'abc' })
  })

  it('refuses what is not a meeting link', () => {
    expect(parseMeetingLink('')).toBeNull()
    expect(parseMeetingLink('abc-defg-hij')).toBeNull()
    expect(parseMeetingLink('https://meet.example.org/')).toBeNull()
    expect(parseMeetingLink('javascript:alert(1)//x/y')).toBeNull()
    expect(parseMeetingLink('https://meet.example.org/a/b/c')).toBeNull()
    expect(parseMeetingLink('https://meet.example.org/ws%2F1/abc')).toBeNull()
  })

  it('makes the portal path back', () => {
    expect(meetingPath({ workspaceId: 'ws_1', joinCode: 'a.b~c' })).toBe('/ws_1/a.b~c')
  })
})
