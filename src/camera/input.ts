import { BOOST, ROLL_RATE, type FlightInput } from './flight';
import { clamp, type Vec3 } from './math';
import { Fingers } from './touch';

const LOOK_SENSITIVITY = 0.0022; // radians per pixel at a 60 degree field of view
const MAX_MOUSE_STEP = 250; // some browsers report a single huge jump under pointer lock
const TOUCH_SENSITIVITY = 0.0052; // a finger has less way to go than a mouse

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
  screenshot(): void;
  /** Esc, while the browser has no use for it. */
  cancel(): void;
  /** A finger or the mouse was used last. */
  touching(on: boolean): void;
  /** A finger came down on the view. */
  touched(): void;
}

/** On-screen controls, next to the keys. */
export interface Pads {
  /** Right, up and forward, each -1 to 1. */
  readonly move: Vec3;
  readonly boost: boolean;
}

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.closest('input:not([type=checkbox]), textarea, select') !== null;

/** Turns keyboard, mouse and touch events into flight input. */
export class Input {
  private readonly held = new Set<string>();
  /** Pressed since the last frame, so that a quick tap counts even if it is over by then. */
  private readonly tapped = new Set<string>();
  private turnX = 0;
  private turnY = 0;
  private dragging = false;
  private readonly fingers = new Fingers();
  private byTouch = matchMedia('(pointer: coarse)').matches;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly pads: Pads,
    private readonly actions: Actions,
  ) {
    actions.touching(this.byTouch);
    window.addEventListener('pointerdown', (e) => this.notice(e), { capture: true });
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => this.release());

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (e.pointerType !== 'mouse') {
        this.fingers.press(e.pointerId, e.clientX, e.clientY);
        canvas.setPointerCapture(e.pointerId);
        this.actions.touched();
        return;
      }
      // Dragging also turns the view, in case the browser refuses to lock the pointer.
      if (this.locked) return;
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
    });
    const release = (e: PointerEvent): void => {
      this.dragging = false;
      this.fingers.lift(e.pointerId);
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('click', () => this.capture());
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return this.fingers.move(e.pointerId, e.clientX, e.clientY);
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

  /** Reads the state for a frame of `dt` seconds. Mouse and finger movement is consumed. */
  sample(fov: number, dt: number): FlightInput {
    const down = (key: string): boolean => this.held.has(key) || this.tapped.has(key);
    const axis = (positive: string, negative: string): number => Number(down(positive)) - Number(down(negative));
    const { drag, spread, twist } = this.fingers.take();
    const wide = fov / 60;
    const [dragX, dragY] = [drag[0] * TOUCH_SENSITIVITY, drag[1] * TOUCH_SENSITIVITY];
    const look = [(this.turnX * LOOK_SENSITIVITY + dragX) * wide, (this.turnY * LOOK_SENSITIVITY + dragY) * wide] as const;
    this.turnX = 0;
    this.turnY = 0;
    const [right, up, forward] = this.pads.move;
    // Speed follows the distance, so spreading two fingers to twice as far apart halves the way to the surface.
    const push = spread / dt / BOOST;
    const input: FlightInput = {
      move: [
        axis('KeyD', 'KeyA') + right,
        axis('Space', 'KeyC') + up,
        push === 0 ? axis('KeyW', 'KeyS') + forward : clamp(push, -1, 1),
      ],
      // The picture turns with the fingers, so the camera turns against them.
      roll: clamp(axis('KeyE', 'KeyQ') - twist / dt / ROLL_RATE, -1, 1),
      boost: down('ShiftLeft') || down('ShiftRight') || this.pads.boost || push !== 0,
      look,
    };
    this.tapped.clear();
    return input;
  }

  private notice(e: PointerEvent): void {
    const byTouch = e.pointerType === 'touch';
    if (byTouch === this.byTouch || e.pointerType === 'pen') return;
    this.byTouch = byTouch;
    this.actions.touching(byTouch);
  }

  private capture(): void {
    if (this.locked || this.byTouch) return;
    // Older browsers return nothing; newer ones reject when a lock is refused,
    // for example right after Esc. Dragging still works then.
    const request = this.canvas.requestPointerLock() as Promise<void> | undefined;
    request?.catch(() => {});
  }

  private release(): void {
    this.held.clear();
    this.tapped.clear();
    this.fingers.clear();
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
    else if (e.code === 'KeyP') this.actions.screenshot();
    else if (e.code === 'Escape') this.actions.cancel();
  }
}
