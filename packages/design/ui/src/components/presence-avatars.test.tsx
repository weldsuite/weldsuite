import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PresenceAvatars, type PresencePerson } from './presence-avatars';

afterEach(cleanup);

function person(id: string, label: string, extra: Partial<PresencePerson> = {}): PresencePerson {
  return { id, label, avatar: <span>{label.charAt(0)}</span>, ...extra };
}

describe('PresenceAvatars', () => {
  it('renders nothing when nobody else is here', () => {
    const { container } = render(<PresenceAvatars people={[]} label="People on this page" />);
    expect(container.firstChild).toBeNull();
  });

  it('shows a person with several tabs open once', () => {
    render(<PresenceAvatars people={[person('u1', 'Ada'), person('u1', 'Ada'), person('u2', 'Grace')]} label="People" />);
    expect(screen.getAllByRole('img', { name: 'Ada' })).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Grace' })).toBeTruthy();
  });

  it('folds the people past the maximum into a count that names them', () => {
    const people = ['A', 'B', 'C', 'D'].map((name) => person(name, name));
    render(<PresenceAvatars people={people} label="People" max={2} formatMore={(n) => `+${n} more`} />);
    expect(screen.getByRole('img', { name: 'A' })).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'C' })).toBeNull();
    expect(screen.getByRole('img', { name: 'C, D' }).textContent).toBe('+2 more');
  });

  it('makes an avatar a button when clicking it goes somewhere', () => {
    const onSelect = vi.fn();
    render(<PresenceAvatars people={[person('u1', 'Ada (viewing)', { onSelect })]} label="People" />);
    fireEvent.click(screen.getByRole('button', { name: 'Ada (viewing)' }));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('names the row for screen readers', () => {
    render(<PresenceAvatars people={[person('u1', 'Ada')]} label="People on this page" />);
    expect(screen.getByRole('group', { name: 'People on this page' })).toBeTruthy();
  });
});
