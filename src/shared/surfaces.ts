/** Kinds of surface in the ground mesh, derived from BGT attributes. */
export const SURFACE_KINDS = [
  'asphalt', 'cycleway', 'pavers', 'tiles', 'concrete', 'semiPaved', 'synthetic',
  'grass', 'planting', 'shrubs', 'woodland', 'bank', 'sand', 'soil', 'yard',
  'ballast', 'rail', 'building', 'wall', 'timber', 'water', 'outside',
] as const;

export type SurfaceKind = (typeof SURFACE_KINDS)[number];
