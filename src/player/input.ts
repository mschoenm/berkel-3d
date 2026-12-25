import type { Intent, Player } from './player.ts';

const MOUSE = 0.0023;
const DRAG = 0.0045;
/** Finger travel in pixels for full speed. */
const STICK = 50;

/** Whether a touch there steers the stick: the lower left of the screen. Everywhere else a finger turns the view. */
export const inStickArea = (x: number, y: number, width: number, height: number) => x < width * 0.45 && y > height * (height > width ? 0.55 : 0.35);

export interface InputElements {
  view: HTMLCanvasElement;
  stick: HTMLElement;
  /** Shown until the first finger that turns the view. */
  lookHint: HTMLElement;
  up: HTMLElement;
  down: HTMLElement;
}

/** Keyboard, mouse and touch, combined into one intent per frame. */
export class Input {
  private keys = new Set<string>();
  private stick = { id: -1, x: 0, y: 0, dx: 0, dy: 0 };
  private drag = { id: -1, x: 0, y: 0 };
  private lift = 0;
  private player: Player;

  constructor(player: Player, el: InputElements, toggleMode: () => void) {
    this.player = player;
    const { view } = el;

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
        if (inStickArea(e.clientX, e.clientY, innerWidth, innerHeight) && this.stick.id < 0) {
          this.stick = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
          el.stick.classList.add('held', 'used');
          el.stick.style.left = `${e.clientX}px`;
          el.stick.style.top = `${e.clientY}px`;
          this.showStick(el.stick);
        } else if (this.drag.id < 0) {
          this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
          el.lookHint.hidden = true;
        }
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
      } else if (e.pointerId === this.stick.id) {
        const [dx, dy] = [e.clientX - this.stick.x, e.clientY - this.stick.y];
        const reach = Math.max(STICK, Math.hypot(dx, dy));
        this.stick.dx = dx / reach;
        this.stick.dy = dy / reach;
        this.showStick(el.stick);
      } else if (e.pointerId === this.drag.id) {
        player.look((e.clientX - this.drag.x) * DRAG, (e.clientY - this.drag.y) * DRAG);
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
      }
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId === this.stick.id) {
        this.stick = { id: -1, x: 0, y: 0, dx: 0, dy: 0 };
        // Back to its resting place in the corner.
        el.stick.classList.remove('held');
        el.stick.style.left = el.stick.style.top = '';
        this.showStick(el.stick);
      }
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

  private showStick(el: HTMLElement): void {
    (el.firstElementChild as HTMLElement).style.transform = `translate(${this.stick.dx * 34}px, ${this.stick.dy * 34}px)`;
  }

  intent(): Intent {
    const on = (...codes: string[]) => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
    const push = Math.hypot(this.stick.dx, this.stick.dy);
    return {
      right: on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft') + this.stick.dx,
      ahead: on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown') - this.stick.dy,
      up: on('KeyE', 'Space') - on('KeyQ') + this.lift,
      fast: on('ShiftLeft', 'ShiftRight') === 1 || (push > 0.95 && !this.player.flying),
    };
  }
}
