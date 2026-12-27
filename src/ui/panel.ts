import type { BindingApi, FolderApi } from '@tweakpane/core';
import { Pane, type ButtonApi } from 'tweakpane';
import { clamp } from '../camera/math';
import { FRACTAL_IDS, FRACTALS } from '../params/fractals';
import { PRESETS } from '../params/presets';
import { appliesTo, findParam, roundToStep, SCHEMA, type FractalId, type Group, type NumberId, type ParamDef, type ParamValues } from '../params/schema';
import { PERIOD, type Oscillation, type ParamStore } from '../params/store';

export interface PanelActions {
  chooseFractal(id: FractalId): void;
  choosePreset(index: number): void;
  /** Starts the showcase flight of a preset, or of the fractal when that is null. Stops the one that is running. */
  showcase(preset: number | null): void;
  resetParams(): void;
  resetView(): void;
  copyLink(): void;
  screenshot(): void;
  testPerformance(): void;
  fullscreen(): void;
  pause(on: boolean): void;
}

const GROUPS: readonly (readonly [Group, string])[] = [
  ['shape', 'Shape'],
  ['look', 'Look'],
  ['quality', 'Quality'],
];

/** The control panel. Every parameter control in it comes from the schema. */
export class Panel {
  private readonly pane: Pane;
  private readonly head: { fractal: FractalId; preset: number };
  /** Tweakpane writes into the object it is bound to, so it gets a copy and the store stays in charge. */
  private readonly shown: ParamValues;
  private readonly controls: { readonly param: ParamDef; readonly control: BindingApi }[] = [];
  private readonly animation: FolderApi;
  private readonly tour: ButtonApi;
  private readonly picker: { param: NumberId } = { param: 'bulbPower' };
  private animationBlades: { dispose(): void }[] = [];
  private syncing = false;

  constructor(
    parent: HTMLElement,
    private readonly store: ParamStore,
    private readonly actions: PanelActions,
  ) {
    const container = document.createElement('div');
    container.className = 'panel';
    parent.append(container);
    this.pane = new Pane({ container });
    this.head = { fractal: store.fractal, preset: -1 };
    this.shown = { ...store.values };

    this.pane
      .addBinding(this.head, 'fractal', {
        label: 'Fractal',
        options: Object.fromEntries(FRACTAL_IDS.map((id) => [FRACTALS[id].label, id])),
      })
      .on('change', (e) => this.byUser(() => actions.chooseFractal(e.value)));
    if (PRESETS.length > 0) {
      this.pane
        .addBinding(this.head, 'preset', {
          label: 'Preset',
          options: { 'Choose one': -1, ...Object.fromEntries(PRESETS.map((p, i) => [p.name, i])) },
        })
        .on('change', (e) => this.byUser(() => e.value >= 0 && actions.choosePreset(e.value)));
    }

    this.tour = this.pane.addButton({ title: 'Showcase flight' });
    this.tour.on('click', () => this.showcase());

    for (const [group, title] of GROUPS) {
      const folder = this.pane.addFolder({ title, expanded: group === 'shape' });
      for (const param of SCHEMA) {
        if (param.group !== group) continue;
        const control = folder.addBinding(this.shown, param.id, bindingOptions(param)) as BindingApi;
        control.on('change', (e) =>
          this.byUser(() => {
            store.set(param.id, roundToStep(param, e.value));
            if (param.id === 'endless') this.sync();
          }),
        );
        this.controls.push({ param, control });
      }
    }
    this.animation = this.pane.addFolder({ title: 'Animation', expanded: false });

    this.pane.addButton({ title: 'Copy link to this view' }).on('click', () => actions.copyLink());
    this.pane.addButton({ title: 'Copy screenshot' }).on('click', () => actions.screenshot());
    this.pane.addButton({ title: 'Reset view' }).on('click', () => actions.resetView());
    this.pane.addButton({ title: 'Reset parameters' }).on('click', () => actions.resetParams());
    this.pane.addButton({ title: 'Performance test' }).on('click', () => actions.testPerformance());
    this.pane.addButton({ title: 'Fullscreen' }).on('click', () => actions.fullscreen());
    this.sync();
  }

