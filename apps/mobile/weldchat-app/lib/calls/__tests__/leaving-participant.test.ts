import { leavingParticipantId } from '../leaving-participant';

describe('leavingParticipantId', () => {
  it('names the connection by the call client’s own participant id', () => {
    expect(leavingParticipantId({ self: { userId: 'user_me~n1' } })).toBe('user_me~n1');
  });

  it('names nothing without a connection', () => {
    expect(leavingParticipantId(null)).toBeUndefined();
    expect(leavingParticipantId({ self: null })).toBeUndefined();
    expect(leavingParticipantId({ self: { userId: '' } })).toBeUndefined();
  });

  it('names nothing when the client can no longer say', () => {
    const meeting = {
      get self(): { userId: string } {
        throw new Error('client torn down');
      },
    };
    expect(leavingParticipantId(meeting)).toBeUndefined();
  });
});
