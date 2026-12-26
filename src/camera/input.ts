import { clamp } from './math';
import type { FlightInput } from './flight';

const LOOK_SENSITIVITY = 0.0022; // radians per pixel at a 60 degree field of view
const MAX_MOUSE_STEP = 250; // some browsers report a single huge jump under pointer lock

const FLIGHT_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyC', 'Space', 'ShiftLeft', 'ShiftRight',
]);

export interface Actions {
  fullscreen(): void;
  toggleUi(): void;
  resetView(): void;
  showcase(): void;
  scroll(notches: number): void;
  captured(on: boolean): void;
}

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.closest('input:not([type=checkbox]), textarea, select') !== null;

/** Turns keyboard and mouse events into flight input. Esc is the browser's: it only ends the capture. */
export class Input {
  private readonly held = new Set<string>();
  /** Pressed since the last frame, so that a quick tap counts even if it is over by then. */
  private readonly tapped = new Set<string>();
  private turnX = 0;
  private turnY = 0;
  private dragging = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly actions: Actions,
  ) {
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => this.release());

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      // Dragging also turns the view, in case the browser refuses to lock the pointer.
      if (this.locked) return;
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointerup', () => (this.dragging = false));
    canvas.addEventListener('pointercancel', () => (this.dragging = false));
    canvas.addEventListener('click', () => this.capture());
    canvas.addEventListener('pointermove', (e) => {
      if (!this.locked && !this.dragging) return;
      this.turnX += clamp(e.movementX, -MAX_MOUSE_STEP, MAX_MOUSE_STEP);
      this.turnY += clamp(e.movementY, -MAX_MOUSE_STEP, MAX_MOUSE_STEP);
    });
    canvas.addEventListener('wheel', (e) => this.actions.scroll(-Math.sign(e.deltaY)), { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.dragging = false;
      if (!this.locked) this.release();
      this.actions.captured(this.locked);
    });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** Reads the state for this frame. Mouse movement is consumed. */
  sample(fov: number): FlightInput {
    const down = (key: string): boolean => this.held.has(key) || this.tapped.has(key);
    const axis = (positive: string, negative: string): number => Number(down(positive)) - Number(down(negative));
    const turn = (LOOK_SENSITIVITY * fov) / 60;
    const look = [this.turnX * turn, this.turnY * turn] as const;
    this.turnX = 0;
    this.turnY = 0;
    const input: FlightInput = {
      move: [axis('KeyD', 'KeyA'), axis('Space', 'KeyC'), axis('KeyW', 'KeyS')],
      roll: axis('KeyE', 'KeyQ'),
      boost: down('ShiftLeft') || down('ShiftRight'),
      look,
    };
    this.tapped.clear();
    return input;
  }

  private capture(): void {
    if (this.locked) return;
    // Older browsers return nothing; newer ones reject when a lock is refused,
    // for example right after Esc. Dragging still works then.
    const request = this.canvas.requestPointerLock() as Promise<void> | undefined;
    request?.catch(() => {});
  }

  private release(): void {
    this.held.clear();
    this.tapped.clear();
    this.dragging = false;
  }

  private keyDown(e: KeyboardEvent): void {
    // Leave browser shortcuts such as Ctrl+W and Alt+D alone.
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    if (FLIGHT_KEYS.has(e.code)) {
      e.preventDefault(); // Space would press a focused button
      this.held.add(e.code);
      this.tapped.add(e.code);
      return;
    }
    if (e.repeat) return;
    if (e.code === 'KeyF') this.actions.fullscreen();
    else if (e.code === 'KeyH') this.actions.toggleUi();
    else if (e.code === 'KeyR') this.actions.resetView();
    else if (e.code === 'KeyT') this.actions.showcase();
  }
}
