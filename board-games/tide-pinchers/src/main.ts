import { Board, BoardContactPhase, BoardContactType } from "@board.fun/web-sdk";
import * as Art from "./art.ts";
import * as R from "./rules.ts";
import { getVolume, setVolume, sfx } from "./sound.ts";

// The Board panel is 1920x1080 and contacts arrive in those pixels.
const W = 1920;
const H = 1080;
const PANEL_W = 700;
const PANEL_H = 272;
const HOLE_R = 52;
const PINCH_WINDOW = 2.5; // seconds to react once the race goes live

const canvas = document.getElementById("game") as HTMLCanvasElement;
canvas.width = W;
canvas.height = H;
const c = canvas.getContext("2d")!;
const backdrop = Art.background(W, H);

interface Point { x: number; y: number }

// Seats run clockwise from the bottom edge. Each panel is drawn in its own
// frame: x along the edge, y negative towards the middle of the table.
const SEATS = [
  { x: W / 2, y: H, turn: 0 },
  { x: 0, y: H / 2, turn: Math.PI / 2 },
  { x: W / 2, y: 0, turn: Math.PI },
  { x: W, y: H / 2, turn: -Math.PI / 2 },
];
const BUTTON = { x: 205, y: -68, w: 260, h: 96 };
const slotAt = (kind: number): Point => ({ x: -285 + kind * 114, y: -205 });
const HOLES: Point[] = Array.from({ length: R.POOL_SIZE }, (_, i) => {
  const a = (i / R.POOL_SIZE) * Math.PI * 2;
  return { x: W / 2 + Math.cos(a) * 410, y: H / 2 + Math.sin(a) * 158 };
});
const shoreAt = (kind: number): Point => ({ x: W / 2 + (kind < 3 ? kind * 62 - 256 : kind * 62 - 54), y: H / 2 });
const START = { x: W / 2, y: H / 2 + 35, w: 330, h: 110 };
const MODE = { x: W / 2, y: H / 2 + 145, w: 430, h: 62 };

function toTable(seat: number, p: Point): Point {
  const s = SEATS[seat];
  const cos = Math.cos(s.turn);
  const sin = Math.sin(s.turn);
  return { x: s.x + p.x * cos - p.y * sin, y: s.y + p.x * sin + p.y * cos };
}
function toSeat(seat: number, p: Point): Point {
  const s = SEATS[seat];
  const cos = Math.cos(s.turn);
  const sin = Math.sin(s.turn);
  const dx = p.x - s.x;
  const dy = p.y - s.y;
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}
const inBox = (p: Point, b: { x: number; y: number; w: number; h: number }): boolean =>
  Math.abs(p.x - b.x) <= b.w / 2 && Math.abs(p.y - b.y) <= b.h / 2;

// ---- State ---------------------------------------------------------------

type SeatUse = "empty" | "human" | "bot";
type Screen = "lobby" | "play" | "race" | "bust" | "over";

interface Target {
  player: number;
  result: "open" | "pinched" | "clamped" | "safe";
  thiefFumbled: boolean;
  ownerFumbled: boolean;
  thiefAt: number; // when a bot will act, or Infinity for a person
  ownerAt: number;
}
interface Race { kind: number; t: number; go: number; live: boolean; targets: Target[] }
interface Flight { kind: number; from: Point; to: Point; t: number; delay: number }

const use: SeatUse[] = ["human", "empty", "bot", "empty"];
let quickPinch = true;
let screen: Screen = "lobby";
let game: R.Game;
let race: Race | null = null;
let raceDone = 0; // short pause to show the race result
let wait = 0; // countdown for the bot's next move or the bust screen
let clock = 0;
let paused = false;
let splash = 0;
let flights: Flight[] = [];
let notes: string[] = [];

const seatOf = (player: number): number => game.players[player].seat;
const say = (player: number, message: string): void => { notes[player] = message; };
const fly = (kind: number, from: Point, to: Point, n = 1): void => {
  for (let i = 0; i < Math.min(n, 5); i++) flights.push({ kind, from, to, t: 0, delay: i * 0.07 });
};

function toLobby(): void {
  screen = "lobby";
  race = null;
  flights = [];
  splash = 0;
}

function begin(): void {
  const seats = use
    .map((u, seat) => ({ seat, bot: u === "bot", in: u !== "empty" }))
    .filter((s) => s.in)
    .map(({ seat, bot }) => ({ seat, bot }));
  if (seats.length < 2) return;
  game = R.newGame(seats);
  race = null;
  flights = [];
  notes = seats.map(() => "");
  startTurn();
  sfx.win();
}

