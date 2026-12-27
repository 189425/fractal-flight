import type { Vec3 } from '../camera/math';

export interface TouchActions {
  toggleMenu(): void;
  showcase(): void;
  screenshot(): void;
  fullscreen(): void;
}

/** Share of the stick's radius that counts as its middle. */
const REST = 0.12;
/** Pulled out this many times its radius, the stick boosts. */
const PAST = 1.45;

const icon = (path: string): string =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

const ICONS = {
  menu: icon('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  play: icon('<path d="M8 5.5v13l10.5-6.5z"/>'),
  stop: icon('<rect x="6.5" y="6.5" width="11" height="11" rx="1"/>'),
  camera: icon('<path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z"/><circle cx="12" cy="13" r="3.2"/>'),
  full: icon('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  up: icon('<path d="M6 14.5 12 8.5l6 6"/>'),
  down: icon('<path d="M6 9.5l6 6 6-6"/>'),
};

function button(parent: HTMLElement, label: string, picture: string): HTMLButtonElement {
  const made = document.createElement('button');
  made.type = 'button';
  made.setAttribute('aria-label', label);
  made.innerHTML = picture;
  parent.append(made);
  return made;
}

/** The stick and buttons for flying without a keyboard. style.css shows them in touch mode only. */
export class TouchControls {
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly tour: HTMLButtonElement;
  private right = 0;
  private forward = 0;
  private lift = 0;
  private boosting = false;

  constructor(parent: HTMLElement, actions: TouchActions) {
    const box = document.createElement('div');
    box.className = 'pads';

    this.stick = document.createElement('div');
    this.stick.className = 'stick';
    this.stick.setAttribute('aria-label', 'Fly. Pull past the ring to go faster.');
    this.knob = document.createElement('div');
    this.knob.className = 'knob';
    this.stick.append(this.knob);
    this.hold(this.stick, (e) => this.steer(e));

    const lifts = document.createElement('div');
    lifts.className = 'lifts';
    this.hold(button(lifts, 'Up', ICONS.up), (e) => (this.lift = e ? 1 : 0));
    this.hold(button(lifts, 'Down', ICONS.down), (e) => (this.lift = e ? -1 : 0));

    const bar = document.createElement('div');
    bar.className = 'bar';
    this.tour = button(bar, 'Showcase flight', ICONS.play);
    this.tour.addEventListener('click', () => actions.showcase());
    button(bar, 'Copy a screenshot', ICONS.camera).addEventListener('click', () => actions.screenshot());
    // iPhones have no fullscreen for pages.
    if (document.fullscreenEnabled) {
      button(bar, 'Fullscreen', ICONS.full).addEventListener('click', () => actions.fullscreen());
    }
    button(bar, 'Settings', ICONS.menu).addEventListener('click', () => actions.toggleMenu());

    box.append(this.stick, lifts, bar);
    parent.append(box);
  }

  /** Right, up and forward, each -1 to 1. */
  get move(): Vec3 {
    return [this.right, this.lift, this.forward];
  }

  get boost(): boolean {
    return this.boosting;
  }

  setTouring(on: boolean): void {
    this.tour.innerHTML = on ? ICONS.stop : ICONS.play;
    this.tour.setAttribute('aria-label', on ? 'Stop the showcase' : 'Showcase flight');
  }

  /** Calls back with every event while a finger is on the element, and with null once it is gone. */
  private hold(on: HTMLElement, act: (e: PointerEvent | null) => void): void {
    let finger: number | null = null;
    on.addEventListener('pointerdown', (e) => {
      if (finger !== null) return;
      e.preventDefault();
      finger = e.pointerId;
      on.setPointerCapture(finger);
      on.classList.add('held');
      act(e);
    });
    on.addEventListener('pointermove', (e) => e.pointerId === finger && act(e));
    const release = (e: PointerEvent): void => {
      if (e.pointerId !== finger) return;
      finger = null;
      on.classList.remove('held');
      act(null);
    };
    // Also fires when the finger lifts, and when the browser takes the touch away.
    on.addEventListener('lostpointercapture', release);
  }

  private steer(e: PointerEvent | null): void {
    let x = 0;
    let y = 0;
    if (e) {
      const { left, top, width, height } = this.stick.getBoundingClientRect();
      x = (2 * (e.clientX - left)) / width - 1;
      y = (2 * (e.clientY - top)) / height - 1;
    }
    const pull = Math.hypot(x, y);
    const reach = Math.min(pull, 1);
    // Starts from zero at the edge of the middle, so nothing jumps there.
    const strength = pull > REST ? (reach - REST) / (1 - REST) / pull : 0;
    this.right = x * strength;
    this.forward = -y * strength || 0;
    this.boosting = pull > PAST;
    this.stick.classList.toggle('boost', this.boosting);
    const shown = pull > 0 ? (reach * 50) / pull : 0;
    this.knob.style.transform = `translate(${(x * shown).toFixed(1)}%, ${(y * shown).toFixed(1)}%)`;
  }
}
