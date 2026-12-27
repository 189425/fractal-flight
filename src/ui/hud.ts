const ROWS = {
  frame: 'Frame',
  gpu: 'GPU',
  image: 'Image',
  distance: 'Distance',
  speed: 'Speed',
} as const;

export interface Readout {
  readonly fps: number;
  readonly frameMs: number;
  readonly gpuMs: number;
  readonly width: number;
  readonly height: number;
  /** Internal resolution relative to the canvas, 0 to 1. */
  readonly scale: number;
  readonly samples: number;
  readonly maxSamples: number;
  /** log2 of the distance to the surface. */
  readonly logDistance: number;
  readonly speed: number;
}

const KEYS: readonly (readonly [string, string])[] = [
  ['Mouse', 'look'],
  ['W A S D', 'move'],
  ['Space / C', 'up, down'],
  ['Q / E', 'roll'],
  ['Shift', 'boost'],
  ['Scroll', 'speed'],
  ['F', 'fullscreen'],
  ['H', 'hide panels'],
  ['R', 'reset view'],
  ['T', 'showcase flight'],
  ['P', 'copy screenshot'],
  ['Esc', 'free the pointer'],
];

const REFRESH_MS = 200;

const RAISED: Readonly<Record<string, string>> = {
  '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹',
};

/** A length given as its base-2 logarithm, which may be far too small for a number. */
export function magnitude(log2: number): string {
  if (log2 === -Infinity) return '0';
  const log10 = log2 * Math.LOG10E * Math.LN2;
  if (log10 >= -2) return (10 ** log10).toFixed(3);
  let power = Math.floor(log10);
  let digits = (10 ** (log10 - power)).toFixed(1);
  if (digits === '10.0') {
    digits = '1.0';
    power += 1;
  }
  return `${digits} × 10${[...String(power)].map((c) => RAISED[c]).join('')}`;
}

/** Frame timing and flight readout, plus the key legend. */
export class Hud {
  private readonly cells = {} as Record<keyof typeof ROWS, HTMLElement>;
  private readonly note: HTMLElement;
  private readonly progress: HTMLElement;
  private lastRefresh = -Infinity;
  private noteTimer = 0;

  constructor(parent: HTMLElement) {
    const list = document.createElement('dl');
    list.className = 'hud';
    for (const key of Object.keys(ROWS) as (keyof typeof ROWS)[]) {
      const term = document.createElement('dt');
      term.textContent = ROWS[key];
      this.cells[key] = document.createElement('dd');
      term.dataset['row'] = this.cells[key].dataset['row'] = key;
      list.append(term, this.cells[key]);
    }

    const keys = document.createElement('div');
    keys.className = 'keys';
    const lead = document.createElement('strong');
    lead.textContent = 'Click the view to fly';
    keys.append(lead);
    for (const [key, action] of KEYS) {
      const item = document.createElement('span');
      const cap = document.createElement('kbd');
      cap.textContent = key;
      item.append(cap, action);
      keys.append(item);
    }

    this.note = document.createElement('div');
    this.note.className = 'note';
    this.note.setAttribute('role', 'status');
    this.progress = document.createElement('div');
    this.progress.className = 'progress';
    parent.append(list, keys, this.note, this.progress);
  }

  /** Cheap to call every frame; the text changes a few times a second. */
  update(now: number, read: () => Readout): void {
    if (now - this.lastRefresh < REFRESH_MS) return;
    this.lastRefresh = now;
    const r = read();
    const resting = r.samples > 0;
    this.cells.frame.textContent = `${r.frameMs.toFixed(1)} ms, ${r.fps.toFixed(0)} fps`;
    this.cells.gpu.textContent = r.gpuMs > 0 ? `${r.gpuMs.toFixed(1)} ms` : 'measuring';
    this.cells.image.textContent = resting
      ? `${r.width} × ${r.height}, ${r.samples}/${r.maxSamples} samples`
      : `${r.width} × ${r.height}, ${Math.round(r.scale * 100)}%`;
    this.cells.distance.textContent = magnitude(r.logDistance);
    this.cells.speed.textContent = `× ${r.speed.toFixed(2)}`;
  }

  /** How much of a showcase flight is over, 0 to 1. */
  setProgress(share: number): void {
    this.progress.style.transform = `scaleX(${share.toFixed(4)})`;
  }

  say(text: string, seconds = 2.2): void {
    this.note.textContent = text;
    this.note.classList.add('shown');
    window.clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => this.note.classList.remove('shown'), seconds * 1000);
  }
}
