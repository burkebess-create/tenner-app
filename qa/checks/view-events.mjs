// The view events, and the thing that keeps them honest.
//
// Recording "someone read a list" is easy. Recording it ONCE is the hard
// part, and getting it wrong is how sign_in ended up producing ~100 rows per
// person per day: it fires on every session restore, and for two months
// nobody could tell that apart from real use.
//
// So most of this file is about not logging the same view twice, while still
// logging a genuine return visit.
import { launch } from './_browser.mjs';
const browser = await launch();
const fails = [];
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails.push(m); };

const page = await browser.newPage({ viewport: { width: 430, height: 950 } });
await page.goto('http://localhost:8899/?skipIntro=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.trackViewOnce === 'function', { timeout: 20000 });

async function reset() {
  await page.evaluate(() => {
    window.userId = 'me';
    window.tracked = [];
    window.trackEvent = (n, m) => window.tracked.push({ n, m });
    try { sessionStorage.clear(); } catch (e) {}
  });
}

// ── the dedupe ──────────────────────────────────────────────────────────
await reset();
let r = await page.evaluate(() => {
  for (let i = 0; i < 20; i++) window.trackViewOnce('list_viewed', 'u9|Candy bars', { category: 'Candy bars' });
  window.trackViewOnce('list_viewed', 'u9|Pies', { category: 'Pies' });
  window.trackViewOnce('profile_viewed', 'u9', { who: 'Teresa' });
  return window.tracked;
});
ok(r.filter(e => e.n === 'list_viewed' && e.m.category === 'Candy bars').length === 1,
  `twenty renders of the same list log one row (${r.filter(e => e.m && e.m.category === 'Candy bars').length})`);
ok(r.filter(e => e.n === 'list_viewed').length === 2, 'a different list is a different row');
ok(r.length === 3, `and a different event type is its own row (${r.length} total)`);

// A return visit is a new tab session, and must count again — that is the
// difference between "deduped" and "lost".
r = await page.evaluate(() => {
  try { sessionStorage.clear(); } catch (e) {}
  window.trackViewOnce('list_viewed', 'u9|Candy bars', { category: 'Candy bars' });
  return window.tracked.filter(e => e.m && e.m.category === 'Candy bars').length;
});
ok(r === 2, `a later session records the same list again (${r})`);

// sessionStorage, not localStorage: a view must not be suppressed forever.
const storage = await page.evaluate(() => {
  const inSession = Object.keys(sessionStorage).filter(k => k.startsWith('tenner_view_')).length;
  const inLocal = Object.keys(localStorage).filter(k => k.startsWith('tenner_view_')).length;
  return { inSession, inLocal };
});
ok(storage.inSession > 0 && storage.inLocal === 0,
  `the marker lives in sessionStorage only (session ${storage.inSession}, local ${storage.inLocal})`);

// Blocked storage must not turn one view into a render-loop flood.
await reset();
r = await page.evaluate(() => {
  // Break the method, not the accessor. `sessionStorage` is an own accessor
  // on window in Chrome, so defineProperty-ing over it cannot be undone by
  // delete or by re-defining a captured descriptor - and a half-restored
  // accessor silently poisons every later test in this file, which is
  // exactly what happened the first time this was written.
  const realSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function () { throw new Error('blocked'); };
  window._viewFallbackFired = null;
  // A name of its own: the fallback latch is per event name and per page, so
  // reusing 'list_viewed' here would silence the real call site tested below.
  for (let i = 0; i < 30; i++) window.trackViewOnce('blocked_probe', 'x', { category: 'c' });
  Storage.prototype.setItem = realSet;
  let restored = false;
  try { sessionStorage.setItem('_probe', '1'); sessionStorage.removeItem('_probe'); restored = true; } catch (e) {}
  return { fired: window.tracked.length, restored };
});
ok(r.fired === 1, `with storage blocked it fires once, not on every render (${r.fired})`);
ok(r.restored, 'and sessionStorage is genuinely usable again afterwards');

// ── the call sites ──────────────────────────────────────────────────────
await reset();
r = await page.evaluate(() => {
  window.myFriends = [{ friendId: 'u7', status: 'accepted',
    profile: { id: 'u7', display_name: 'Teresa Bess', handle: 'teresa' } }];
  window.markFriendListSeen = () => {};
  let err = null;
  try {
    window.openFriendList({ user_id: 'u7', name: 'Top 10 Pizza', category: 'Pizza',
      items: ['Pepperoni'], profile: { display_name: 'Teresa Bess' } }, 's-circle');
  } catch (e) { err = String(e.message || e); }
  return { tracked: window.tracked, err };
});
ok(r.tracked.some(e => e.n === 'list_viewed'),
  `opening a friend's list records it (${JSON.stringify(r.tracked.map(e => e.n))}${r.err ? ' threw: ' + r.err : ''})`);
const lv = r.tracked.find(e => e.n === 'list_viewed') || { m: {} };
ok(lv.m.category === 'Pizza', `with the category (${lv.m.category})`);
ok(lv.m.who === 'Teresa Bess', `and whose it was (${lv.m.who})`);
ok(lv.m.owner_id === 'u7', 'and their id, for joining later');

// Your own list is not someone else reading it.
await reset();
r = await page.evaluate(() => {
  window.myFriends = [];
  window.markFriendListSeen = () => {};
  try {
    window.openFriendList({ user_id: 'me', name: 'Top 10 Mine', category: 'Mine', items: [] }, 's-home');
  } catch (e) {}
  return window.tracked.filter(e => e.n === 'list_viewed').length;
});
ok(r === 0, `opening your OWN list is not recorded as reading someone's (${r})`);

// The other entry points.
await reset();
r = await page.evaluate(() => {
  window.myFriends = [{ friendId: 'u9', profile: { display_name: 'Teresa Bess', handle: 'teresa' } }];
  // openGiftGuide returns early without a client, before it records anything.
  window.sbClient = window.sbClient || {};
  window.open = () => ({ location: {}, close() {} });
  try { window.openGiftGuide('u9', 'fdetail_hero'); } catch (e) {}
  try { window.openItemComments('u9', 'Candy bars', 'Twix'); } catch (e) {}
  try { window.showMatchTab(null, 'Books'); } catch (e) {}
  try { window.openFriendPicksPool('Books', 's-match'); } catch (e) {}
  return window.tracked.map(e => ({ n: e.n, m: e.m }));
});
const names = r.map(e => e.n);
ok(names.includes('gift_guide_opened'), `the gift guide is recorded (${JSON.stringify(names)})`);
ok((r.find(e => e.n === 'gift_guide_opened') || { m: {} }).m.who === 'Teresa Bess', 'with whose guide');
ok(names.includes('comments_opened'), 'a comment thread is recorded');
ok((r.find(e => e.n === 'comments_opened') || { m: {} }).m.mine === false,
  'and marked as someone else’s rather than your own');
ok(names.includes('match_viewed'), 'a category comparison is recorded');
ok(names.includes('picks_pool_opened'), 'and browsing everyone’s picks');

// ── they read as English in the drill-down ──────────────────────────────
const labels = await page.evaluate(() => {
  const names = ['list_viewed','profile_viewed','gift_guide_opened','comments_opened',
                 'match_viewed','picks_pool_opened'];
  const out = {};
  names.forEach(n => { out[n] = window._engEventLabel({ event: n, n: 1, detail: 'Teresa Bess · Candy bars' }); });
  return out;
});
for (const [ev, text] of Object.entries(labels)) {
  ok(!text.includes(ev), `${ev} is shown in words, not as its raw name (${JSON.stringify(text)})`);
}
ok(/Teresa Bess/.test(labels.list_viewed) && /Candy bars/.test(labels.list_viewed),
  `a list view names both the person and the list (${JSON.stringify(labels.list_viewed)})`);

await browser.close();
console.log(fails.length ? `\n${fails.length} FAILURES` : '\nall checks passed');
process.exit(fails.length ? 1 : 0);