function startTurn(): void {
  if (game.over) {
    screen = "over";
    sfx.win();
    return;
  }
  screen = "play";
  wait = 1.1;
  game.players.forEach((_, i) => say(i, ""));
  say(game.current, "Your turn: tap a shell");
}

function finishTurn(): void {
  const next = (game.current + 1) % game.players.length;
  const seat = seatOf(next);
  const loot = [...game.players[next].sandbar];
  R.endTurn(game);
  loot.forEach((n, k) => {
    if (n) fly(k, toTable(seat, slotAt(k)), toTable(seat, { x: -290, y: -68 }), n);
  });
  startTurn();
}

function digAt(hole: number): void {
  const before = [...game.players[game.current].sandbar];
  const result = R.dig(game, hole);
  if (!result) return;
  const me = game.current;
  wait = 0.9;
  if (result.type === "wave") {
    splash = 1;
    if (result.bust) {
      sfx.bust();
      say(me, "Washed away!");
      before.forEach((n, k) => { if (n) fly(k, toTable(seatOf(me), slotAt(k)), shoreAt(k), n); });
      screen = "bust";
      wait = 1.9;
      return;
    }
    sfx.wave();
    say(me, "A wave! One more takes it all");
    settle();
    return;
  }
  sfx.dig();
  fly(result.kind, HOLES[hole], toTable(seatOf(me), slotAt(result.kind)));
  if (result.swept) fly(result.kind, shoreAt(result.kind), toTable(seatOf(me), slotAt(result.kind)), result.swept);
  say(me, result.swept ? "Swept the tideline!" : "Dig again, or stop?");
  if (result.rivals.length === 0) {
    settle();
  } else if (!quickPinch) {
    result.rivals.forEach((i) => take(i, result.kind));
    settle();
  } else {
    startRace(result.kind, result.rivals);
  }
}

/** Once the pool is dry there is nothing left to decide, so end the game. */
function settle(): void {
  if (R.poolEmpty(game)) finishTurn();
}

function take(from: number, kind: number): void {
  const n = R.pinch(game, from, kind);
  fly(kind, toTable(seatOf(from), slotAt(kind)), toTable(seatOf(game.current), slotAt(kind)), n);
  say(from, "Pinched!");
  sfx.pinch();
}

function startRace(kind: number, rivals: number[]): void {
  const go = 0.9 + Math.random() * 1.1;
  const reaction = () => go + 0.45 + Math.random() * 0.75;
  const thiefBot = game.players[game.current].bot;
  race = {
    kind, go, t: 0, live: false,
    targets: rivals.map((player, i) => ({
      player, result: "open", thiefFumbled: false, ownerFumbled: false,
      thiefAt: thiefBot ? reaction() + i * 0.3 : Infinity,
      ownerAt: game.players[player].bot ? reaction() : Infinity,
    })),
  };
  screen = "race";
  raceDone = 0;
  say(game.current, "Get ready to pinch...");
  rivals.forEach((i) => say(i, "Get ready to clamp..."));
  sfx.ready();
}

function thiefTaps(target: Target): void {
  if (!race || target.result !== "open" || target.thiefFumbled) return;
  if (!race.live) {
    target.thiefFumbled = true;
    say(game.current, "Too soon!");
    sfx.fumble();
    return;
  }
  target.result = "pinched";
  take(target.player, race.kind);
}

function ownerTaps(target: Target): void {
  if (!race || target.result !== "open" || target.ownerFumbled) return;
  if (!race.live) {
    target.ownerFumbled = true;
    say(target.player, "Too soon!");
    sfx.fumble();
    return;
  }
  target.result = "clamped";
  say(target.player, "Clamped! Loot saved");
  sfx.clamp();
}

// ---- Input ---------------------------------------------------------------

