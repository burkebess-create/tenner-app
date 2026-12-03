// Admin → Lists → Edit: retitle a list and set its emoji.
//
// The write goes through admin_update_list_meta() rather than a table update
// because lists_update is USING (user_id = auth.uid()): an admin PATCH of
// someone else's list matches zero rows and returns NO ERROR, which
// supabase-js hands back as success. A test that stubbed .update() and
// checked it was called would therefore pass against code that silently
// changed nothing in production. So this asserts the RPC is what gets called.
//
// The category is deliberately not editable here — it is the join key eight
// tables store as bare text — so there is a check that nothing in this path
// tries to write one.
import { launch } from './_browser.mjs';

const browser = await launch();
const fails = [];
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails.push(m); };

const page = await browser.newPage({ viewport: { width: 430, height: 950 } });

// renderCatEmoji emits <img ... onerror="swap in 📋">, so an icon that cannot
// load is replaced in the DOM a moment later. The sandbox has no route to
// img.mytenner.com, which made an earlier version of this check read the
// fallback glyph and report the picture as missing when the markup was right.
// Serve a real 1x1 PNG so what we assert on is what a user with a working
// network would see.
const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64');
await page.route('**://img.mytenner.com/**', route =>
  route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1x1 }));
await page.goto('http://localhost:8899/?skipIntro=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.editAdminListMeta === 'function', { timeout: 20000 });

const ROW = { id: 'list-1', name: 'Top 10 Best Fruit', emoji: '🍎',
              category: 'Best Fruit', user_id: 'u9', items: ['Mango', 'Strawberry'] };
// lists.emoji is not always an emoji: since the category-icon migration it can
// be a hosted image URL. Seven production rows look like this one.
const ICON = 'https://img.mytenner.com/storage/v1/object/public/photos/category-'
  + 'icons/c6e971b4cb4c924330ee100c146fedbac8feed8651d4202.png';
const ICON_ROW = { id: 'list-2', name: 'Top 10 Restaurants', emoji: ICON,
                   category: 'Restaurants', user_id: 'u9', items: ['Chick-fil-A'] };
const ROW_FOR_PAGE = { ...ROW, is_public: true, updated_at: new Date().toISOString() };
const ICON_ROW_FOR_PAGE = { ...ICON_ROW, is_public: true, updated_at: new Date().toISOString() };

async function open(row, rpcResult) {
  await page.evaluate(({ r, rr }) => {
    window.rpcs = []; window.tableWrites = []; window.toasts = [];
    window.showToast = (t) => window.toasts.push(t);
    window.trackEvent = () => {};
    window.renderAdmin = () => { window.rerendered = true; };
    window.rerendered = false;
    window.sbClient = {
      from: (t) => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: r, error: null }) }) }),
        update: (p) => { window.tableWrites.push({ t, p }); return { eq: async () => ({ error: null }) }; },
      }),
      rpc: async (n, a) => { window.rpcs.push({ n, a });
        return rr || { data: { id: r.id, name: a.p_name, emoji: a.p_emoji,
                               category: r.category,
                               differs_from_category: a.p_name !== ('Top 10 ' + r.category) },
                       error: null }; },
    };
    const m = document.getElementById('admin-list-meta-modal'); if (m) m.remove();
  }, { r: row, rr: rpcResult });
  await page.evaluate((id) => window.editAdminListMeta(id), row.id);
  await page.waitForSelector('#admin-list-meta-modal', { timeout: 5000 });
  await page.waitForTimeout(200);
}

