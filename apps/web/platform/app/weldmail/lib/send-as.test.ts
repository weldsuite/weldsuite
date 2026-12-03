import { describe, expect, it } from 'vitest';
import { fromAddressFor, groupToPreselect, resolveSendAsGroup, sendAsGroupsFor, type SendAsGroup } from './send-as';

const group = (over: Partial<SendAsGroup> & { id: string; email: string }): SendAsGroup => ({
  name: over.id,
  memberAccountIds: ['mail_a'],
  allowSendAs: true,
  isActive: true,
  ...over,
});

const info = group({ id: 'mgrp_info', email: 'info@weldsuite.eu', name: 'Info' });
const sales = group({ id: 'mgrp_sales', email: 'sales@weldsuite.eu', memberAccountIds: ['mail_a', 'mail_b'] });
const offGroup = group({ id: 'mgrp_off', email: 'off@weldsuite.eu', allowSendAs: false });
const inactive = group({ id: 'mgrp_dead', email: 'dead@weldsuite.eu', isActive: false });
const others = group({ id: 'mgrp_other', email: 'other@weldsuite.eu', memberAccountIds: ['mail_b'] });
const all = [info, sales, offGroup, inactive, others];

describe('sendAsGroupsFor', () => {
  it('offers only active, send-as groups the mailbox is a member of', () => {
    expect(sendAsGroupsFor(all, 'mail_a').map((g) => g.id)).toEqual(['mgrp_info', 'mgrp_sales']);
    expect(sendAsGroupsFor(all, 'mail_b').map((g) => g.id)).toEqual(['mgrp_sales', 'mgrp_other']);
  });

  it('offers nothing without groups or a mailbox', () => {
    expect(sendAsGroupsFor(undefined, 'mail_a')).toEqual([]);
    expect(sendAsGroupsFor(all, undefined)).toEqual([]);
    expect(sendAsGroupsFor(all, 'mail_zzz')).toEqual([]);
  });
});

describe('resolveSendAsGroup', () => {
  it('finds the group case-insensitively', () => {
    expect(resolveSendAsGroup(all, 'mail_a', 'INFO@weldsuite.eu')?.id).toBe('mgrp_info');
  });

  it('does not resolve a group the mailbox may not use', () => {
    expect(resolveSendAsGroup(all, 'mail_a', 'other@weldsuite.eu')).toBeUndefined();
    expect(resolveSendAsGroup(all, 'mail_a', 'off@weldsuite.eu')).toBeUndefined();
    expect(resolveSendAsGroup(all, 'mail_a', 'dead@weldsuite.eu')).toBeUndefined();
    expect(resolveSendAsGroup(all, 'mail_a', null)).toBeUndefined();
  });
});

describe('fromAddressFor', () => {
  it('sends as the group address when the mailbox may', () => {
    expect(fromAddressFor(all, 'mail_a', 'alice@weldsuite.eu', 'info@weldsuite.eu')).toBe('info@weldsuite.eu');
  });

  it('sends as the mailbox when nothing, the mailbox own address, or a stale group is chosen', () => {
    expect(fromAddressFor(all, 'mail_a', 'alice@weldsuite.eu', null)).toBeUndefined();
    expect(fromAddressFor(all, 'mail_a', 'alice@weldsuite.eu', undefined)).toBeUndefined();
    expect(fromAddressFor(all, 'mail_a', 'alice@weldsuite.eu', 'Alice@weldsuite.eu')).toBeUndefined();
    // The group was chosen for another mailbox, then the mailbox changed.
    expect(fromAddressFor(all, 'mail_b', 'bob@weldsuite.eu', 'info@weldsuite.eu')).toBeUndefined();
    // The groups have not loaded yet.
    expect(fromAddressFor(undefined, 'mail_a', 'alice@weldsuite.eu', 'info@weldsuite.eu')).toBeUndefined();
  });
});

describe('groupToPreselect', () => {
  it('preselects the group a message was addressed to', () => {
    expect(groupToPreselect(all, 'mail_a', [{ to: ['info@weldsuite.eu'], cc: [] }])?.id).toBe('mgrp_info');
  });

  it('looks at Cc, and at structured addresses', () => {
    expect(groupToPreselect(all, 'mail_a', [{ to: ['x@example.com'], cc: [{ email: 'Sales@weldsuite.eu' }] }])?.id).toBe(
      'mgrp_sales',
    );
  });

  it('takes the group on To before one on Cc', () => {
    expect(groupToPreselect(all, 'mail_a', [{ to: ['sales@weldsuite.eu'], cc: ['info@weldsuite.eu'] }])?.id).toBe(
      'mgrp_sales',
    );
  });

  it('ignores groups the mailbox cannot send as, and plain mail', () => {
    expect(groupToPreselect(all, 'mail_a', [{ to: ['other@weldsuite.eu', 'off@weldsuite.eu'] }])).toBeUndefined();
    expect(groupToPreselect(all, 'mail_a', [{ to: ['alice@weldsuite.eu'] }])).toBeUndefined();
    expect(groupToPreselect(all, 'mail_a', [{}])).toBeUndefined();
    expect(groupToPreselect(undefined, 'mail_a', [{ to: ['info@weldsuite.eu'] }])).toBeUndefined();
  });
});
