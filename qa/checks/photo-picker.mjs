// Photo pickers must offer the photo library.
//
// A user reported that when first adding a profile photo they could not get
// to their photo library. The onboarding step carried capture="user", which
// does not mean "offer the camera" - it means "use the camera and nothing
// else". On iOS Safari and Android Chrome it opens the front camera
// directly with no route to the library, while the screen underneath said
// "Take a picture or upload one" and "choose from your library".
//
// Only that one input had it, which is why editing a photo later worked and
// only the FIRST one was broken - the hardest kind of report to place.
import { launch } from './_browser.mjs';
const browser = await launch();
const fails = [];
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails.push(m); };

const page = await browser.newPage({ viewport: { width: 430, height: 950 } });
await page.goto('http://localhost:8899/?skipIntro=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.renderOnbStep === 'function'
                              || typeof window.onbPhotoChange === 'function', { timeout: 20000 });

// ── every picker in the static markup ───────────────────────────────────
const statics = await page.evaluate(() =>
  [...document.querySelectorAll('input[type="file"]')].map(i => ({
    accept: i.getAttribute('accept'),
    capture: i.getAttribute('capture'),
    onchange: (i.getAttribute('onchange') || '').slice(0, 40),
  })));
ok(statics.length > 0, `the page has file inputs to check (${statics.length})`);
ok(statics.every(i => i.capture === null),
  `none of them force the camera (${JSON.stringify(statics.filter(i => i.capture).map(i => i.onchange))})`);

// ── the onboarding photo step, which is the one that was broken ─────────
const onb = await page.evaluate(() => {
  window.myProfile = { id: 'u1', display_name: 'Lisa Mercer', handle: 'lisa', photo: null };
  window.userId = 'u1';
  const body = document.getElementById('onb-body');
  if (!body) return { rendered: false };
  // Step 5 is the photo step. Driven by its real renderer rather than by
  // walking the whole flow, so this check does not depend on the earlier
  // steps' validation.
  window.renderOnbStep5(body);
  const input = body.querySelector('input[type="file"]');
  return {
    rendered: !!input,
    capture: input ? input.getAttribute('capture') : null,
    accept: input ? input.getAttribute('accept') : null,
    text: body.innerText,
  };
});

ok(onb.rendered, 'the onboarding photo step renders a file input');
ok(onb.capture === null,
  `it does not force the camera (capture=${JSON.stringify(onb.capture)})`);
ok(onb.accept === 'image/*', `and still restricts to images (${onb.accept})`);
ok(/library/i.test(onb.text),
  'the copy offers the library, which is now true rather than a promise the markup broke');

await browser.close();
console.log(fails.length ? `\n${fails.length} FAILURES` : '\nall checks passed');
process.exit(fails.length ? 1 : 0);
