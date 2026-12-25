// Układ drzewa: bloki z konturem każdego pokolenia, scalane tak, by kafelki się nie nakładały.
const TILE_W = 212, TILE_H = 84, ROW_H = 158, GAP = 22, COUPLE_GAP = 10;

class Block {
  constructor() { this.items = []; this.left = new Map(); this.right = new Map(); }
  add(item) {
    this.items.push(item);
    const g = item.gen;
    this.left.set(g, Math.min(this.left.get(g) ?? Infinity, item.x));
    this.right.set(g, Math.max(this.right.get(g) ?? -Infinity, item.x + TILE_W));
  }
  shift(dx) {
    for (const it of this.items) it.x += dx;
    for (const m of [this.left, this.right]) for (const [g, v] of m) m.set(g, v + dx);
  }
  absorb(other) {
    this.items.push(...other.items);
    for (const [g, v] of other.left) this.left.set(g, Math.min(this.left.get(g) ?? Infinity, v));
    for (const [g, v] of other.right) this.right.set(g, Math.max(this.right.get(g) ?? -Infinity, v));
  }
}

function clearance(a, b, gap) {
  let dx = -Infinity;
  for (const [g, right] of a.right) if (b.left.has(g)) dx = Math.max(dx, right + gap - b.left.get(g));
  return dx;
}

function joinAll(blocks, gap) {
  const out = new Block();
  for (const b of blocks) {
    const dx = clearance(out, b, gap);
    if (dx !== -Infinity) b.shift(dx);
    out.absorb(b);
  }
  return out;
}