// ── the modal ───────────────────────────────────────────────────────────
await open(ROW);
let m = await page.evaluate(() => {
  const el = document.getElementById('admin-list-meta-modal');
  const r = el.getBoundingClientRect();
  return { h: r.height, w: r.width, text: el.innerText,
           name: document.getElementById('alm-name').value,
           emoji: document.getElementById('alm-emoji').value,
           inFrame: !!el.closest('.frame') };
});
ok(m.h > 0 && m.w > 0, `the editor is laid out (${m.h.toFixed(0)}×${m.w.toFixed(0)})`);
ok(m.inFrame, 'and sits inside .frame, not on document.body');
ok(m.name === ROW.name, `the title is prefilled (${m.name})`);
ok(m.emoji === ROW.emoji, `and the emoji is prefilled (${m.emoji})`);
ok(/Best Fruit/.test(m.text), 'the category is shown');
ok(/not changed here/i.test(m.text), 'and the modal says the category is not being changed');
ok(/Custom categories/i.test(m.text), 'and points at the tool that does change it');
await page.screenshot({ path: '/tmp/admin-list-edit.png' });

// The hint has to react as they type — an admin fixing a typo wants the two
// to agree; one giving a list a nicer name is choosing to let them differ.
let hint = await page.evaluate(() => document.getElementById('alm-name-hint').innerText);
ok(/Matches the category/i.test(hint), `an unchanged title reads as matching (${JSON.stringify(hint)})`);
await page.fill('#alm-name', 'Top 10 Fruit, Ranked');
await page.waitForTimeout(150);
hint = await page.evaluate(() => document.getElementById('alm-name-hint').innerText);
ok(/Differs from the category/i.test(hint) && /Best Fruit/.test(hint),
  `a changed title says what it still matches under (${JSON.stringify(hint)})`);

// ── saving ──────────────────────────────────────────────────────────────
await page.fill('#alm-emoji', '🍍');
await page.click('#alm-save');
await page.waitForTimeout(400);
let r = await page.evaluate(() => ({ rpcs: window.rpcs, writes: window.tableWrites,
  toasts: window.toasts, open: !!document.getElementById('admin-list-meta-modal'),
  rerendered: window.rerendered }));
ok(r.rpcs.length === 1 && r.rpcs[0].n === 'admin_update_list_meta',
  `saving calls the RPC (${JSON.stringify(r.rpcs.map(x => x.n))})`);
ok(r.rpcs[0].a.p_name === 'Top 10 Fruit, Ranked' && r.rpcs[0].a.p_emoji === '🍍',
  `with the typed title and emoji (${JSON.stringify(r.rpcs[0].a)})`);
ok(r.writes.length === 0,
  `and NOT a table update, which an admin's PATCH would silently no-op (${JSON.stringify(r.writes)})`);
ok(!('p_category' in r.rpcs[0].a), 'the category is not sent at all');
ok(!r.open, 'the editor closes');
ok(r.toasts.some(t => /updated/i.test(t)), `and says so (${JSON.stringify(r.toasts)})`);
ok(r.rerendered, 'and the list refreshes');

// ── dates on the audit row ─────────────────────────────────────────────
// created_at is null for every list that existed before the column was
// added. Inventing a date from updated_at would make this page lie about
// exactly the thing it is there to measure, so an unknown one says so.
await page.evaluate(() => {
  window.sbClient = {
    from: (t) => ({
      select: () => ({
        order: () => ({ limit: async () => ({ data: t === 'lists' ? [
          { id: 'a', name: 'Top 10 New', category: 'New', emoji: '🆕', items: ['x'],
            user_id: 'u9', is_public: true,
            created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-02T10:00:00Z' },
          { id: 'b', name: 'Top 10 Old', category: 'Old', emoji: '📼', items: ['y'],
            user_id: 'u9', is_public: true,
            created_at: null, updated_at: '2026-11-30T10:00:00Z' },
        ] : [], error: null }) }),
        in: async () => ({ data: [{ id: 'u9', display_name: 'Mckay' }], error: null }),
      }),
    }),
    rpc: async () => ({ data: [], error: null }),
  };
  window.sbCheck = (res) => !(res && res.error);
});
const dated = await page.evaluate(async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  await window.renderAdminLists(host);
  const cards = [...host.querySelectorAll('.card')].map(c => c.innerText);
  const cols = window.__selectedCols || null;
  host.remove();
  return { cards, all: host.innerText };
});
const newRow = dated.cards.find(c => /Top 10 New/.test(c)) || '';
const oldRow = dated.cards.find(c => /Top 10 Old/.test(c)) || '';
ok(/Created/.test(newRow) && /12\/1\/2026|1\/12\/2026|Dec/.test(newRow),
  `a list with a creation date shows it (${JSON.stringify(newRow.split('\n').find(l => /Created/.test(l)) || '')})`);
