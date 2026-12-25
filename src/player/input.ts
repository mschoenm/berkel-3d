import type { Intent, Player } from './player.ts';

const MOUSE = 0.0023;
const DRAG = 0.0045;
/** Finger travel in pixels for full speed. */
const STICK = 50;

/** Turning speed with the look stick fully pushed, in radians per second. */
const TURN = 2;
const TILT = 1.2;

/** Which stick a touch there steers: the lower corners. Elsewhere a finger drags the view. */
export function stickAt(x: number, y: number, width: number, height: number): 'move' | 'look' | null {
  if (y <= height * (height > width ? 0.55 : 0.35)) return null;
  return x < width * 0.45 ? 'move' : x > width * 0.55 ? 'look' : null;
}

/** An on-screen stick. It rests in its corner and moves under the thumb while in use. */
class Stick {
  /** -1..1 to the right and down. */
  dx = 0;
  dy = 0;
  private id = -1;
  private x = 0;
  private y = 0;
  private el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
  }

  get free(): boolean {
    return this.id < 0;
  }

  hold(e: PointerEvent): void {
    this.id = e.pointerId;
    this.x = e.clientX;
    this.y = e.clientY;
    this.el.classList.add('held', 'used');
    this.el.style.left = `${e.clientX}px`;
    this.el.style.top = `${e.clientY}px`;
  }

  /** Returns whether this finger holds the stick. */
  move(e: PointerEvent): boolean {
    if (e.pointerId !== this.id) return false;
    const [dx, dy] = [e.clientX - this.x, e.clientY - this.y];
    const reach = Math.max(STICK, Math.hypot(dx, dy));
    this.push(dx / reach, dy / reach);
    return true;
  }

  release(e: PointerEvent): void {
    if (e.pointerId !== this.id) return;
    this.id = -1;
    this.el.classList.remove('held');
    this.el.style.left = this.el.style.top = '';
    this.push(0, 0);
  }

  private push(dx: number, dy: number): void {
    this.dx = dx;
    this.dy = dy;
    (this.el.firstElementChild as HTMLElement).style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
  }
}

export interface InputElements {
  view: HTMLCanvasElement;
  moveStick: HTMLElement;
  lookStick: HTMLElement;
  up: HTMLElement;
  down: HTMLElement;
}

/** Keyboard, mouse and touch, combined into one intent per frame. */
export class Input {
  private keys = new Set<string>();
  private moveStick: Stick;
  private lookStick: Stick;
  private drag = { id: -1, x: 0, y: 0 };
  private lift = 0;
  private player: Player;

  constructor(player: Player, el: InputElements, toggleMode: () => void) {
    this.player = player;
    const { view } = el;
    this.moveStick = new Stick(el.moveStick);
    this.lookStick = new Stick(el.lookStick);

    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const onControl = e.target instanceof HTMLElement && e.target.closest('button, a');
      if (e.code === 'Space' && onControl) return;
      if (e.code === 'KeyF' && !e.repeat) toggleMode();
      if (e.code === 'Space' || (e.code.startsWith('Arrow') && !onControl)) e.preventDefault();
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    // Keys released while the page has no focus are never reported.
    addEventListener('blur', () => { this.keys.clear(); this.lift = 0; });

    view.addEventListener('pointerdown', (e) => {
      if (document.pointerLockElement) return;
      view.setPointerCapture(e.pointerId);
      if (e.pointerType === 'touch') {
        document.body.classList.add('touch');
        const area = stickAt(e.clientX, e.clientY, innerWidth, innerHeight);
        const stick = area === 'move' ? this.moveStick : area === 'look' ? this.lookStick : null;
        if (stick?.free) stick.hold(e);
        else if (this.drag.id < 0) this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      } else if (e.button === 0) {
        this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
        // Not available everywhere; dragging works without it.
        try {
          void Promise.resolve(view.requestPointerLock()).catch(() => {});
        } catch { /* keep dragging */ }
      }
    });
    view.addEventListener('pointermove', (e) => {
      if (document.pointerLockElement === view) {
        // Some browsers report one huge jump just after locking.
        if (Math.abs(e.movementX) < 400 && Math.abs(e.movementY) < 400) player.look(e.movementX * MOUSE, e.movementY * MOUSE);
      } else if (this.moveStick.move(e) || this.lookStick.move(e)) {
        // Read once per frame.
      } else if (e.pointerId === this.drag.id) {
        player.look((e.clientX - this.drag.x) * DRAG, (e.clientY - this.drag.y) * DRAG);
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
      }
    });
    const release = (e: PointerEvent) => {
      this.moveStick.release(e);
      this.lookStick.release(e);
      if (e.pointerId === this.drag.id) this.drag.id = -1;
    };
    view.addEventListener('pointerup', release);
    view.addEventListener('pointercancel', release);
    view.addEventListener('contextmenu', (e) => e.preventDefault());

    for (const [button, value] of [[el.up, 1], [el.down, -1]] as const) {
      button.addEventListener('pointerdown', (e) => { this.lift = value; button.setPointerCapture(e.pointerId); });
      for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) button.addEventListener(end, () => { this.lift = 0; });
      button.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  /** Turns the view with the look stick; call once per frame. A small push turns slowly, for aiming. */
  turn(dt: number): void {
    const { dx, dy } = this.lookStick;
    const push = Math.hypot(dx, dy);
    if (push) this.player.look(dx * push * TURN * dt, dy * push * TILT * dt);
  }

  intent(): Intent {
    const on = (...codes: string[]) => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
    const push = Math.hypot(this.moveStick.dx, this.moveStick.dy);
    return {
      right: on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft') + this.moveStick.dx,
      ahead: on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown') - this.moveStick.dy,
      up: on('KeyE', 'Space') - on('KeyQ') + this.lift,
      fast: on('ShiftLeft', 'ShiftRight') === 1 || (push > 0.95 && !this.player.flying),
    };
  }
}
