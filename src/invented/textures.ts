/** INVENTED: draws the repeating surface patterns. See palette.ts. */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import type { Pattern } from './palette.ts';
import { random } from './random.ts';

const SIZE = 512;

/** Light grey patterns; the material colour tints them. */
export function drawPattern(pattern: Pattern): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d')!;
  const rnd = random(pattern.length * 7919 + pattern.charCodeAt(0));
  const grey = (v: number) => `rgb(${v},${v},${v})`;
  g.fillStyle = grey(228);
  g.fillRect(0, 0, SIZE, SIZE);

  /** Draws at all wrapped places, so the texture repeats without a seam. */
  const blob = (x: number, y: number, r: number, style: string) => {
    g.fillStyle = style;
    for (const dx of [-SIZE, 0, SIZE]) {
      for (const dy of [-SIZE, 0, SIZE]) {
        if (x + dx < -r || x + dx > SIZE + r || y + dy < -r || y + dy > SIZE + r) continue;
        g.beginPath();
        g.arc(x + dx, y + dy, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  };
  const bricks = (w: number, h: number, joint: number, spread: number, shift: boolean) => {
    g.fillStyle = grey(165);
    g.fillRect(0, 0, SIZE, SIZE);
    for (let j = 0; j * h < SIZE; j++) {
      const offset = shift && j % 2 ? -w / 2 : 0;
      const first = grey(228 + (rnd() - 0.5) * spread);
      for (let i = 0; i * w + offset < SIZE; i++) {
        const wraps = offset < 0 && (i === 0 || (i + 1) * w + offset > SIZE);
        g.fillStyle = wraps ? first : grey(228 + (rnd() - 0.5) * spread);
        g.fillRect(i * w + offset + joint / 2, j * h + joint / 2, w - joint, h - joint);
      }
    }
  };

  if (pattern === 'pavers') bricks(64, 32, 3, 46, true);
  else if (pattern === 'tiles') bricks(64, 64, 2.5, 26, true);
  else if (pattern === 'slabs') bricks(256, 256, 2, 14, false);
  else if (pattern === 'grid') {
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) blob(i * 64 + 32, j * 64 + 32, 20, grey(170));
  }
  if (pattern === 'bricks') bricks(128, 32, 5, 40, true);
  else if (pattern === 'panels') {
    for (let i = 0; i < 16; i++) {
      g.fillStyle = grey(i % 2 ? 214 : 234);
      g.fillRect(i * 32, 0, 32, SIZE);
    }
  } else if (pattern === 'planks') {
    for (let i = 0; i < 12; i++) {
      const x = (i * SIZE) / 12;
      g.fillStyle = grey(205 + rnd() * 40);
      g.fillRect(x, 0, SIZE / 12, SIZE);
      g.fillStyle = grey(120);
      g.fillRect(x, 0, 3, SIZE);
    }
  } else if (pattern === 'roofTiles') {
    // Rounded pans: light on the crown, dark where the next row overlaps.
    for (let j = 0; j < 8; j++) {
      for (let i = 0; i < 8; i++) {
        const v = 215 + rnd() * 25;
        const shade = g.createLinearGradient(i * 64, 0, i * 64 + 64, 0);
        shade.addColorStop(0, grey(v * 0.72));
        shade.addColorStop(0.45, grey(v));
        shade.addColorStop(1, grey(v * 0.8));
        g.fillStyle = shade;
        g.fillRect(i * 64, j * 64, 64, 64);
      }
      g.fillStyle = 'rgba(40,40,40,0.55)';
      g.fillRect(0, j * 64, SIZE, 7);
    }
  }
  if (pattern === 'grass' || pattern === 'leaves') {
    const n = pattern === 'grass' ? 9000 : 2600;
    const r = pattern === 'grass' ? 2.4 : 7;
    for (let i = 0; i < n; i++) blob(rnd() * SIZE, rnd() * SIZE, r * (0.5 + rnd()), `rgba(${rnd() < 0.5 ? '255,255,235' : '105,115,85'},0.22)`);
  } else if (pattern !== 'plain') {
    for (let i = 0; i < 7000; i++) blob(rnd() * SIZE, rnd() * SIZE, 0.7 + rnd() * 0.9, `rgba(${rnd() < 0.5 ? '255,255,255' : '90,90,90'},0.16)`);
  }

  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** A twig full of leaves on a transparent background. */
export function drawLeaves(): CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const rnd = random(4711);
  // Transparent pixels keep a leaf-like colour, or edges turn dark when scaled.
  g.fillStyle = 'rgba(200,205,190,0.004)';
  g.fillRect(0, 0, size, size);
  // Lower leaves are drawn first and lie in the shade of the others.
  const count = 620;
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2;
    const d = Math.sqrt(rnd()) * 226 * (0.82 + 0.18 * Math.sin(a * 5 + 1));
    const v = 105 + (i / count) * 95 + rnd() * 55;
    const l = 13 + rnd() * 7;
    g.save();
    g.translate(size / 2 + Math.cos(a) * d, size / 2 + Math.sin(a) * d);
    g.rotate(rnd() * Math.PI * 2);
    const half = (shade: number, side: number) => {
      g.fillStyle = `rgb(${v * shade},${v * shade},${v * shade * 0.88})`;
      g.beginPath();
      g.moveTo(-l, 0);
      g.quadraticCurveTo(-l * 0.2, side * l * 0.95, l, 0);
      g.fill();
    };
    half(1, 1);
    half(0.84, -1);
    g.restore();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