function tap(p: Point): void {
  if (paused) return;
  if (screen === "lobby") {
    if (inBox(p, START)) return begin();
    if (inBox(p, MODE)) {
      quickPinch = !quickPinch;
      return sfx.tap();
    }
    const seat = SEATS.findIndex((_, i) => {
      const q = toSeat(i, p);
      return Math.abs(q.x) < PANEL_W / 2 && q.y > -PANEL_H - 8;
    });
    if (seat >= 0) {
      use[seat] = use[seat] === "empty" ? "human" : use[seat] === "human" ? "bot" : "empty";
      sfx.tap();
    }
    return;
  }
  if (screen === "over") {
    if (inBox(p, START)) toLobby();
    return;
  }
  if (screen === "race" && race) {
    for (const target of race.targets) {
      const q = toSeat(seatOf(target.player), p);
      if (inBox(q, BUTTON) && !game.players[target.player].bot) return ownerTaps(target);
      const slot = slotAt(race.kind);
      if (Math.hypot(q.x - slot.x, q.y - slot.y) < 72 && !game.players[game.current].bot) return thiefTaps(target);
    }
    return;
  }
  if (screen !== "play" || game.players[game.current].bot) return;
  if (game.digs > 0 && inBox(toSeat(seatOf(game.current), p), BUTTON)) {
    sfx.tap();
    return finishTurn();
  }
  const hole = HOLES.findIndex((h) => Math.hypot(p.x - h.x, p.y - h.y) < HOLE_R + 10);
  if (hole >= 0) digAt(hole);
}

// ---- Loop ----------------------------------------------------------------

function update(dt: number): void {
  clock += dt;
  splash = Math.max(0, splash - dt * 0.8);
  for (const f of flights) f.delay > 0 ? (f.delay -= dt) : (f.t += dt / 0.4);
  flights = flights.filter((f) => f.t < 1);

  if (screen === "race" && race) {
    race.t += dt;
    if (!race.live && race.t >= race.go) {
      race.live = true;
      say(game.current, "PINCH!");
      race.targets.forEach((x) => { if (!x.ownerFumbled) say(x.player, "CLAMP!"); });
      sfx.go();
    }
    for (const x of race.targets) {
      // Whichever bot is due first acts first; the other call is then ignored.
      const order = x.thiefAt < x.ownerAt ? [thiefTaps, ownerTaps] : [ownerTaps, thiefTaps];
      const due = [Math.min(x.thiefAt, x.ownerAt), Math.max(x.thiefAt, x.ownerAt)];
      order.forEach((act, i) => { if (race!.t >= due[i]) act(x); });
      const stuck = x.thiefFumbled && race.live;
      if (x.result === "open" && (stuck || race.t > race.go + PINCH_WINDOW)) {
        x.result = "safe";
        say(x.player, "Safe!");
      }
    }
    if (race.targets.every((x) => x.result !== "open")) {
      raceDone += dt;
      if (raceDone > 0.9) {
        race = null;
        screen = "play";
        wait = 0.7;
        say(game.current, "Dig again, or stop?");
        settle();
      }
    }
  } else if (screen === "bust") {
    wait -= dt;
    if (wait <= 0) finishTurn();
  } else if (screen === "play" && game.players[game.current].bot) {
    wait -= dt;
    if (wait <= 0) {
      if (R.botWantsToDig(game)) {
        const full = game.pool.flatMap((t, i) => (t === null ? [] : [i]));
        digAt(full[Math.floor(Math.random() * full.length)]);
      } else {
        finishTurn();
      }
    }
  }
}

// ---- Drawing -------------------------------------------------------------

/** Draw once for each long side of the table, so nobody reads upside down. */
function bothWays(draw: () => void): void {
  for (const turn of [0, Math.PI]) {
    c.save();
    c.translate(W / 2, H / 2);
    c.rotate(turn);
    draw();
    c.restore();
  }
}

function button(label: string, fill: string, enabled = true): void {
  c.globalAlpha = enabled ? 1 : 0.35;
  Art.pill(c, BUTTON.x, BUTTON.y + 6, BUTTON.w, BUTTON.h, 28, "#0006");
  Art.pill(c, BUTTON.x, BUTTON.y, BUTTON.w, BUTTON.h, 28, fill);
  Art.text(c, label, BUTTON.x, BUTTON.y, 30, Art.INK);
  c.globalAlpha = 1;
}

function drawLobbyPanel(seat: number): void {
  const on = use[seat] !== "empty";
  Art.pill(c, 0, -PANEL_H / 2, PANEL_W, PANEL_H - 12, 36, on ? "#0b1b33cc" : "#0b1b3355");
  if (!on) {
    Art.text(c, "Tap to join", 0, -PANEL_H / 2, 40, "#ffffffcc");
    return;
  }
  Art.crab(c, -250, -140, 66, Art.SEAT_COLORS[seat], clock + seat, 0);
  Art.text(c, use[seat] === "bot" ? "Robot crab" : "Player", -150, -222, 38, Art.SEAT_COLORS[seat], "left");
  const lines = use[seat] === "bot"
    ? ["The table plays this crab.", "Tap to clear the seat."]
    : [
        "Tap shells to dig up loot. Stop when you like.",
        "Two waves wash your sandbar to the tideline.",
        "A match sweeps the tideline and can pinch rivals.",
        "Loot is safe once your next turn starts.",
        `Every full set of six is worth +${R.SET_BONUS}.`,
      ];
  lines.forEach((l, i) => Art.text(c, l, -150, -178 + i * 35, 21, "#fff", "left", 600));
}

