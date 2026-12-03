// The engagement card on the admin Insights tab.
//
// The numbers on this card are the ones most likely to be quietly wrong, so
// most of what is checked here is honesty rather than layout:
//
//   * it must never present raw event counts as visits. trackEvent fires a
//     sign_in whenever supabase-js restores a session, which is why the raw
//     rows run ~100x the person-days
//   * it must say that internal accounts were excluded, because the nightly
//     QA suite is the only account active every single day and leaving it in
//     would make the chart a picture of the CI schedule
//   * it must say when analytics began, so the first bar is not read as the
//     start of the product
//   * a zero week must be drawn as zero, not skipped, or a dead month looks
//     like a busy one
import { launch } from './_browser.mjs';
const browser = await launch();
const fails = [];
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails.push(m); };

const page = await browser.newPage({ viewport: { width: 430, height: 950 } });
await page.goto('http://localhost:8899/?skipIntro=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.renderAdminEngagement === 'function', { timeout: 20000 });

// Shaped exactly like admin_engagement_summary's real return value.
const SUMMARY = {
  first_event_on: '2026-09-08',
  profiles_total: 61,
  people_ever: 43,
  active_1d: 1,
  active_7d: 1,
  active_30d: 6,
  returning_30d: 2,
  one_day_only_30d: 4,
  median_days_30d: 1,
  internal_active_30d: 2,
  lists_total: 231,
  lists_30d: 4,
  weeks: [
    { week: '2026-09-07', people: 5, person_days: 12, lists_saved: 9 },
    { week: '2026-09-14', people: 4, person_days: 10, lists_saved: 6 },
    { week: '2026-09-21', people: 0, person_days: 0, lists_saved: 0 },
    { week: '2026-11-30', people: 1, person_days: 1, lists_saved: 2 },
  ],
};

async function render(data, error) {
  return await page.evaluate(async ({ d, err }) => {
    window.rpcs = [];
    window.sbClient = {
      rpc: async (n, a) => { window.rpcs.push({ n, a });
        return err ? { data: null, error: err } : { data: d, error: null }; },
    };
    window.sbCheck = (res) => !(res && res.error);
    const host = document.createElement('div');
    host.id = 'eng-host';
    document.body.appendChild(host);
    await window.renderAdminEngagement(host);
    const out = { text: host.innerText, html: host.innerHTML,
                  rpcs: window.rpcs, bars: host.querySelectorAll('div[title]').length };
    return out;
  }, { d: data, err: error });
}

let r = await render(SUMMARY);
await page.evaluate(() => { const h = document.getElementById('eng-host'); if (h) h.style.cssText = 'padding:12px;background:#FDFCF8'; });
await page.screenshot({ path: '/tmp/engagement.png' });

// ── it asks the server, and asks for a window ───────────────────────────
ok(r.rpcs.length === 1 && r.rpcs[0].n === 'admin_engagement_summary',
  `it calls the aggregation RPC rather than pulling rows (${JSON.stringify(r.rpcs.map(x => x.n))})`);
ok(r.rpcs[0].a && r.rpcs[0].a.p_weeks > 0, `with a week window (${JSON.stringify(r.rpcs[0].a)})`);

// ── the figures ─────────────────────────────────────────────────────────
ok(/active today/i.test(r.text) && /last 7 days/i.test(r.text) && /last 30 days/i.test(r.text),
  'it shows today, 7-day and 30-day activity');
ok(/came back/i.test(r.text) && /one day only/i.test(r.text),
  'and splits the month into people who returned and people who did not');
ok(/\b6\b/.test(r.text) && /\b4\b/.test(r.text) && /\b2\b/.test(r.text),
  'the figures themselves are rendered');
ok(/231|ever seen/i.test(r.text), 'with the totals for context');

// ── the honesty, which is the point ─────────────────────────────────────
ok(/person-days, not events/i.test(r.text),
  'it states the unit is person-days, not events');
ok(/100/.test(r.text) && /restore/i.test(r.text),
  'and explains why raw event counts are much higher');
ok(/Excludes 2 internal account/i.test(r.text),
  `it names how many internal accounts were left out (${JSON.stringify((r.text.match(/Excludes[^\n]*/) || [''])[0])})`);
ok(/QA/i.test(r.text), 'and says what they are');
ok(/Analytics start/i.test(r.text) && /not the beginning/i.test(r.text),
  `it says when logging began and that the app predates it (${JSON.stringify((r.text.match(/Analytics start[^\n]*/) || [''])[0])})`);

// ── the chart ───────────────────────────────────────────────────────────
// A zero week must occupy a slot. Skipping it would compress a dead month
// out of the chart and make the trend look healthier than it is.
const bars = await page.evaluate(() => {
  const host = document.getElementById('eng-host');
  const rows = [...host.querySelectorAll('div')].filter(d => d.style.display === 'flex' && d.style.alignItems === 'flex-end');
  return rows.map(row => [...row.children].map(c => {
    const bar = c.firstElementChild;
    return { h: bar ? parseFloat(bar.style.height) || 0 : -1, title: bar ? bar.getAttribute('title') : null };
  }));
});
ok(bars.length >= 2, `two series are drawn (${bars.length})`);
ok(bars[0].length === SUMMARY.weeks.length,
  `every week gets a slot, including the empty one (${bars[0].length} of ${SUMMARY.weeks.length})`);
ok(bars[0][2].h === 0, `a zero week draws nothing rather than being skipped (height ${bars[0][2].h})`);
ok(bars[0][0].h > bars[0][3].h, 'a busier week is taller than a quiet one');
ok(bars[0].map(b => b.title).join(',') === '5,4,0,1',
  `each bar carries its value for hover (${bars[0].map(b => b.title).join(',')})`);

// ── the tiles drill down ────────────────────────────────────────────────
// A number you cannot check is a number you have to trust. Each of the six
// tiles opens the people it counted.
r = await render(SUMMARY);
const tiles = await page.evaluate(() => {
  const host = document.getElementById('eng-host');
  return [...host.querySelectorAll('[role="button"]')].map(t => ({
    text: t.innerText.replace(/\n/g, ' ').trim(),
    cohort: (t.getAttribute('onclick') || '').match(/openEngagementCohort\('([a-z_0-9]+)'\)/)?.[1] || null,
    chevron: /\u203a/.test(t.innerText),
  }));
});
ok(tiles.length === 6, `all six tiles are tappable (${tiles.length})`);
ok(tiles.every(t => t.cohort), `each one names a cohort (${JSON.stringify(tiles.map(t => t.cohort))})`);
ok(new Set(tiles.map(t => t.cohort)).size === 6, 'and they are six different cohorts, not the same one six times');
ok(tiles.every(t => t.chevron), 'each shows a chevron, since cursor:pointer is invisible on a phone');

// The drill-down itself.
const PEOPLE = { cohort: 'returning', window_days: 30, people: [
  { user_id: 'u1', display_name: 'Burke Bess', handle: 'burke', photo: null,
    days_active: 6, total_events: 28,
    first_seen: '2026-11-06T21:30:08Z', last_seen: '2026-12-03T02:46:05Z',
    days: [
      { day: '2026-12-03', events_that_day: 11, events: [
        { event: 'sign_in', n: 10, detail: 'google' },
        { event: 'list_saved', n: 1, detail: 'Best Fruit' } ] },
      { day: '2026-11-23', events_that_day: 7, events: [
        { event: 'sign_in', n: 7, detail: 'google' } ] },
    ] },
  { user_id: 'u2', display_name: null, handle: 'ghost', photo: null,
    days_active: 2, total_events: 3,
    first_seen: '2026-11-20T10:00:00Z', last_seen: '2026-11-21T10:00:00Z', days: [] },
] };

async function openCohort(data, error) {
  return await page.evaluate(async ({ d, err }) => {
    window.rpcs = [];
    window.sbClient = { rpc: async (n, a) => { window.rpcs.push({ n, a });
      return err ? { data: null, error: err } : { data: d, error: null }; } };
    window.sbCheck = (res) => !(res && res.error);
    const m = document.getElementById('eng-cohort-modal'); if (m) m.remove();
    await window.openEngagementCohort('returning');
    await new Promise(r => setTimeout(r, 250));
    const el = document.getElementById('eng-cohort-modal');
    return { text: el ? el.innerText : '', rpcs: window.rpcs,
             inFrame: !!(el && el.closest('.frame')),
             h: el ? el.getBoundingClientRect().height : 0 };
  }, { d: data, err: error });
}

let c = await openCohort(PEOPLE);
ok(c.rpcs.length === 1 && c.rpcs[0].n === 'admin_engagement_cohort'
   && c.rpcs[0].a.p_cohort === 'returning',
  `it asks the server for that cohort (${JSON.stringify(c.rpcs[0] && c.rpcs[0].a)})`);
ok(c.inFrame && c.h > 0, `the sheet is laid out inside .frame (${c.h.toFixed(0)}px)`);
ok(/Came back/.test(c.text), 'titled by cohort');
ok(/Burke Bess/.test(c.text), 'and names the people');
ok(/6 days active/.test(c.text), `with how many days each was active (${JSON.stringify((c.text.match(/\d+ days? active[^\n]*/) || [''])[0])})`);
ok(/@ghost|ghost/.test(c.text), 'a nameless person still shows as their handle');

// Expanding a person shows the days and what happened, in words.
const expanded = await page.evaluate(async () => {
  window.toggleEngagementPerson('u1');
  await new Promise(r => setTimeout(r, 150));
  return document.getElementById('eng-cohort-modal').innerText;
});
ok(/opened the app/i.test(expanded),
  'sign_in is described as opening the app, not as logging in');
ok(/×10|\u00d710/.test(expanded), 'repeated events show a count');
ok(/saved a list/i.test(expanded), 'and other events are named in plain words');
ok(/Best Fruit/.test(expanded), 'with the detail that makes it specific');
ok(!/sign_in/.test(expanded), `the raw event name is not shown to the reader (${/sign_in/.test(expanded)})`);
ok(/includes restoring an existing session/i.test(expanded),
  'and the sheet explains why "opened the app" repeats within a day');

// Collapsing again.
const collapsed = await page.evaluate(async () => {
  window.toggleEngagementPerson('u1');
  await new Promise(r => setTimeout(r, 150));
  return document.getElementById('eng-cohort-modal').innerText;
});
ok(!/\u00d710/.test(collapsed) && !/Best Fruit/.test(collapsed),
  'tapping again collapses them');

// A person with no recorded detail must not render an empty void.
await page.evaluate(async () => {
  window.toggleEngagementPerson('u2');
  await new Promise(r => setTimeout(r, 150));
});
const empty = await page.evaluate(() => document.getElementById('eng-cohort-modal').innerText);
ok(/Nothing recorded/i.test(empty), 'a person with no days says so');

c = await openCohort(null, { message: 'Not authorized' });
ok(/Could not load/i.test(c.text) && /Not authorized/.test(c.text),
  `a refused drill-down explains itself (${JSON.stringify(c.text.slice(0, 80))})`);

c = await openCohort({ cohort: 'returning', window_days: 30, people: [] });
ok(/Nobody in this group/i.test(c.text), 'an empty cohort says so rather than showing a blank sheet');

await page.evaluate(() => window.closeEngagementCohort());
ok(await page.evaluate(() => !document.getElementById('eng-cohort-modal')), 'and it closes');

// ── when it cannot load ─────────────────────────────────────────────────
r = await render(null, { message: 'Not authorized' });
ok(/Could not load engagement/i.test(r.text) && /Not authorized/.test(r.text),
  `a refusal is shown rather than an empty card (${JSON.stringify(r.text.slice(0, 70))})`);

// ── a brand-new project with no data at all ─────────────────────────────
r = await render({ first_event_on: null, profiles_total: 0, people_ever: 0,
  active_1d: 0, active_7d: 0, active_30d: 0, returning_30d: 0, one_day_only_30d: 0,
  median_days_30d: 0, internal_active_30d: 0, lists_total: 0, lists_30d: 0, weeks: [] });
ok(/active today/i.test(r.text), 'an empty project still renders the card');
ok(!/Excludes/i.test(r.text), 'and does not claim to have excluded internal accounts when it did not');
ok(!/Analytics start/i.test(r.text), 'nor name a start date it does not have');

await browser.close();
console.log(fails.length ? `\n${fails.length} FAILURES` : '\nall checks passed');
process.exit(fails.length ? 1 : 0);
