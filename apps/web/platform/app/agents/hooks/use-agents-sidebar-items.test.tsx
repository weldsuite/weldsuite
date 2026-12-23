import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { makeAgentIcon } from './use-agents-sidebar-items';

function draw(icon: string | null) {
  const Icon = makeAgentIcon({ id: 'agt_1', name: 'Claude Code', icon, isSystem: false });
  return render(<Icon className="size-4" />).container;
}

const CLAUDE_LOGO = 'svg.size-4 path[d^="m4.7144 15.9555"]';

describe('makeAgentIcon', () => {
  it('draws the Claude logo for a connected agent, not its name', () => {
    const container = draw('Claude');
    expect(container.querySelector(CLAUDE_LOGO)).toBeInTheDocument();
    expect(container).toHaveTextContent('');
  });

  it('draws a picture, an emoji and an icon by its name', async () => {
    expect(draw('https://cdn.test/agent.png').querySelector('img')).toHaveAttribute('src', 'https://cdn.test/agent.png');
    expect(draw('🧾')).toHaveTextContent('🧾');
    const terminal = draw('Terminal');
    await vi.waitFor(() => expect(terminal.querySelector('svg path[d="m4 17 6-6-6-6"]')).toBeInTheDocument());
    expect(terminal).toHaveTextContent('');
  });

  it('falls back to the WeldAgent icon without one', () => {
    const container = draw(null);
    expect(container.firstElementChild).toBeInTheDocument();
    expect(container.querySelector(CLAUDE_LOGO)).not.toBeInTheDocument();
  });
});
