const DIRECTIONS = [
  { x: 1, z: 0, cost: 1 },
  { x: -1, z: 0, cost: 1 },
  { x: 0, z: 1, cost: 1 },
  { x: 0, z: -1, cost: 1 },
  { x: 1, z: 1, cost: Math.SQRT2 },
  { x: 1, z: -1, cost: Math.SQRT2 },
  { x: -1, z: 1, cost: Math.SQRT2 },
  { x: -1, z: -1, cost: Math.SQRT2 }
];

const keyFor = (x, z) => `${x},${z}`;

function pushHeap(heap, node) {
  let index = heap.push(node) - 1;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (heap[parent].f <= node.f) break;
    heap[index] = heap[parent];
    index = parent;
  }
  heap[index] = node;
}

function popHeap(heap) {
  const first = heap[0];
  const tail = heap.pop();
  if (heap.length && tail) {
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      if (left >= heap.length) break;
      const child = right < heap.length && heap[right].f < heap[left].f ? right : left;
      if (heap[child].f >= tail.f) break;
      heap[index] = heap[child];
      index = child;
    }
    heap[index] = tail;
  }
  return first;
}

/** Find a smoothed grid route using the same blocker as gameplay movement. */
export function findWalkablePath(world, start, goal, options = {}) {
  if (!world || typeof world.blocked !== 'function' || !start || !goal) return [];

  const step = Math.max(0.5, Number(options.step) || 1);
  const feet = Number.isFinite(options.feet) ? options.feet : (world.groundHeight || 0);
  const radius = Number.isFinite(options.radius) ? options.radius : 0.45;
  const height = Number.isFinite(options.height) ? options.height : 1.8;
  const isOpen = (gx, gz) => !world.blocked(gx * step, gz * step, feet, radius, height);

  function nearestOpen(point) {
    const originX = Math.round(point.x / step);
    const originZ = Math.round(point.z / step);
    for (let ring = 0; ring <= 6; ring++) {
      const candidates = [];
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dz = -ring; dz <= ring; dz++) {
          if (ring > 0 && Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const x = originX + dx;
          const z = originZ + dz;
          if (isOpen(x, z)) {
            const wx = x * step - point.x;
            const wz = z * step - point.z;
            candidates.push({ x, z, distance: wx * wx + wz * wz });
          }
        }
      }
      if (candidates.length) {
        candidates.sort((a, b) => a.distance - b.distance);
        return candidates[0];
      }
    }
    return null;
  }

  const startCell = nearestOpen(start);
  const goalCell = nearestOpen(goal);
  if (!startCell || !goalCell) return [];

  const startKey = keyFor(startCell.x, startCell.z);
  const goalKey = keyFor(goalCell.x, goalCell.z);
  const positions = new Map([[startKey, startCell]]);
  const cameFrom = new Map();
  const scores = new Map([[startKey, 0]]);
  const closed = new Set();
  const heuristic = (x, z) => Math.hypot(goalCell.x - x, goalCell.z - z);
  const open = [];
  pushHeap(open, { ...startCell, key: startKey, g: 0, f: heuristic(startCell.x, startCell.z) });
  let reached = startKey === goalKey;
  let visited = 0;

  while (open.length && !reached && visited < 20000) {
    const current = popHeap(open);
    if (closed.has(current.key)) continue;
    closed.add(current.key);
    visited++;

    for (const direction of DIRECTIONS) {
      const x = current.x + direction.x;
      const z = current.z + direction.z;
      const key = keyFor(x, z);
      if (closed.has(key) || !isOpen(x, z)) continue;
      if (direction.x && direction.z &&
          (!isOpen(current.x + direction.x, current.z) || !isOpen(current.x, current.z + direction.z))) continue;

      const g = current.g + direction.cost;
      if (g >= (scores.get(key) ?? Infinity)) continue;
      cameFrom.set(key, current.key);
      positions.set(key, { x, z });
      scores.set(key, g);
      pushHeap(open, { x, z, key, g, f: g + heuristic(x, z) });
      if (key === goalKey) { reached = true; break; }
    }
  }
  if (!reached) return [];

  const cells = [];
  for (let key = goalKey; key !== startKey; key = cameFrom.get(key)) {
    const cell = positions.get(key);
    if (!cell) return [];
    cells.push({ x: cell.x * step, y: feet, z: cell.z * step });
  }
  cells.reverse();
  if (!cells.length) cells.push({ x: goalCell.x * step, y: feet, z: goalCell.z * step });

  const lineIsClear = (from, to) => {
    const distance = Math.hypot(to.x - from.x, to.z - from.z);
    const samples = Math.max(1, Math.ceil(distance / 0.4));
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      if (world.blocked(
        from.x + (to.x - from.x) * t,
        from.z + (to.z - from.z) * t,
        feet,
        radius,
        height
      )) return false;
    }
    return true;
  };

  const smoothed = [];
  let anchor = { x: start.x, z: start.z };
  for (let index = 0; index < cells.length;) {
    let furthest = index;
    for (let candidate = cells.length - 1; candidate > index; candidate--) {
      if (lineIsClear(anchor, cells[candidate])) { furthest = candidate; break; }
    }
    smoothed.push(cells[furthest]);
    anchor = cells[furthest];
    index = furthest + 1;
  }
  return smoothed;
}
