import { describe, expect, it } from 'vitest';
import { conversationSocketUrl } from './realtime-url';

describe('conversationSocketUrl', () => {
  it('does not repeat the /ws the server already puts on the gateway address', () => {
    expect(conversationSocketUrl('wss://widget.weldsuite.eu/ws', 'conv_1')).toBe(
      'wss://widget.weldsuite.eu/ws/conversation/conv_1',
    );
    expect(conversationSocketUrl('wss://widget.weldsuite.eu/ws/', 'conv_1')).toBe(
      'wss://widget.weldsuite.eu/ws/conversation/conv_1',
    );
  });

  it('adds /ws to a bare origin', () => {
    expect(conversationSocketUrl('wss://realtime.example.test', 'conv_1')).toBe(
      'wss://realtime.example.test/ws/conversation/conv_1',
    );
    expect(conversationSocketUrl('ws://localhost:8080/', 'conv_1')).toBe('ws://localhost:8080/ws/conversation/conv_1');
  });

  it('keeps a path in front of the gateway', () => {
    expect(conversationSocketUrl('wss://example.test/realtime/ws', 'conv_1')).toBe(
      'wss://example.test/realtime/ws/conversation/conv_1',
    );
  });
});
