import { describe, expect, it } from 'vitest';
import { History, Plus } from 'lucide-react';
import { markCallHistory } from './call-sidebar';

const groups = [
  {
    group: 'General',
    items: [
      { title: 'New call', href: '/weldcall', icon: Plus },
      { title: 'History', href: '/weldcall/history', icon: History },
    ],
  },
];
const active = (pathname: string) => markCallHistory(groups, pathname)[0].items.map((item) => item.isActive);

describe('markCallHistory', () => {
  it('marks History while a call is open', () => {
    expect(active('/weldcall/call_1')).toEqual([false, true]);
  });

  it.each(['/weldcall', '/weldcall/new', '/weldcall/history', '/weldcall/people', '/weldcall/analytics'])('leaves %s to the menu itself', (pathname) => {
    expect(active(pathname)).toEqual([undefined, undefined]);
  });
});
