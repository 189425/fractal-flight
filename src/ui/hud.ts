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
  readonly distance: number | null;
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
  ['Esc', 'free the pointer'],
];

const REFRESH_MS = 200;

function magnitude(n: number): string {
  if (n === 0) return '0';
  return Math.abs(n) >= 0.01 ? n.toFixed(3) : n.toExponential(1).replace('e-', ' × 10^-');
}

/** Frame timing and flight readout, plus the key legend. */
export class Hud {
  private readonly cells = {} as Record<keyof typeof ROWS, HTMLElement>;
  private readonly note: HTMLElement;
  private lastRefresh = -Infinity;
  private noteTimer = 0;

  constructor(parent: HTMLElement) {
    const list = document.createElement('dl');
    list.className = 'hud';
    for (const key of Object.keys(ROWS) as (keyof typeof ROWS)[]) {
      const term = document.createElement('dt');
      term.textContent = ROWS[key];
      this.cells[key] = document.createElement('dd');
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
    parent.append(list, keys, this.note);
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
    this.cells.distance.textContent = r.distance === null ? 'measuring' : magnitude(Math.max(r.distance, 0));
    this.cells.speed.textContent = `× ${r.speed.toFixed(2)}`;
  }

  say(text: string): void {
    this.note.textContent = text;
    this.note.classList.add('shown');
    window.clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => this.note.classList.remove('shown'), 2200);
  }
}