ok(/Updated/.test(newRow), 'alongside when it was last updated');
ok(/not recorded/i.test(oldRow),
  `a list from before the column says so rather than guessing (${JSON.stringify(oldRow.split('\n').find(l => /Created/.test(l)) || '')})`);
ok(!/12\/2\/2026.*Created|Created.*11\/30\/2026/.test(oldRow),
  'and never borrows its updated date to fill the gap');
ok(/Updated/.test(oldRow), 'but still shows when it was last updated');

// ── the audit row, which is where this was spotted ─────────────────────
await page.evaluate(({ plain, icon }) => {
  window._adminListSearch = '';
  window.sbClient = {
    from: (t) => ({
      select: () => ({
        order: () => ({ limit: async () => ({ data: t === 'lists' ? [plain, icon] : [], error: null }) }),
        in: async () => ({ data: [{ id: 'u9', display_name: 'Mckay' }], error: null }),
      }),
    }),
    rpc: async () => ({ data: [], error: null }),
  };
  window.sbCheck = (res) => !(res && res.error);
}, { plain: ROW_FOR_PAGE, icon: ICON_ROW_FOR_PAGE });
const rowHtml = await page.evaluate(async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  await window.renderAdminLists(host);
  const out = { text: host.innerText, html: host.innerHTML };
  host.remove();
  return out;
});
ok(!rowHtml.text.includes('https://'),
  `the audit row shows no URL text (${JSON.stringify((rowHtml.text.match(/https:\/\/\S{0,40}/) || [''])[0])})`);
ok(/<img[^>]+src="https:\/\/img\.mytenner\.com/.test(rowHtml.html),
  'it renders the hosted icon as an image');
ok(rowHtml.text.includes('🍎'), 'and a plain emoji still renders as a glyph');
ok(rowHtml.text.includes('Top 10 Restaurants') && rowHtml.text.includes('Top 10 Best Fruit'),
  'both titles are still there');

// ── a list whose "emoji" is a hosted icon ──────────────────────────────
// Reported from the Lists audit page: the icon's URL was printed as text
// across the row where the picture should be. The row escaped the value
// instead of handing it to renderCatEmoji, which has always known the three
// forms an emoji column can hold.
await open(ICON_ROW);
m = await page.evaluate(() => {
  const el = document.getElementById('admin-list-meta-modal');
  return { text: el.innerText, html: el.innerHTML,
           input: document.getElementById('alm-emoji').value };
});
ok(!m.text.includes('https://'),
  `the editor never prints the icon's address as text (${JSON.stringify(m.text.slice(0, 70))})`);
