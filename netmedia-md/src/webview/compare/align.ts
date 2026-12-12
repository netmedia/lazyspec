// Align equal blocks in display order, then pair replacements inside the gaps.
export interface Pair {
  original?: number;
  modified?: number;
  kind: 'equal' | 'changed' | 'deleted' | 'added';
}

const MAX_MATRIX_CELLS = 1_000_000;
const LOOKAHEAD = 48;

export function align(original: string[], modified: string[]): Pair[] {
  const rows: Pair[] = [];
  let left = 0, right = 0;
  const match = () => rows.push({ original: left++, modified: right++, kind: 'equal' });
  const gap = (toLeft: number, toRight: number) => {
    while (left < toLeft && right < toRight) rows.push({ original: left++, modified: right++, kind: 'changed' });
    while (left < toLeft) rows.push({ original: left++, kind: 'deleted' });
    while (right < toRight) rows.push({ modified: right++, kind: 'added' });
  };

  while (left < original.length && right < modified.length && original[left] === modified[right]) match();
  let endLeft = original.length, endRight = modified.length;
  while (endLeft > left && endRight > right && original[endLeft - 1] === modified[endRight - 1]) {
    endLeft--;
    endRight--;
  }

  const width = endRight - right + 1, height = endLeft - left + 1;
  if (width * height <= MAX_MATRIX_CELLS) {
    const counts = new Uint32Array(width * height);
    const startLeft = left, startRight = right;
    for (let x = height - 2; x >= 0; x--) {
      for (let y = width - 2; y >= 0; y--) {
        const at = x * width + y;
        counts[at] = original[startLeft + x] === modified[startRight + y]
          ? 1 + counts[at + width + 1]
          : Math.max(counts[at + width], counts[at + 1]);
      }
    }
    let x = 0, y = 0;
    while (x < height - 1 && y < width - 1) {
      if (original[startLeft + x] === modified[startRight + y]) {
        gap(startLeft + x++, startRight + y++);
        match();
      } else if (counts[(x + 1) * width + y] >= counts[x * width + y + 1]) x++;
      else y++;
    }
  } else {
    // Bound work on large pages. Look for the next nearby anchor on either side.
    while (left < endLeft && right < endRight) {
      if (original[left] === modified[right]) { match(); continue; }
      let x = left + 1, y = right + 1;
      while (x < Math.min(endLeft, left + LOOKAHEAD) && original[x] !== modified[right]) x++;
      while (y < Math.min(endRight, right + LOOKAHEAD) && modified[y] !== original[left]) y++;
      const foundLeft = x < Math.min(endLeft, left + LOOKAHEAD);
      const foundRight = y < Math.min(endRight, right + LOOKAHEAD);
      if (foundLeft && (!foundRight || x - left <= y - right)) gap(x, right);
      else if (foundRight) gap(left, y);
      else gap(left + 1, right + 1);
    }
  }
  gap(endLeft, endRight);
  while (left < original.length) match();
  return rows;
}
