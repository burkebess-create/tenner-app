// Pure rules for Tide Pinchers: no drawing, timing or input in here.

export interface Kind {
  name: string;
  value: number;
  copies: number;
  color: string;
}

export const KINDS: readonly Kind[] = [
  { name: "Starfish", value: 1, copies: 14, color: "#ff8a5c" },
  { name: "Scallop", value: 1, copies: 14, color: "#ff9fc4" },
  { name: "Sea glass", value: 2, copies: 11, color: "#5fe0b0" },
  { name: "Sand dollar", value: 2, copies: 11, color: "#f3e3b8" },
  { name: "Pearl", value: 3, copies: 8, color: "#cfd8ff" },
  { name: "Lost ring", value: 3, copies: 8, color: "#ffd24a" },
];
export const WAVE = -1;
export const WAVE_COPIES = 14;
export const WAVES_TO_BUST = 2;
export const POOL_SIZE = 10;
export const SET_BONUS = 10;

export interface Player {
  seat: number;
  bot: boolean;
  /** Loot in the open: can be pinched, or washed away on your own turn. */
  sandbar: number[];
  /** Loot that is safe for the rest of the game. */
  burrow: number[];
}

export interface Game {
  players: Player[];
  bag: number[];
  /** What is hidden under each shell; null is an empty hole. */
  pool: (number | null)[];
  /** Loot lost to the waves. The next player to dig up a match sweeps it up. */
  tideline: number[];
  current: number;
  waves: number;
  digs: number;
  over: boolean;
}

export type DigResult =
  | { type: "loot"; kind: number; rivals: number[]; swept: number }
  | { type: "wave"; bust: boolean };

const none = (): number[] => KINDS.map(() => 0);

export function newGame(
  seats: { seat: number; bot: boolean }[],
  random: () => number = Math.random,
): Game {
  const bag: number[] = Array(WAVE_COPIES).fill(WAVE);
  KINDS.forEach((k, i) => bag.push(...Array(k.copies).fill(i)));
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return {
    players: seats.map((s) => ({ ...s, sandbar: none(), burrow: none() })),
    pool: bag.splice(0, POOL_SIZE),
    bag,
    tideline: none(),
    current: Math.floor(random() * seats.length),
    waves: 0,
    digs: 0,
    over: false,
  };
}

/** Open one shell. Pinching is separate, so the caller can run a race for it. */
export function dig(g: Game, hole: number): DigResult | null {
  const tile = g.pool[hole];
  if (g.over || tile === null || tile === undefined) return null;
  g.pool[hole] = g.bag.pop() ?? null;
  g.digs++;
  if (tile === WAVE) {
    g.waves++;
    const bust = g.waves >= WAVES_TO_BUST;
    if (bust) {
      const me = g.players[g.current];
      me.sandbar.forEach((n, k) => (g.tideline[k] += n));
      me.sandbar = none();
    }
    return { type: "wave", bust };
  }
  const swept = g.tideline[tile];
  g.tideline[tile] = 0;
  g.players[g.current].sandbar[tile] += 1 + swept;
  const rivals = g.players
    .map((_, i) => i)
    .filter((i) => i !== g.current && g.players[i].sandbar[tile] > 0);
  return { type: "loot", kind: tile, rivals, swept };
}

export function pinch(g: Game, from: number, kind: number): number {
  const n = g.players[from].sandbar[kind];
  g.players[from].sandbar[kind] = 0;
  g.players[g.current].sandbar[kind] += n;
  return n;
}

export const poolEmpty = (g: Game): boolean => g.pool.every((t) => t === null);

function bury(p: Player): void {
  p.sandbar.forEach((n, k) => (p.burrow[k] += n));
  p.sandbar = none();
}

/** Pass the turn. Loot that survived until your next turn is buried for good. */
export function endTurn(g: Game): void {
  if (g.over) return;
  if (poolEmpty(g)) {
    g.players.forEach(bury);
    g.over = true;
    return;
  }
  g.current = (g.current + 1) % g.players.length;
  g.waves = 0;
  g.digs = 0;
  bury(g.players[g.current]);
}

export const lootValue = (loot: number[]): number =>
  loot.reduce((sum, n, k) => sum + n * KINDS[k].value, 0);

export const sets = (p: Player): number => Math.min(...p.burrow);

export const score = (p: Player): number =>
  lootValue(p.burrow) + sets(p) * SET_BONUS;

/** Bots only use what everyone at the table could count, never hidden tiles. */
export function botWantsToDig(g: Game): boolean {
  if (g.digs === 0) return true;
  const hidden = [...g.bag, ...g.pool.filter((t): t is number => t !== null)];
  if (hidden.length === 0) return false;
  const risk = hidden.filter((t) => t === WAVE).length / hidden.length;
  const atStake = lootValue(g.players[g.current].sandbar);
  return g.waves === 0 ? atStake < 12 : risk * atStake < (1 - risk) * 1.8;
}
