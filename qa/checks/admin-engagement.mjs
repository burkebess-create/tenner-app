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
