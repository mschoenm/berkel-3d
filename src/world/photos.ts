/** Photo textures from `public/textures/`, made by `tools/textures.ts`. */
import { LinearSRGBColorSpace, RepeatWrapping, SRGBColorSpace, type Texture, TextureLoader } from 'three';
import type { Pattern } from '../invented/palette.ts';
import { drawPattern } from '../invented/textures.ts';

const PHOTOS = ['bricks', 'roofTiles', 'pavers', 'tiles', 'asphalt', 'gravel', 'concrete', 'grass', 'leaves', 'planks', 'bark'] as const;

export interface SurfaceTexture { map: Texture; relief: Texture | null }
export type SurfaceTextures = (pattern: Pattern) => SurfaceTexture;

/** Loads all photos. A pattern without a photo is drawn. */
export async function loadTextures(anisotropy: number): Promise<SurfaceTextures> {
  const loader = new TextureLoader().setPath(`${import.meta.env.BASE_URL}textures/`);
  const found = new Map<Pattern, SurfaceTexture>();
  const prepare = (t: Texture) => {
    t.wrapS = t.wrapT = RepeatWrapping;
    t.anisotropy = anisotropy;
    return t;
  };
  await Promise.all(PHOTOS.map(async (name) => {
    const [map, relief] = await Promise.all([loader.loadAsync(`${name}.webp`), loader.loadAsync(`${name}-relief.webp`)]);
    map.colorSpace = SRGBColorSpace;
    relief.colorSpace = LinearSRGBColorSpace;
    found.set(name, { map: prepare(map), relief: prepare(relief) });
  }));
  return (pattern) => {
    let t = found.get(pattern);
    if (!t) found.set(pattern, (t = { map: prepare(drawPattern(pattern)), relief: null }));
    return t;
  };
}

/** The same picture at another scale, in metres per repeat. */
export function scaled(t: SurfaceTexture, along: number, up = along): SurfaceTexture {
  const size = (from: Texture) => {
    const copy = from.clone();
    copy.repeat.set(1 / along, 1 / up);
    return copy;
  };
  return { map: size(t.map), relief: t.relief && size(t.relief) };
}
