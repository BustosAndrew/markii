// Seconds on the SVG's clock. A chapter button seeks to the illustrated result.
export const duration = 12;
export const cues = {
  live: 1.15,
  humanPaid: 4.1,
  match: 6.5,
  agentPaid: 7.85,
  firstOrder: 5.12,
  secondOrder: 8.87,
};

export const chapters = [
  { label: "Publish", start: 0, still: 1.9, cues: [cues.live] },
  { label: "Human buyer", start: 2.5, still: 4.65, cues: [cues.humanPaid] },
  { label: "AI buyer", start: 5.25, still: 8.25, cues: [cues.match, cues.agentPaid] },
  { label: "Orders", start: 8.5, still: 10.7, cues: [cues.firstOrder, cues.secondOrder] },
];

export function storyFrame(seconds: number) {
  const t = seconds % duration;
  const step = chapters.findLastIndex(({ start }) => t >= start);
  const { start, cues } = chapters[step];
  const end = chapters[step + 1]?.start ?? duration;
  return {
    step,
    cue: cues.filter((at) => t >= at).length,
    progress: (t - start) / (end - start),
  };
}
