/** INVENTED: draws the repeating surface patterns. See palette.ts. */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import type { Pattern } from './palette.ts';

const SIZE = 512;

function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
