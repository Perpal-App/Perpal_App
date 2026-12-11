/**
 * The top edge of the sign-in sheet as a cloud: four large puffs of uneven width and height across the
 * screen, the seams between them dipping by different amounts, so it reads as a cloud and not a row of even arcs.
 * Fixed proportions (no randomness at runtime), scaled to the width, so it is the same on every visit.
 */
const PUFFS = [
  { share: 0.3, rise: 0.82 },
  { share: 0.2, rise: 0.56 },
  { share: 0.32, rise: 1 },
  { share: 0.18, rise: 0.66 },
] as const;
/** How far each seam sits above the sheet, as a share of the edge's height: deep, so each puff stands up. */
const SEAMS = [0.22, 0.1, 0.14, 0.06, 0.26] as const;

/** The edge's path at `width` × `height`, filled down to its bottom. */
export function cloudEdgePath(width: number, height: number): string {
  const total = PUFFS.reduce((sum, puff) => sum + puff.share, 0);
  let x = 0;
  let path = `M0 ${height}L0 ${height - (SEAMS[0] ?? 0) * height}`;
  PUFFS.forEach((puff, index) => {
    const chord = (puff.share / total) * width;
    const endY = height - (SEAMS[index + 1] ?? 0) * height;
    const top = height - puff.rise * height;
    // A cubic puff: up out of one seam, over its round top, down into the next.
    path += `C${(x + chord * 0.08).toFixed(1)} ${top.toFixed(1)} ${(x + chord * 0.92).toFixed(1)} ${top.toFixed(1)} ${(x + chord).toFixed(1)} ${endY.toFixed(1)}`;
    x += chord;
  });
  return `${path}L${width} ${height}Z`;
}
