// Portable Mermaid styles written by the Lanes control and their theme variants.
export const LANE_BACKGROUNDS = {
  Slate: ['#edf1f5', '#59636e', '#273342', '#a3b7cc'],
  Blue: ['#e3f0ff', '#326797', '#162e4b', '#8dbaf0'],
  Green: ['#e4f3e9', '#366c4c', '#163529', '#8ec5a3'],
  Amber: ['#fff1d2', '#865b12', '#3c2b14', '#e1ba72'],
  Violet: ['#f1e5fa', '#744694', '#38264a', '#c6a4e4'],
} as const;

export type LaneBackground = keyof typeof LANE_BACKGROUNDS;

export const canStyleLane = (id: string) => /^[A-Za-z0-9_][\w-]*$/.test(id);

export function laneStyle(id: string, preset: LaneBackground, offset = 0): string {
  const colors = LANE_BACKGROUNDS[preset];
  return `style ${id} fill:${colors[offset]},stroke:${colors[offset + 1]}`;
}

export function readLaneStyle(text: string): { id: string; preset: LaneBackground } | undefined {
  const line = text.trim();
  const id = /^style ([\w-]+) /.exec(line)?.[1];
  if (!id) return;
  for (const preset of Object.keys(LANE_BACKGROUNDS) as LaneBackground[]) {
    if (line === laneStyle(id, preset)) return { id, preset };
  }
}
