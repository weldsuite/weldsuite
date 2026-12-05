import { describe, expect, it } from 'vitest';
import { parseShowEvent } from './show-socket';

describe('parseShowEvent', () => {
  it('reads the events of a show', () => {
    expect(parseShowEvent('{"type":"position","position":{"slideId":"s1","step":1}}')).toMatchObject({ type: 'position' });
    expect(parseShowEvent('{"type":"poll","state":{"pollId":"p","open":true,"showResults":false}}')).toMatchObject({ type: 'poll' });
    expect(parseShowEvent('{"type":"votes","result":{"pollId":"p","responses":3,"counts":{"a":2,"b":1}}}')).toMatchObject({ type: 'votes' });
    expect(parseShowEvent('{"type":"audience","count":4}')).toEqual({ type: 'audience', count: 4 });
    expect(parseShowEvent('{"type":"deck","revision":9}')).toEqual({ type: 'deck', revision: 9 });
    expect(parseShowEvent('{"type":"ended"}')).toEqual({ type: 'ended' });
  });

  it('ignores what is not an event', () => {
    expect(parseShowEvent('not json')).toBeNull();
    expect(parseShowEvent('[]')).toBeNull();
    expect(parseShowEvent('{"type":"hello"}')).toBeNull();
    expect(parseShowEvent('{"type":"position","position":{"slideId":"","step":1}}')).toBeNull();
    expect(parseShowEvent('{"type":"votes","result":{"pollId":"p","responses":"3","counts":{}}}')).toBeNull();
    expect(parseShowEvent('{"type":"audience","count":"4"}')).toBeNull();
  });
});
