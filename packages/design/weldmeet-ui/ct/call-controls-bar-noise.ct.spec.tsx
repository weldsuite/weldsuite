/**
 * Component tests for the noise cancellation switch in the microphone menu.
 *
 * The switch is a checkable menu item (role menuitemcheckbox): it shows its
 * state, flips on click and keeps the menu open so the new state is seen.
 * Without a `noiseCancellation` prop (the host turned it off, or the
 * deployment has none) the menu offers no switch.
 */

import { test, expect } from '@playwright/experimental-ct-react';
import type { Page } from '@playwright/test';
import { CallControlsBar } from '../src/components/call-controls-bar';
import type { NoiseCancellationControl } from '../src/types';

const noop = () => {};

function bar(noiseCancellation?: NoiseCancellationControl) {
  return (
    <CallControlsBar
      meeting={null}
      isMuted={false}
      isVideoOff={false}
      isScreenSharing={false}
      handRaised={false}
      viewMode="grid"
      toggleMute={noop}
      toggleVideo={noop}
      startScreenShare={() => Promise.resolve()}
      stopScreenShare={noop}
      toggleHandRaise={noop}
      setViewMode={noop}
      onLeave={noop}
      noiseCancellation={noiseCancellation}
    />
  );
}

/** No devices exposed: the switch alone must still bring the menu up. */
async function noDevices(page: Page) {
  await page.evaluate(() => {
    navigator.mediaDevices.enumerateDevices = () => Promise.resolve([]);
  });
}

test.describe('CallControlsBar · noise cancellation', () => {
  test('shows the switch on, and reports the change when it is turned off', async ({ mount, page }) => {
    await noDevices(page);
    const changes: boolean[] = [];
    await mount(bar({ enabled: true, label: 'Noise cancellation', onChange: (on) => changes.push(on) }));

    await page.getByRole('button', { name: 'Microphone options' }).click();
    const item = page.getByRole('menuitemcheckbox', { name: 'Noise cancellation' });
    await expect(item).toBeChecked();

    await item.click();
    expect(changes).toEqual([false]);
    // Still open: the menu waits for the user, the new state shows once the prop changes.
    await expect(item).toBeVisible();
  });

  test('shows the switch off when the user turned it off', async ({ mount, page }) => {
    await noDevices(page);
    await mount(bar({ enabled: false, label: 'Ruisonderdrukking', onChange: noop }));

    await page.getByRole('button', { name: 'Microphone options' }).click();
    await expect(page.getByRole('menuitemcheckbox', { name: 'Ruisonderdrukking' })).not.toBeChecked();
  });

  test('offers no switch when the call has no noise cancellation', async ({ mount, page }) => {
    await noDevices(page);
    await mount(bar());
    await expect(page.getByRole('button', { name: 'Turn off microphone' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Microphone options' })).toHaveCount(0);
  });
});
