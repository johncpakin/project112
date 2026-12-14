// One entry per playable trail. Draw it through any placed stops, retaining
// the original lead-to notes without painting duplicate arrows on top.
export function mapEdges({ edges, nodes }, bySlug) {
  const placed = new Set(nodes.map(n => n.slug));
  const routeLinks = new Map();
  const segments = [];
  for (const e of edges) {
    if (e.type !== 'trail') continue;
    const via = bySlug.get(e.slug)?.fields?.via;
    const stops = Array.isArray(via) ? via.filter(s => placed.has(s)) : [];
    const path = [e.from, ...stops, e.to];
    for (let i = 1; i < path.length; i++) {
      const segment = { ...e, from: path[i - 1], to: path[i] };
      segments.push(segment);
      routeLinks.set(segment.from + '/' + segment.to, segment);
    }
  }
  for (const e of edges) {
    if (e.type === 'trail') continue;
    const match = e.relation === 'leads-to' && routeLinks.get(e.from + '/' + e.to);
    if (match) match.note = e.note;
    else segments.push(e);
  }
  return segments;
}
