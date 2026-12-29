import assert from "node:assert/strict";
import { test } from "node:test";
import * as R from "../src/rules.ts";

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}
const seats = (n: number) =>
  Array.from({ length: n }, (_, seat) => ({ seat, bot: true }));
const start = () => {
  const g = R.newGame(seats(3), rng(1));
  g.current = 0;
  return g;
};

test("loot lands on the sandbar and names the rivals holding a match", () => {
  const g = start();
  g.pool[0] = 2;
  g.players[1].sandbar[2] = 3;
  assert.deepEqual(R.dig(g, 0), { type: "loot", kind: 2, rivals: [1], swept: 0 });
  assert.equal(R.pinch(g, 1, 2), 3);
  assert.equal(g.players[0].sandbar[2], 4);
  assert.equal(g.players[1].sandbar[2], 0);
});

test("the second wave washes away the sandbar but not the burrow", () => {
  const g = start();
  g.players[0].sandbar[4] = 2;
  g.players[0].burrow[5] = 1;
  g.pool[0] = g.pool[1] = R.WAVE;
  assert.deepEqual(R.dig(g, 0), { type: "wave", bust: false });
  assert.equal(R.lootValue(g.players[0].sandbar), 6);
  assert.deepEqual(R.dig(g, 1), { type: "wave", bust: true });
  assert.equal(R.lootValue(g.players[0].sandbar), 0);
  assert.equal(R.score(g.players[0]), 3);
});

test("washed-away loot waits on the tideline for the next match", () => {
  const g = start();
  g.players[0].sandbar[4] = 3;
  g.pool[0] = g.pool[1] = R.WAVE;
  R.dig(g, 0);
  R.dig(g, 1);
  assert.equal(g.tideline[4], 3);
  R.endTurn(g);
  g.pool[0] = 4;
  R.dig(g, 0);
  assert.equal(g.players[1].sandbar[4], 4);
  assert.equal(g.tideline[4], 0);
});

test("loot stays exposed until its owner's next turn, then is buried", () => {
  const g = start();
  g.players[0].sandbar[0] = 2;
  R.endTurn(g);
  R.endTurn(g);
  assert.equal(g.players[0].sandbar[0], 2);
  R.endTurn(g);
  assert.equal(g.players[0].sandbar[0], 0);
  assert.equal(g.players[0].burrow[0], 2);
});

test("each complete set scores the bonus", () => {
  const p = { seat: 0, bot: false, sandbar: [], burrow: [2, 2, 2, 2, 2, 3] };
  assert.equal(R.score(p), 24 + 3 + 2 * R.SET_BONUS);
});

test("an empty hole cannot be dug", () => {
  const g = start();
  g.pool[0] = null;
  assert.equal(R.dig(g, 0), null);
  assert.equal(g.digs, 0);
});

test("bot games always finish and never create or duplicate loot", () => {
  let turns = 0;
  const total = R.KINDS.reduce((s, k) => s + k.copies, 0);
  for (let seed = 1; seed <= 300; seed++) {
    const g = R.newGame(seats(2 + (seed % 3)), rng(seed));
    let steps = 0;
    while (!g.over) {
      assert.ok(++steps < 1000, "game did not end");
      const wants = !R.poolEmpty(g) && R.botWantsToDig(g);
      const r = wants ? R.dig(g, g.pool.findIndex((t) => t !== null)) : null;
      if (r?.type === "loot") r.rivals.forEach((i) => R.pinch(g, i, r.kind));
      if (!r || (r.type === "wave" && r.bust) || R.poolEmpty(g)) {
        R.endTurn(g);
        turns++;
      }
    }
    const kept = g.players.flatMap((p) => p.burrow).reduce((a, b) => a + b, 0);
    const lost = g.tideline.reduce((a, b) => a + b, 0);
    assert.equal(kept + lost, total);
    assert.ok(g.players.every((p) => R.lootValue(p.sandbar) === 0));
  }
  console.log(`average turns per game: ${(turns / 300).toFixed(1)}`);
});