function drawPanel(index: number): void {
  const p = game.players[index];
  const color = Art.SEAT_COLORS[p.seat];
  const mine = index === game.current && screen !== "over";
  const target = race?.targets.find((x) => x.player === index);
  Art.pill(c, 0, -PANEL_H / 2, PANEL_W, PANEL_H - 12, 36, mine ? "#13305acc" : "#0b1b33b0");
  if (mine) {
    c.strokeStyle = color;
    c.lineWidth = 6 + Math.sin(clock * 4) * 2;
    c.stroke();
  }
  const over = screen === "over";
  const loot = over ? p.burrow : p.sandbar;
  R.KINDS.forEach((kind, k) => {
    const s = slotAt(k);
    Art.pill(c, s.x, s.y, 104, 104, 24, over ? "#ffffff14" : "#d9c08c30");
    Art.loot(c, k, s.x, s.y - 6, 34, loot[k] ? 1 : 0.16);
    Art.text(c, `${kind.value}`, s.x - 38, s.y + 38, 18, "#ffffff90");
    if (loot[k]) {
      Art.pill(c, s.x + 34, s.y + 32, 42, 34, 17, "#fff");
      Art.text(c, `${loot[k]}`, s.x + 34, s.y + 33, 24, Art.INK);
    }
  });
  if (race && target) {
    const s = slotAt(race.kind);
    const ring = race.live ? 60 + Math.sin(clock * 24) * 6 : 62 + (1 - race.t / race.go) * 60;
    c.beginPath();
    c.arc(s.x, s.y, ring, 0, 7);
    c.lineWidth = race.live ? 12 : 6;
    c.strokeStyle = { open: race.live ? "#ffe14a" : "#fff", pinched: "#ff5d7d", clamped: "#5fe0b0", safe: "#5fe0b0" }[target.result];
    c.stroke();
  }
  const won = over && R.score(p) === Math.max(...game.players.map(R.score));
  const washed = screen === "bust" && mine;
  Art.crab(c, -290, -72, 42, color, clock + index, washed ? -1 : won || target?.result === "pinched" || mine ? 1 : 0);
  Art.text(c, `${R.score(p)}`, -226, -84, 50, "#fff", "left");
  Art.text(c, "in burrow", -226, -46, 20, "#ffffffb0", "left", 600);
  if (over) {
    const n = R.sets(p);
    Art.text(c, won ? "Winner!" : "Good digging!", 330, -90, 42, won ? "#ffe14a" : "#fff", "right");
    Art.text(c, `${n} full ${n === 1 ? "set" : "sets"}: +${n * R.SET_BONUS}`, 330, -46, 24, "#fff", "right", 600);
    return;
  }
  // The message sits in the gap between the score and the button.
  const words = (notes[index] ?? "").split(" ");
  const half = Math.ceil(words.length / 2);
  const rows = words.length > 2 ? [words.slice(0, half), words.slice(half)] : [words];
  rows.forEach((row, i) => Art.text(c, row.join(" "), -28, -68 + (i - (rows.length - 1) / 2) * 28, 22, "#ffe9a8"));
  if (target) button(target.ownerFumbled ? "Too soon" : "CLAMP!", race!.live ? "#ffe14a" : "#fff", !target.ownerFumbled && target.result === "open");
  else if (mine) button("Stop digging", "#5fe0b0", game.digs > 0 && screen === "play");
}

function drawPool(): void {
  HOLES.forEach((h, i) => {
    c.beginPath();
    c.arc(h.x, h.y, HOLE_R, 0, 7);
    c.fillStyle = "#08304c";
    c.fill();
    if (game.pool[i] === null) return;
    const lift = screen === "play" ? Math.sin(clock * 2.2 + i) * 3 : 0;
    c.save();
    c.translate(h.x, h.y + lift);
    c.rotate(i * 1.7);
    c.beginPath();
    c.arc(0, 0, HOLE_R - 6, 0, 7);
    c.fillStyle = screen === "play" ? "#f4d9b8" : "#a99a92";
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = "#8d6a56";
    c.beginPath();
    for (let a = 0; a < 15; a += 0.25) c.lineTo(Math.cos(a) * a * 2.7, Math.sin(a) * a * 2.7);
    c.stroke();
    c.restore();
  });
  if (screen === "over") return;
  for (let i = 0; i < R.WAVES_TO_BUST; i++) {
    Art.wave(c, W / 2 - 48 + i * 96, H / 2, 38, i < game.waves ? "#7ce4ff" : "#ffffff22");
  }
  game.tideline.forEach((n, k) => {
    const s = shoreAt(k);
    Art.loot(c, k, s.x, s.y, 24, n ? 1 : 0.14);
    if (!n) return;
    Art.pill(c, s.x + 18, s.y + 22, 30, 26, 13, "#fff");
    Art.text(c, `${n}`, s.x + 18, s.y + 23, 19, Art.INK);
  });
  const left = game.bag.length + game.pool.filter((t) => t !== null).length;
  bothWays(() => Art.text(c, `${left} shells left`, 0, 68, 26, "#ffffffc0"));
}

