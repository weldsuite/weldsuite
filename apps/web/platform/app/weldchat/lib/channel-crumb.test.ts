import { describe, expect, it } from 'vitest';
import { channelCrumbLabel } from './channel-crumb';

const joris = { userId: 'usr_joris', name: 'Joris van Dam', email: 'joris@velvoort.eu' };
const sanne = { userId: 'usr_sanne', name: 'Sanne de Wit', email: 'sanne@velvoort.eu' };

describe('channelCrumbLabel', () => {
  it('names a channel with a hash, a private one without', () => {
    expect(channelCrumbLabel({ type: 'public', name: 'general' }, 'usr_sanne', 'Conversation')).toBe('#general');
    expect(channelCrumbLabel({ type: 'private', name: 'board' }, 'usr_sanne', 'Conversation')).toBe('board');
  });

  // A direct message has no name of its own, so "#" + name read "#null" above
  // a thread in a DM. `GET /channels/:id` lists every member, you included.
  it('names a direct message after the other person', () => {
    expect(channelCrumbLabel({ type: 'dm', name: null, members: [sanne, joris] }, 'usr_sanne', 'Conversation')).toBe('Joris van Dam');
    expect(channelCrumbLabel({ type: 'dm', otherMembers: [joris] }, 'usr_sanne', 'Conversation')).toBe('Joris van Dam');
  });

  it('names a note to self after you, and falls back when no name is known', () => {
    expect(channelCrumbLabel({ type: 'dm', members: [sanne] }, 'usr_sanne', 'Conversation')).toBe('Sanne de Wit');
    expect(channelCrumbLabel({ type: 'dm', members: [] }, 'usr_sanne', 'Conversation')).toBe('Conversation');
  });

  it('names a group conversation by its name, else by the people in it', () => {
    expect(channelCrumbLabel({ type: 'group', name: 'Roadshow crew', members: [sanne, joris] }, 'usr_sanne', 'Conversation')).toBe('Roadshow crew');
    const femke = { userId: 'usr_femke', name: 'Femke Jansen' };
    expect(channelCrumbLabel({ type: 'group', name: null, members: [sanne, joris, femke] }, 'usr_sanne', 'Conversation')).toBe('Joris van Dam, Femke Jansen');
  });

  it('names a guest by email, once, when both lists hold them', () => {
    const guest = { email: 'piet@fietsplein.nl', name: null };
    expect(channelCrumbLabel({ type: 'group', otherMembers: [guest], members: [sanne, guest] }, 'usr_sanne', 'Conversation')).toBe('piet@fietsplein.nl');
  });
});
