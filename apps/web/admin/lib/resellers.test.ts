import { describe, expect, it } from 'vitest';
import { collecting, formatKeep, keepInput, parseCountry, parseOwner, shareFromKeep } from './resellers';

describe('the part a reseller keeps', () => {
  it('is stored as WeldSuite’s part of the price', () => {
    expect(shareFromKeep('25')).toBe(7500);
    expect(shareFromKeep(' 22,5 % ')).toBe(7750);
    expect(shareFromKeep('0')).toBe(10_000);
    expect(shareFromKeep('100')).toBe(0);
    for (const wrong of ['', '-1', '100.01', '12.345', 'a quarter']) expect(shareFromKeep(wrong), wrong).toBeNull();
  });

  it('reads back as it was typed', () => {
    expect(keepInput(7500)).toBe('25');
    expect(keepInput(7750)).toBe('22.50');
    expect(formatKeep(7500)).toBe('25%');
    expect(formatKeep(7725)).toBe('22.75%');
  });
});

describe('what staff type about a reseller', () => {
  it('takes an address or an account id as the owner', () => {
    expect(parseOwner(' Sanne@One.test ')).toEqual({ email: 'sanne@one.test' });
    expect(parseOwner('usr_2wG')).toEqual({ id: 'usr_2wG' });
    expect(parseOwner('399317728252395834')).toEqual({ id: '399317728252395834' });
    expect(parseOwner('sanne')).toBeNull();
  });

  it('takes a country code or none', () => {
    expect(parseCountry('nl')).toBe('NL');
    expect(parseCountry(' ')).toBeNull();
    expect(parseCountry('Holland')).toBeUndefined();
  });
});

it('says who collects, as `weldsuite admin partners list` does', () => {
  const row = { collects: null, mayCollect: false, asked: false };
  expect(collecting(row)).toBe('notChosen');
  expect(collecting({ ...row, collects: 'weldsuite' })).toBe('weldsuite');
  expect(collecting({ ...row, collects: 'weldsuite', asked: true })).toBe('asked');
  expect(collecting({ collects: 'partner', mayCollect: true, asked: true })).toBe('partner');
});