ok(/<img[^>]+src="https:\/\/img\.mytenner\.com/.test(m.html), 'it shows the icon as a picture');
ok(m.input === '', `and the text box is left empty rather than stuffed with a URL (${JSON.stringify(m.input)})`);
ok(/keep the icon/i.test(m.text), 'and says that leaving it empty keeps the icon');

// Blank means "keep what is there" — which is exactly what the RPC does with
// a null emoji. Before this, the editor sent the URL back and the whole save
// was refused with "The emoji should be a single character", so Edit was
// unusable on these lists even just to fix a typo in the title.
await page.fill('#alm-name', 'Top 10 Places To Eat');
await page.click('#alm-save');
await page.waitForTimeout(400);
r = await page.evaluate(() => ({ rpcs: window.rpcs, open: !!document.getElementById('admin-list-meta-modal') }));
ok(r.rpcs.length === 1 && r.rpcs[0].a.p_name === 'Top 10 Places To Eat',
  `retitling a list with an icon reaches the server (${JSON.stringify(r.rpcs.map(x => x.a && x.a.p_name))})`);
ok(r.rpcs[0].a.p_emoji === null,
  `and sends no emoji, so the icon is kept (${JSON.stringify(r.rpcs[0].a.p_emoji)})`);
ok(!r.open, 'and the save goes through');

// Typing an emoji still replaces the icon.
await open(ICON_ROW);
await page.fill('#alm-emoji', '🍔');
await page.click('#alm-save');
await page.waitForTimeout(400);
r = await page.evaluate(() => window.rpcs);
ok(r[0].a.p_emoji === '🍔', `typing an emoji replaces the icon (${JSON.stringify(r[0].a.p_emoji)})`);

// ── refusals ────────────────────────────────────────────────────────────
await open(ROW);
await page.fill('#alm-name', '   ');
await page.click('#alm-save');
await page.waitForTimeout(250);
r = await page.evaluate(() => ({ rpcs: window.rpcs.length,
  err: document.getElementById('alm-error').innerText,
  open: !!document.getElementById('admin-list-meta-modal'),
  disabled: document.getElementById('alm-save').disabled }));
ok(r.rpcs === 0, 'a blank title never reaches the server');
ok(/needs a title/i.test(r.err), `and is explained (${JSON.stringify(r.err)})`);
ok(r.open && !r.disabled, 'the editor stays open and usable');

await open(ROW, { data: null, error: { message: 'Not authorized' } });
await page.fill('#alm-name', 'Something else');
await page.click('#alm-save');
await page.waitForTimeout(300);
r = await page.evaluate(() => ({ err: document.getElementById('alm-error').innerText,
  open: !!document.getElementById('admin-list-meta-modal'),
  disabled: document.getElementById('alm-save').disabled,
  toasts: window.toasts }));
ok(/Not authorized/.test(r.err), `a server refusal is shown verbatim (${JSON.stringify(r.err)})`);
ok(r.open, 'the editor stays open on failure');
ok(!r.disabled, 'and the Save button works again');
ok(!r.toasts.some(t => /updated/i.test(t)), 'a failed save is not reported as success');

// ── the owner's next save must not undo it ──────────────────────────────
// Both save paths rebuilt the title from the category every time, so an
// admin's retitle survived only until the owner touched that list.
r = await page.evaluate(() => {
  const t = (cat, list) => window.listTitleForSave(cat, list);
  return {
    fresh:    t('Best Fruit', null),
    untouched: t('Best Fruit', { n: 'Top 10 Best Fruit', category: 'Best Fruit' }),
    custom:   t('Best Fruit', { n: 'Top 10 Fruit, Ranked', category: 'Best Fruit' }),
    recategorised: t('Best Snacks', { n: 'Top 10 Fruit, Ranked', category: 'Best Fruit' }),
    nameless: t('Best Fruit', { n: '', category: 'Best Fruit' }),
    fromDbShape: t('Best Fruit', { name: 'Top 10 Fruit, Ranked', category: 'Best Fruit' }),
  };
});
ok(r.fresh === 'Top 10 Best Fruit', `a new list derives its title (${r.fresh})`);
ok(r.untouched === 'Top 10 Best Fruit', `an uncustomised title is still derived (${r.untouched})`);
ok(r.custom === 'Top 10 Fruit, Ranked',
  `an admin's retitle SURVIVES the owner's next save (${r.custom})`);
ok(r.recategorised === 'Top 10 Best Snacks',
  `but changing the category drops a title that no longer describes it (${r.recategorised})`);
ok(r.nameless === 'Top 10 Best Fruit', `a nameless row falls back to the derived title (${r.nameless})`);
ok(r.fromDbShape === 'Top 10 Fruit, Ranked', 'and it reads a raw database row too');

await browser.close();
console.log(fails.length ? `\n${fails.length} FAILURES` : '\nall checks passed');
process.exit(fails.length ? 1 : 0);
