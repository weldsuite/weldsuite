import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import Markdown from 'react-markdown';
import { UNTRUSTED_MARKDOWN_COMPONENTS, untrustedUrlTransform } from './untrusted-markdown';

const show = (text: string) =>
  render(
    <Markdown components={UNTRUSTED_MARKDOWN_COMPONENTS} urlTransform={untrustedUrlTransform}>
      {text}
    </Markdown>,
  );

describe('untrusted Markdown', () => {
  it('shows an image of another host as a link', () => {
    const { container } = show('![Chart](https://outside.test/a.png?q=1) ![](//other.test/b.png)');
    expect(container.querySelector('img')).toBeNull();
    const link = screen.getByRole('link', { name: 'Chart' });
    expect(link).toHaveAttribute('href', 'https://outside.test/a.png?q=1');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: 'other.test' })).toBeInTheDocument();
  });

  it("loads the platform's own and inline images", () => {
    const { container } = show(
      `![a](${window.location.origin}/api/files/1/content) ![b](/logo.png) ![c](data:image/png;base64,AAAA) ![d](https://files.weldsuite.eu/x.png)`,
    );
    expect(container.querySelectorAll('img')).toHaveLength(4);
  });

  it('does not nest links for a linked image', () => {
    const { container } = show('[![Badge](https://outside.test/b.svg)](https://outside.test/)');
    expect(container.querySelectorAll('a')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Badge' })).toBeInTheDocument();
  });

  it('opens links in a new tab and keeps only web, mail and in-app ones', () => {
    show('[web](https://a.test) [mail](mailto:a@a.test) [app](/weldcrm) [chat](irc://a.test) [bad](javascript:x())');
    for (const name of ['web', 'mail', 'app']) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('target', '_blank');
      expect(screen.getByRole('link', { name })).toHaveAttribute('rel', 'noopener noreferrer');
    }
    expect(screen.queryByRole('link', { name: 'chat' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'bad' })).toBeNull();
  });
});