function buildLayout(people, marriages, focusId) {
  const byId = new Map(people.map(p => [p.id, p]));
  const partnersOf = new Map();
  for (const m of marriages) {
    for (const [a, b] of [[m.a_id, m.b_id], [m.b_id, m.a_id]]) {
      if (!partnersOf.has(a)) partnersOf.set(a, []);
      partnersOf.get(a).push(b);
    }
  }
  const childrenOf = new Map();
  for (const p of people) for (const parent of [p.father_id, p.mother_id]) {
    if (parent) {
      if (!childrenOf.has(parent)) childrenOf.set(parent, []);
      childrenOf.get(parent).push(p);
    }
  }
  const byBirth = (a, b) => (a.birth_year ?? 9999) - (b.birth_year ?? 9999) || a.id - b.id;
  const edges = [];
  const expanded = new Set();
  const tile = (pid, gen, via) => ({ pid, gen, x: 0, y: gen * ROW_H, via });
  const lineage = new Set();
  const walk = id => {
    if (!byId.has(id) || lineage.has(id)) return;
    lineage.add(id);
    walk(byId.get(id).father_id);
    walk(byId.get(id).mother_id);
  };
  walk(focusId);

  function descBlock(pid, gen, via) {
    const me = tile(pid, gen, via);
    const block = new Block();
    block.add(me);
    if (expanded.has(pid) || (lineage.has(pid) && pid !== focusId)) return { block, me };
    expanded.add(pid);
    const partners = (partnersOf.get(pid) || []).filter(x => byId.has(x));
    const tiles = [me];
    partners.forEach((partner, i) => {
      const t = tile(partner, gen, `${via} → partner`);
      t.x = (i + 1) * (TILE_W + COUPLE_GAP);
      block.add(t);
      tiles.push(t);
      edges.push({ kind: 'couple', a: me, b: t });
      expanded.add(`p${partner}`);
    });
    const kids = [...(childrenOf.get(pid) || [])].sort(byBirth);
    if (!kids.length) return { block, me };
    const childBlocks = kids.map(kid => {
      const otherId = kid.father_id === pid ? kid.mother_id : kid.father_id;
      const parentTiles = [me, ...tiles.filter(t => t.pid === otherId && t !== me)];
      const sub = descBlock(kid.id, gen + 1, `${via} → dziecko`);
      edges.push({ kind: 'child', parents: parentTiles, child: sub.me });
      return sub.block;
    });
    const below = joinAll(childBlocks, GAP);
    const rowMid = (block.left.get(gen) + block.right.get(gen)) / 2;
    const kidsMid = (below.left.get(gen + 1) + below.right.get(gen + 1)) / 2;
    below.shift(rowMid - kidsMid);
    block.absorb(below);
    return { block, me };
  }

  function ancBlock(pid, gen, side, via, coParent, path) {
    const p = byId.get(pid);
    const low = [];
    let me;
    const siblingKey = `s${p.father_id}-${p.mother_id}`;
    const firstVisit = !expanded.has(siblingKey);
    const siblings = firstVisit
      ? [...new Set([p.father_id, p.mother_id].filter(Boolean).flatMap(x => childrenOf.get(x) || []))]
          .filter(s => s.id !== pid).sort(byBirth)
      : [];
    expanded.add(siblingKey);

    const own = new Block();
    if (gen === 0) {
      const sub = descBlock(pid, gen, via);
      me = sub.me;
      own.absorb(sub.block);
    } else {
      me = tile(pid, gen, via);
      own.add(me);
      const extra = (partnersOf.get(pid) || []).filter(x => x !== coParent && byId.has(x));
      extra.forEach((partner, i) => {
        if (expanded.has(`a${pid}-${partner}`)) return;
        expanded.add(`a${pid}-${partner}`);
        const t = tile(partner, gen, `${via} → partner`);
        t.x = (side === 'L' ? -1 : 1) * (i + 1) * (TILE_W + COUPLE_GAP);
        own.add(t);
        edges.push({ kind: 'couple', a: me, b: t });
      });
    }

    const sibBlocks = siblings.map(s => {
      const sub = descBlock(s.id, gen, `${via} → rodzeństwo`);
      s._tile = sub.me;
      return { person: s, block: sub.block };
    });
    if (gen === 0) {
      const ordered = [...sibBlocks, { person: p, block: own }].sort((a, b) => byBirth(a.person, b.person));
      low.push(...ordered.map(x => x.block));
    } else if (side === 'L') low.push(...sibBlocks.map(x => x.block), own);
    else low.push(own, ...sibBlocks.map(x => x.block));
    const lowBlock = joinAll(low, GAP);

    const seen = new Set(path).add(pid);
    const parentOk = id => id && byId.has(id) && !seen.has(id);
    const fa = parentOk(p.father_id) ? ancBlock(p.father_id, gen - 1, 'L', `${via} → ojciec`, p.mother_id, seen) : null;
    const mo = parentOk(p.mother_id) ? ancBlock(p.mother_id, gen - 1, 'R', `${via} → matka`, p.father_id, seen) : null;

    const left = fa ? fa.block : null, right = mo ? mo.block : null;
    if (left) { const dx = clearance(left, lowBlock, GAP); if (dx !== -Infinity) lowBlock.shift(dx); }
    if (right) {
      const before = new Block();
      if (left) before.absorb(left);
      before.absorb(lowBlock);
      const dx = clearance(before, right, GAP);
      if (dx !== -Infinity) right.shift(dx);
      if (left && !Number.isFinite(dx)) right.shift(left.right.get(gen - 1) + COUPLE_GAP - right.left.get(gen - 1));
    }
    const parents = [fa && fa.me, mo && mo.me].filter(Boolean);
    if (parents.length) {
      const target = (Math.min(...parents.map(t => t.x)) + Math.max(...parents.map(t => t.x)) + TILE_W) / 2;
      const current = (lowBlock.left.get(gen) + lowBlock.right.get(gen)) / 2;
      let dx = target - current;
      if (left) { const c = clearance(left, lowBlock, GAP); if (c !== -Infinity) dx = Math.max(dx, c); }
      if (right) { const c = clearance(lowBlock, right, GAP); if (c !== -Infinity) dx = Math.min(dx, -c); }
      lowBlock.shift(dx);
      if (parents.length === 2) edges.push({ kind: 'couple', a: parents[0], b: parents[1] });
      edges.push({ kind: 'child', parents, child: me });
      for (const s of sibBlocks) {
        const own = parents.filter(t => t.pid === s.person.father_id || t.pid === s.person.mother_id);
        if (own.length) edges.push({ kind: 'child', parents: own, child: s.person._tile });
      }
    }
    const block = new Block();
    if (left) block.absorb(left);
    block.absorb(lowBlock);
    if (right) block.absorb(right);
    return { block, me };
  }

  const { block } = ancBlock(focusId, 0, 'L', 'osoba wybrana', null, new Set());
  return { items: block.items, edges };
}