  /** Starts the flight for what is chosen in the panel, or stops it. */
  showcase(): void {
    this.actions.showcase(this.head.preset >= 0 ? this.head.preset : null);
  }

  setTouring(on: boolean): void {
    this.tour.title = on ? 'Stop the showcase' : 'Showcase flight';
  }

  /** Tweakpane also fires change events when values are refreshed from code. */
  private byUser(act: () => void): void {
    if (!this.syncing) act();
  }

  /** Shows the store's current state after it changed from outside the panel. */
  sync(): void {
    this.syncing = true;
    const { fractal } = this.store;
    this.head.fractal = fractal;
    Object.assign(this.shown, this.store.values);
    for (const { param, control } of this.controls) control.hidden = !appliesTo(param, fractal);
    this.pane.refresh();
    this.rebuildAnimation();
    this.syncing = false;
  }

  /** Forgets which preset was chosen, once the scene no longer matches it. */
  clearPreset(): void {
    this.head.preset = -1;
    this.sync();
  }

  private rebuildAnimation(): void {
    const { store, animation } = this;
    for (const blade of this.animationBlades) blade.dispose();
    this.animationBlades = [];

    const running = new Set<string>(store.oscillations.map((o) => o.param));
    // A slider whose value is being driven would fight the animation.
    for (const { param, control } of this.controls) {
      const unlimited = param.id.endsWith('Iterations') && store.values.endless;
      control.disabled = running.has(param.id) || unlimited;
    }

    const free = SCHEMA.filter(
      (p) => p.type === 'number' && !p.local && appliesTo(p, store.fractal) && !running.has(p.id),
    );
    if (!free.some((p) => p.id === this.picker.param) && free[0]) this.picker.param = free[0].id as NumberId;
    this.animationBlades.push(
      animation.addBinding(this.picker, 'param', {
        label: 'Parameter',
        options: Object.fromEntries(free.map((p) => [p.label, p.id])),
      }),
      animation.addButton({ title: 'Oscillate it' }).on('click', () => this.addOscillation()),
    );
    store.oscillations.forEach((o, i) => this.animationBlades.push(this.oscillationFolder(o, i)));
    if (store.oscillations.length > 0) {
      const pause = { paused: false };
      this.actions.pause(false);
      this.animationBlades.push(
        animation
          .addBinding(pause, 'paused', { label: 'Pause' })
          .on('change', (e) => this.actions.pause(e.value)),
      );
    }
  }

  private addOscillation(): void {
    const param = findParam(this.picker.param);
    if (param?.type !== 'number') return;
    const value = this.store.values[this.picker.param];
    const reach = (param.max - param.min) * 0.08;
    this.store.setOscillations([
      ...this.store.oscillations,
      {
        param: this.picker.param,
        from: clamp(value - reach, param.min, param.max),
        to: clamp(value + reach, param.min, param.max),
        period: 20,
      },
    ]);
    this.sync();
  }

  private oscillationFolder(o: Oscillation, index: number): FolderApi {
    const param = findParam(o.param);
    const folder = this.animation.addFolder({ title: param?.label ?? o.param });
    if (param?.type !== 'number') return folder;
    const draft = { ...o };
    const { min, max, step } = param;
    const apply = (): void =>
      this.store.setOscillations(this.store.oscillations.map((old, i) => (i === index ? { ...draft } : old)));
    folder.addBinding(draft, 'from', { label: 'From', min, max, step }).on('change', apply);
    folder.addBinding(draft, 'to', { label: 'To', min, max, step }).on('change', apply);
    folder.addBinding(draft, 'period', { label: 'Seconds', ...PERIOD, step: 0.5 }).on('change', apply);
    folder.addButton({ title: 'Stop' }).on('click', () => {
      this.store.setOscillations(this.store.oscillations.filter((_, i) => i !== index));
      this.sync();
    });
    return folder;
  }
}

function bindingOptions(param: ParamDef): Record<string, unknown> {
  switch (param.type) {
    case 'number':
      return { label: param.label, min: param.min, max: param.max, step: param.step };
    case 'bool':
      return { label: param.label };
    case 'choice':
      return { label: param.label, options: Object.fromEntries(param.options.map((o) => [o.label, o.id])) };
  }
}
