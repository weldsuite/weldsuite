import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chartOf, newPresentation } from '@weldsuite/slides-engine';
import { en } from '@weldsuite/i18n/locales/en';
import { newTextBox, plainContent } from '../model/shapes';
import { SlidesController } from '../model/slides-controller';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en', format: (text: string) => text }) };
});

import { FormatPanel } from './format-panel';
import { AnimationsPanel, TransitionsPanel } from './motion-panels';
import { CheckRow, NumField, PickField } from './panel-ui';

const measurer = { measure: (text: string) => text.length * 6, metrics: (font: { size: number }) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }) };
const tm = en.weldslides.motion;

beforeAll(() => {
  // Radix Select needs these; jsdom has none.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
});
afterEach(cleanup);

function deck() {
  const ctl = new SlidesController(newPresentation().toSnapshot(), { measurer, userId: 'u1' });
  const [id] = ctl.insert([{ ...newTextBox({ x: 300, y: 200, w: 360, h: 60 }), text: plainContent('Hello') }], { edit: false });
  return { ctl, id: id! };
}

/** Opens a dropdown and takes an option. */
async function pick(box: HTMLElement, option: string) {
  await userEvent.click(box);
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

describe('panel fields', () => {
  it('steps a number with the arrow keys, inside its limits, and commits it when left', async () => {
    const onCommit = vi.fn();
    render(<NumField label="Delay" value={1} min={0} max={1.5} step={0.25} suffix="s" onCommit={onCommit} />);
    const field = screen.getByRole('spinbutton', { name: 'Delay' });
    await userEvent.type(field, '{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(field).toHaveValue('1.5');
    await userEvent.type(field, '{ArrowDown}');
    expect(field).toHaveValue('1.25');
    expect(onCommit).not.toHaveBeenCalled();
    await userEvent.tab();
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(1.25);
  });

  it('puts the number back when what was typed is none, and leaves one that was not changed', async () => {
    const onCommit = vi.fn();
    render(<NumField label="X" value={12.345} onCommit={onCommit} />);
    const field = screen.getByLabelText('X');
    await userEvent.click(field);
    await userEvent.tab();
    await userEvent.clear(field);
    await userEvent.type(field, 'abc{Enter}');
    expect(field).toHaveValue('12.35');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('starts from the smallest number when there is none yet', async () => {
    render(<NumField label="Size" value={undefined} min={4} onCommit={vi.fn()} />);
    const field = screen.getByLabelText('Size');
    expect(field).toHaveValue('');
    await userEvent.type(field, '{ArrowUp}');
    expect(field).toHaveValue('4');
  });

  it('names a dropdown by its label, shown or not', async () => {
    const onChange = vi.fn();
    const options = [{ value: 'a', label: 'First' }, { value: 'b', label: 'Second' }];
    render(
      <>
        <PickField label="Shown" value="a" options={options} onChange={onChange} />
        <PickField label="Read out" hideLabel value="" placeholder="Choose" options={options} onChange={onChange} />
      </>,
    );
    await pick(screen.getByRole('combobox', { name: 'Shown' }), 'Second');
    expect(onChange).toHaveBeenLastCalledWith('b');
    const second = screen.getByRole('combobox', { name: 'Read out' });
    expect(second).toHaveTextContent('Choose');
    expect(screen.queryByText('Read out')).toBeNull();
  });

  it('ticks a checkbox by its label', async () => {
    const onChange = vi.fn();
    render(<CheckRow label="Shadow" checked={false} onChange={onChange} />);
    await userEvent.click(screen.getByText('Shadow'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
  });
});

describe('AnimationsPanel', () => {
  it('animates the selected element, and changes how the animation starts and how long it takes', async () => {
    const { ctl, id } = deck();
    render(<AnimationsPanel controller={ctl} />);
    expect(screen.getByText(tm.noAnimations)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: tm.addAnimation }));
    expect(await screen.findByText(tm.classes.exit)).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('group', { name: tm.classes.entrance })).getByRole('option', { name: tm.animations.flyIn }));
    expect(ctl.effects()).toMatchObject([{ target: id, class: 'entrance', preset: 'flyIn', trigger: 'click' }]);

    await pick(screen.getByRole('combobox', { name: tm.start }), tm.triggers.afterPrevious);
    expect(ctl.effects()[0]).toMatchObject({ trigger: 'afterPrevious' });
    const option = screen.getByRole('combobox', { name: tm.option });
    await pick(option, tm.options.left);
    expect(ctl.effects()[0]).toMatchObject({ option: 'left' });

    for (const [label, key] of [[tm.duration, 'duration'], [tm.delay, 'delay']] as const) {
      const field = screen.getByLabelText(label);
      await userEvent.clear(field);
      await userEvent.type(field, '1,5{Enter}');
      expect(ctl.effects()[0]).toMatchObject({ [key]: 1500 });
    }
  });

  it('asks for a selection first', () => {
    const { ctl } = deck();
    ctl.clearSelection();
    render(<AnimationsPanel controller={ctl} />);
    expect(screen.getByText(tm.selectToAnimate)).toBeInTheDocument();
  });
});

describe('TransitionsPanel', () => {
  it('sets the transition, its direction, and when the show goes on', async () => {
    const { ctl } = deck();
    render(<TransitionsPanel controller={ctl} />);
    await userEvent.click(screen.getByRole('button', { name: tm.transitions.push }));
    expect(ctl.slide!.transition).toMatchObject({ type: 'push' });
    await pick(screen.getByRole('combobox', { name: tm.option }), tm.options.right);
    expect(ctl.slide!.transition).toMatchObject({ type: 'push', option: 'right' });

    await userEvent.click(screen.getByRole('checkbox', { name: tm.onClick }));
    expect(ctl.slide!.advanceOnClick).toBe(false);
    await userEvent.click(screen.getByRole('checkbox', { name: tm.afterTime }));
    expect(ctl.slide!.advanceAfter).toBe(5000);
    await userEvent.click(screen.getByRole('checkbox', { name: tm.afterTime }));
    expect(ctl.slide!.advanceAfter).toBeUndefined();
    await userEvent.click(screen.getByRole('checkbox', { name: tm.onClick }));
    expect(ctl.slide!.advanceOnClick).not.toBe(false);
  });
});

describe('FormatPanel', () => {
  it('offers the places a chart legend can have, and stacks the chart', async () => {
    const { ctl } = deck();
    act(() => void ctl.insertChart('column', { category: 'Category', series: 'Series' }));
    render(<FormatPanel controller={ctl} onReplacePicture={vi.fn()} />);
    const tc = en.weldslides.chart;
    await userEvent.click(screen.getByRole('combobox', { name: tc.legend }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(Object.values(en.weldslides.legends));
    await userEvent.click(screen.getByRole('option', { name: en.weldslides.legends.right }));
    const look = () => chartOf(ctl.selectedChart()!.value)!.chart;
    expect(look()).toMatchObject({ legend: 'right' });
    expect(screen.getByRole('combobox', { name: tc.legend })).toHaveTextContent(en.weldslides.legends.right);
    await userEvent.click(screen.getByRole('checkbox', { name: tc.stacked }));
    expect(look()).toMatchObject({ stacking: 'stacked' });
    expect(screen.getByRole('checkbox', { name: tc.stacked })).toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: tc.percent }));
    expect(look()).toMatchObject({ stacking: 'percent' });
    await pick(screen.getByRole('combobox', { name: tc.type }), en.weldslides.chartTypes.pie);
    expect(screen.queryByRole('checkbox', { name: tc.stacked })).toBeNull();
  });

  it('gives a shape a shadow', () => {
    const { ctl, id } = deck();
    render(<FormatPanel controller={ctl} onReplacePicture={vi.fn()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: en.weldslides.format.shadow }));
    expect(ctl.element(id)!.shadow).toBeTruthy();
  });
});
