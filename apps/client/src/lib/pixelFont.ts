/**
 * A tiny hand-made 5-row bitmap font for the front page's pixel art (logo and clock digits).
 * Each glyph is a list of rows; `#` is a lit pixel. Text becomes one SVG path, so a whole word is
 * a single element no matter how many pixels it has.
 */
const GLYPHS: Record<string, readonly string[]> = {
  T: ['#####', '..#..', '..#..', '..#..', '..#..'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  C: ['.####', '#....', '#....', '#....', '.####'],
  A: ['.###.', '#...#', '#####', '#...#', '#...#'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'],
  E: ['#####', '#....', '####.', '#....', '#####'],
  X: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '.###.'],
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '.##', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '..#', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  '.': ['.', '.', '.', '.', '#'],
  ':': ['.', '#', '.', '#', '.'],
  ' ': ['..', '..', '..', '..', '..'],
};

export const PIXEL_ROWS = 5;

/** Width in pixels of `text`, with one empty column between glyphs. */
export function pixelWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += (GLYPHS[ch]?.[0]?.length ?? 0) + 1;
  return Math.max(0, w - 1);
}

/** SVG path data for `text`, top-left at (x, y), each bitmap pixel `scale` units square. */
export function pixelPath(text: string, x = 0, y = 0, scale = 1): string {
  let d = '';
  let cx = x;
  for (const ch of text) {
    const g = GLYPHS[ch];
    if (!g) continue;
    g.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '#') d += `M${cx + c * scale} ${y + r * scale}h${scale}v${scale}h${-scale}z`;
      }
    });
    cx += ((g[0]?.length ?? 0) + 1) * scale;
  }
  return d;
}
