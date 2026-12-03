// Where Chromium lives is a property of the container image, not of this
// repository: the path moved from chromium-1194/chrome-linux to
// chromium-1243/chrome-linux64 when the image was rebuilt, and every check
// here failed to launch with "executable doesn't exist". Hardcoding the new
// one just defers that. Find it instead.
import { createRequire } from 'module';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';

const require = createRequire(import.meta.url);
export const { chromium } = require('/opt/node22/lib/node_modules/playwright/index.js');

function findChrome() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH || '/opt/pw-browsers';
  if (!existsSync(root)) return undefined;   // let Playwright use its own default
  // Newest build first, so a rebuilt image is picked up without an edit here.
  const dirs = readdirSync(root)
    .filter(d => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const p = join(root, d, sub);
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}

export const CHROME = findChrome();

export function launch(extra = {}) {
  return chromium.launch({
    ...(CHROME ? { executablePath: CHROME } : {}),
    args: ['--no-proxy-server', '--no-sandbox'],
    ...extra,
  });
}
