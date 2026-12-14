/** Standalone functions: their source is embedded into the bundled client. */
export function isRewindMarker(event) {
  return event?.type === "user/message"
    && typeof event.data?.id === "string" && event.data.id.startsWith("rewind-")
    && event.surfaceOp?.op === "replace";
}

export function rewindVisibleEntries(entries) {
  const list = Array.isArray(entries) ? entries : [...entries];
  const hidden = new Set();
  const ranges = [];
  const range = (start, end) => {
    if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start) ranges.push([start, end]);
  };
  for (const { event } of list) {
    if (!isRewindMarker(event)) continue;
    hidden.add(event.seq);
    range(event.surfaceOp.startSeq, event.surfaceOp.endSeq);
    for (const row of Array.isArray(event.sourceEventSeqs) ? event.sourceEventSeqs : []) {
      if (Number.isSafeInteger(row)) hidden.add(row);
      else if (Array.isArray(row) && row.length === 2) range(row[0], row[1]);
    }
    // Include the cut turn's metadata/analysis, but never earlier completed turns.
    const start = event.surfaceOp.startSeq;
    const end = event.surfaceOp.endSeq;
    let turnStart;
    let turnEnd;
    for (const entry of list) {
      const candidate = entry.event;
      if (!candidate || candidate.seq >= event.seq) continue;
      if (candidate.type === "turn/start" && candidate.seq <= start && (turnStart === undefined || candidate.seq > turnStart)) turnStart = candidate.seq;
      if (candidate.type === "turn/end" && candidate.seq >= end && (turnEnd === undefined || candidate.seq < turnEnd)) turnEnd = candidate.seq;
    }
    if (turnStart !== undefined) range(turnStart, turnEnd ?? end);
  }
  return list.filter(({ event }) => event && (event.type === "system/message"
    || (!hidden.has(event.seq) && !ranges.some(([start, end]) => event.seq >= start && event.seq <= end))));
}
