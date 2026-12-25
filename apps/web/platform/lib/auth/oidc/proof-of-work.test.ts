import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { solveChallenge } from './proof-of-work';

describe('solveChallenge', () => {
  const salt = 'c2FsdA?expires=1700000600';
  const challenge = {
    algorithm: 'SHA-256' as const,
    challenge: createHash('sha256').update(`${salt}731`).digest('hex'),
    salt,
    signature: 'signed',
    maxnumber: 1000,
  };

  it('finds the number and sends it back with the signed challenge', async () => {
    const solved = JSON.parse(atob(await solveChallenge(challenge))) as Record<string, unknown>;
    expect(solved).toEqual({
      algorithm: 'SHA-256',
      challenge: challenge.challenge,
      number: 731,
      salt,
      signature: 'signed',
    });
  });

  it('gives up on a challenge without an answer', async () => {
    await expect(solveChallenge({ ...challenge, maxnumber: 500 })).rejects.toThrow('no solution');
  });
});