function draw(): void {
  c.drawImage(backdrop, 0, 0);
  const lobby = screen === "lobby";
  if (lobby) {
    Art.text(c, "Tide Pinchers", W / 2, H / 2 - 110, 76, "#fff");
    Art.text(c, "Dig deep. Pinch fast. Mind the waves.", W / 2, H / 2 - 52, 26, "#bfe9ff", "center", 600);
    const ready = use.filter((u) => u !== "empty").length >= 2;
    c.globalAlpha = ready ? 1 : 0.4;
    Art.pill(c, START.x, START.y, START.w, START.h, 40, "#ffe14a");
    Art.text(c, ready ? "Start" : "Need 2 crabs", START.x, START.y, 40, Art.INK);
    c.globalAlpha = 1;
    Art.pill(c, MODE.x, MODE.y, MODE.w, MODE.h, 31, "#0b1b33b0");
    Art.text(c, quickPinch ? "Pinching: race for it" : "Pinching: automatic", MODE.x, MODE.y, 26);
  } else {
    drawPool();
  }
  SEATS.forEach((s, seat) => {
    const index = lobby ? -1 : game.players.findIndex((p) => p.seat === seat);
    if (!lobby && index < 0) return;
    c.save();
    c.translate(s.x, s.y);
    c.rotate(s.turn);
    lobby ? drawLobbyPanel(seat) : drawPanel(index);
    c.restore();
  });
  if (screen === "over") {
    Art.pill(c, START.x, START.y, START.w, START.h, 40, "#ffe14a");
    Art.text(c, "Play again", START.x, START.y, 42, Art.INK);
  }
  for (const f of flights) {
    if (f.delay > 0) continue;
    const e = 1 - (1 - f.t) ** 3;
    const x = f.from.x + (f.to.x - f.from.x) * e;
    const y = f.from.y + (f.to.y - f.from.y) * e;
    Art.loot(c, f.kind, x, y, 36 + Math.sin(f.t * Math.PI) * 22);
  }
  if (splash > 0) {
    c.beginPath();
    c.ellipse(W / 2, H / 2, 490 * (1.25 - splash * 0.6), 222 * (1.25 - splash * 0.6), 0, 0, 7);
    c.lineWidth = 60 * splash;
    c.strokeStyle = `rgba(140,230,255,${splash * 0.7})`;
    c.stroke();
  }
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!paused) update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- Platform ------------------------------------------------------------

if (Board.isOnDevice) {
  Board.input.subscribe((contacts) => {
    for (const k of contacts) {
      if (k.type === BoardContactType.Finger && k.phase === BoardContactPhase.Began) tap(k);
    }
  });
  const offerMenu = () => Board.pause.setContext({
    gameName: "Tide Pinchers",
    offerSaveOption: false,
    customButtons: [{ id: "restart", title: "New game", icon: "circular_arrow" }],
    audioTracks: [{ id: "sfx", name: "Sound effects", value: getVolume() }],
  });
  offerMenu();
  Board.application.onPause(() => { paused = true; });
  Board.application.onResume(() => { paused = false; });
  Board.pause.onResult((result) => {
    const level = result.audioTracks?.find((t) => t.id === "sfx");
    if (level) {
      setVolume(level.value);
      offerMenu();
    }
    if (result.action === "quit" || result.action === "save_and_quit") return Board.application.quit();
    if (result.action === "custom_button" && result.customButtonId === "restart") toLobby();
    paused = false;
  });
} else {
  // Browser preview: mouse or multi-touch, scaled to the table.
  canvas.addEventListener("pointerdown", (e) => {
    const box = canvas.getBoundingClientRect();
    tap({ x: ((e.clientX - box.left) / box.width) * W, y: ((e.clientY - box.top) / box.height) * H });
  });
}
