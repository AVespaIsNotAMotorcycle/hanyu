/** Colors defined in index.css (--part-1 and on). No character has more parts. */
const PART_COLORS = 5;

/** The color of a character's nth part, in its breakdown and its strokes. */
export const partColor = (index: number) =>
  `var(--part-${(index % PART_COLORS) + 1})`;
