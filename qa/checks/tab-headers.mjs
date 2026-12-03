// The five main tabs must have the same header.
//
// Reported on Create, which had neither the alerts bell nor the refresh
// button while My Lists and Circle had both. Match was missing both too and
// Gifts was missing the bell, so this was never a one-screen problem.
//
// The checks compare the tabs TO EACH OTHER rather than to a list written
// here. A hardcoded expectation goes stale the moment the design changes and
// then quietly passes; "they all match" stays true for as long as it should.
import { launch } from './_browser.mjs';
const browser = await launch();
const fails = [];
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails.push(m); };

const page = await browser.newPage({ viewport: { width: 430, height: 950 } });
await page.goto('http://localhost:8899/?skipIntro=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.setMasthead === 'function', { timeout: 20000 });

const TABS = ['s-home', 's-create1', 's-match', 's-circle', 's-gifts'];

const bars = await page.evaluate((ids) => {
  const out = {};
  ids.forEach(id => {
    const screen = document.getElementById(id);
    const bar = screen && screen.querySelector('.topbar');
    if (!bar) { out[id] = null; return; }
    out[id] = {
      logo:    !!bar.querySelector('img[src*="logo"]'),
      bell:    bar.querySelectorAll('[onclick*="openAlerts"]').length,
      refresh: bar.querySelectorAll('[onclick*="doRefresh"]').length,
      avatar:  bar.querySelectorAll('.topbar-avatar').length,
      badge:   bar.querySelectorAll('.notif-badge').length,
      // the order the three actions appear in, left to right
      order: [...bar.querySelectorAll('[onclick*="openAlerts"], [onclick*="doRefresh"], .topbar-avatar')]
        .map(e => e.className.includes('topbar-avatar') ? 'avatar'
                : /openAlerts/.test(e.getAttribute('onclick') || '') ? 'bell' : 'refresh'),
    };
  });
  return out;
}, TABS);

for (const id of TABS) ok(bars[id], `${id} has a topbar`);

const shape = (b) => JSON.stringify({ logo: b.logo, bell: b.bell, refresh: b.refresh,
                                      avatar: b.avatar, badge: b.badge, order: b.order });
const shapes = TABS.map(id => [id, shape(bars[id])]);
const distinct = new Set(shapes.map(([, sh]) => sh));
ok(distinct.size === 1,
  `all five tab headers are identical${distinct.size === 1 ? '' :
    ' — ' + shapes.map(([id, sh]) => `${id}=${sh}`).join('  ')}`);

const b0 = bars['s-home'];
ok(b0.logo, 'they carry the logo');
ok(b0.bell === 1, `exactly one alerts bell (${b0.bell})`);
ok(b0.refresh === 1, `one refresh button (${b0.refresh})`);
ok(b0.avatar === 1, `one avatar (${b0.avatar})`);
ok(JSON.stringify(b0.order) === JSON.stringify(['bell', 'refresh', 'avatar']),
  `in the same order on each (${b0.order.join(' → ')})`);

// ── the badge ───────────────────────────────────────────────────────────
// Five bells means five badges. The updater used to walk a hardcoded list of
// two ids, so a new bell would have shown a stale count forever.
const badges = await page.evaluate(() => {
  window.MY_LIST_SHARE_INVITES = [{ read_at: null }, { read_at: null }];
  window.unreadCommentsCount = () => 1;
  window.myFriends = [{ status: 'pending', isRequester: false }];
  window.syncDesktopSidebarBadges = () => {};
  window.updateNotificationBadge();
  const all = [...document.querySelectorAll('.notif-badge')];
  return { count: all.length,
           shown: all.filter(b => b.style.display !== 'none').length,
           texts: [...new Set(all.map(b => b.textContent))] };
});
ok(badges.count === 5, `every bell has a badge (${badges.count})`);
ok(badges.shown === 5, `and all of them update, not just the first two (${badges.shown} shown)`);
ok(badges.texts.length === 1 && badges.texts[0] === '4',
  `all showing the same count (${JSON.stringify(badges.texts)})`);

const cleared = await page.evaluate(() => {
  window.MY_LIST_SHARE_INVITES = [];
  window.unreadCommentsCount = () => 0;
  window.myFriends = [];
  window.updateNotificationBadge();
  return [...document.querySelectorAll('.notif-badge')].filter(b => b.style.display !== 'none').length;
});
ok(cleared === 0, `and all of them clear again (${cleared} still showing)`);

// ── the masthead line ───────────────────────────────────────────────────
const mast = await page.evaluate(() => {
  window.myProfile = { id: 'u1', created_at: '2026-06-12T00:00:00Z' };
  window.setMasthead('create-masthead', 'Create');
  window.setMasthead('home-masthead', 'My Lists');
  window.setMasthead('circle-masthead', 'Circle');
  const read = (id) => { const e = document.getElementById(id); return e ? e.innerText.trim() : null; };
  return { create: read('create-masthead'), home: read('home-masthead'),
           circle: read('circle-masthead'),
           match: window.editorialMasthead('Match'), gifts: window.editorialMasthead('Gifts') };
});
ok(mast.create, `Create now has the folio line too (${JSON.stringify(mast.create)})`);
for (const [tab, text] of Object.entries({ create: mast.create, home: mast.home, circle: mast.circle })) {
  ok(/DAY \d+ ON TENNER/.test(text), `${tab} shows the day count`);
}
ok(/Create/i.test(mast.create) && /My Lists/i.test(mast.home) && /Circle/i.test(mast.circle),
  'each names its own tab');
ok(/Match/i.test(mast.match) && /Gifts/i.test(mast.gifts),
  'and the two that build theirs at render time still work');

// One builder. Three copies of this line is how two tabs ended up with it
// and three without.
const sameShape = await page.evaluate(() => {
  const a = window.mastheadInner('My Lists');
  const b = window.mastheadInner('Circle');
  return a.replace(/MY LISTS|My Lists/, 'X') === b.replace(/CIRCLE|Circle/, 'X');
});
ok(sameShape, 'every masthead is built by the same function');

// A screen without a container must not throw.
let threw = false;
await page.evaluate(() => window.setMasthead('no-such-masthead', 'Nope')).catch(() => { threw = true; });
ok(!threw, 'and filling a masthead that does not exist is a no-op, not an error');

await browser.close();
console.log(fails.length ? `\n${fails.length} FAILURES` : '\nall checks passed');
process.exit(fails.length ? 1 : 0);
