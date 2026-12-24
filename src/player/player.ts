import type { TriangleIndex } from './triangles.ts';

export const EYE = 1.7;
/** Highest kerb or step to walk up, and highest edge to walk down. */
const STEP_UP = 0.45;
const STEP_DOWN = 0.9;
const BODY = 0.35;
const FLY_CLEARANCE = 0.8;
const WALK_SPEED = 2.2;
const RUN = 3.2;
const FLY_SPEED = 14;
const FLY_FAST = 4;
const MAX_HEIGHT = 350;

export interface Solids {
  /** Everything one can stand on. */
  floor: TriangleIndex;
  /** Undersides of bridges and tunnel ceilings. */
  ceiling: TriangleIndex;
  water: TriangleIndex;
  buildings: TriangleIndex;
  /** Fences, cars, trunks and posts; these stop walkers only. */
  objects: TriangleIndex;
  /** Half the side of the modelled square. */
  half: number;
}

export interface Intent {
  /** -1..1 to the right, ahead, and up. */
  right: number;
  ahead: number;
  up: number;
  fast: boolean;
}

/** The visitor: eye position, view direction, and what stops them. */
export class Player {
  x = 0;
  y = 0;
  z = 0;
  /** Radians; 0 looks north, positive turns left. */
  yaw = 0;
  pitch = 0;
  flying = true;
  private solids: Solids;

  constructor(solids: Solids) {
    this.solids = solids;
  }

  /** Half the side of the square that can be visited. */
  get reach(): number {
    return this.solids.half;
  }

  place(x: number, y: number, z: number): void {
    this.x = x; this.y = y; this.z = z;
  }

  look(dx: number, dy: number): void {
    this.yaw = (this.yaw - dx) % (Math.PI * 2);
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy));
  }

  /** Highest floor that can be stepped on from the given foot height. */
  private floorAt(x: number, z: number, reach: number): number {
    let best = -Infinity;
    for (const h of this.solids.floor.heightsAt(x, z)) if (h <= reach && h > best) best = h;
    return best;
  }

  private inBuilding(x: number, z: number, y: number): boolean {
    return this.solids.buildings.heightsAt(x, z).some((h) => h > y);
  }

  /** Switches mode. Landing over water or a building finds the nearest free spot. */
  setFlying(flying: boolean): void {
    if (flying === this.flying) return;
    this.flying = flying;
    if (flying) return;
    for (let r = 0; r < this.solids.half * 2; r += 1) {
      const n = Math.max(1, Math.round(r * 4));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const x = this.x + Math.sin(a) * r;
        const z = this.z + Math.cos(a) * r;
        const limit = this.solids.half - 1;
        if (Math.abs(x) > limit || Math.abs(z) > limit) continue;
        const floor = this.floorAt(x, z, this.y);
        if (floor === -Infinity || this.inBuilding(x, z, floor) || this.blocked(x, z, floor)) continue;
        const spot = { x, y: floor + 1, z };
        if (this.solids.buildings.pushOut(spot, BODY, true) || this.solids.objects.pushOut(spot, BODY, true)) continue;
        this.x = x; this.z = z; this.y = floor + EYE;
        return;
      }
    }
    this.flying = true;
  }

  /** How many sides of the body would hang over water, a wall or a drop. */
  private blocked(x: number, z: number, feet: number): number {
    let n = 0;
    for (const [dx, dz] of [[BODY, 0], [-BODY, 0], [0, BODY], [0, -BODY]]) {
      if (this.floorAt(x + dx, z + dz, feet + STEP_UP) < feet - STEP_DOWN) n++;
    }
    return n;
  }

  update(intent: Intent, dt: number): void {
    const length = Math.max(1, Math.hypot(intent.right, intent.ahead));
    const right = intent.right / length;
    const ahead = intent.ahead / length;
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    if (this.flying) {
      const speed = FLY_SPEED * (intent.fast ? FLY_FAST : 1) * dt;
      const flat = Math.cos(this.pitch);
      this.fly((right * cos - ahead * flat * sin) * speed, (ahead * Math.sin(this.pitch) + intent.up) * speed, (-right * sin - ahead * flat * cos) * speed);
    } else {
      const speed = WALK_SPEED * (intent.fast ? RUN : 1) * dt;
      this.walk((right * cos - ahead * sin) * speed, (-right * sin - ahead * cos) * speed, dt);
    }
  }

  private walk(dx: number, dz: number, dt: number): void {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.15));
    let feet = this.floorAt(this.x, this.z, this.y - EYE + STEP_UP);
    if (feet === -Infinity) feet = this.y - EYE;
    for (let s = 0; s < steps; s++) {
      for (const [mx, mz] of [[dx, dz], [dx, 0], [0, dz]]) {
        if (!mx && !mz) continue;
        const next = this.stand(this.x + mx / steps, this.z + mz / steps, feet);
        if (!next) continue;
        this.x = next.x; this.z = next.z; feet = next.feet;
        break;
      }
    }
    // Steps and kerbs are taken smoothly.
    const target = feet + EYE;
    this.y += (target - this.y) * (1 - Math.exp(-dt * 14));
    if (this.y < target - STEP_UP) this.y = target - STEP_UP;
  }

  private stand(x: number, z: number, feet: number): { x: number; z: number; feet: number } | null {
    const limit = this.solids.half - 0.5;
    const spot = { x, y: 0, z };
    for (const height of [0.55, 1.1, 1.6]) {
      spot.y = feet + height;
      this.solids.objects.pushOut(spot, BODY, true);
      this.solids.buildings.pushOut(spot, BODY, true);
    }
    if (Math.abs(spot.x) > limit || Math.abs(spot.z) > limit) return null;
    const floor = this.floorAt(spot.x, spot.z, feet + STEP_UP);
    if (floor < feet - STEP_DOWN) return null;
    if (this.blocked(spot.x, spot.z, floor) > this.blocked(this.x, this.z, feet)) return null;
    return { x: spot.x, z: spot.z, feet: floor };
  }

  private fly(dx: number, dy: number, dz: number): void {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / 0.3));
    const limit = this.solids.half * 1.5;
    for (let s = 0; s < steps; s++) {
      for (const [mx, mz] of [[dx, dz], [dx, 0], [0, dz], [0, 0]]) {
        const spot = {
          x: Math.max(-limit, Math.min(limit, this.x + mx / steps)),
          y: Math.min(MAX_HEIGHT, this.y + dy / steps),
          z: Math.max(-limit, Math.min(limit, this.z + mz / steps)),
        };
        this.solids.buildings.pushOut(spot, BODY + 0.15);
        const levels = [...this.solids.floor.heightsAt(spot.x, spot.z), ...this.solids.water.heightsAt(spot.x, spot.z)];
        if (levels.length) {
          const below = Math.max(...levels.filter((h) => h <= this.y));
          const above = Math.min(...levels.filter((h) => h > this.y));
          if (below === -Infinity) continue; // the side of a bank or quay
          const roof = Math.min(above - 0.6, ...this.solids.ceiling.heightsAt(spot.x, spot.z).filter((h) => h > this.y).map((h) => h - 0.35));
          spot.y = Math.min(Math.max(spot.y, below + FLY_CLEARANCE), roof);
          if (spot.y < below + 0.3) continue;
        } else if (Math.abs(spot.x) > this.solids.half || Math.abs(spot.z) > this.solids.half) {
          spot.y = Math.max(spot.y, FLY_CLEARANCE);
        }
        this.x = spot.x; this.y = spot.y; this.z = spot.z;
        break;
      }
    }
  }
}
