package com.myhome.tvlauncher;

import android.content.Context;
import android.content.SharedPreferences;

/** "Switch to Google TV home": pauses My Home taking over the Home button, and optionally the app locks. */
final class Pause {
    static final long FOREVER = Long.MAX_VALUE;
    private Pause() { }

    private static SharedPreferences p(Context c) { return c.getSharedPreferences("pause", Context.MODE_PRIVATE); }

    static void start(Context c, long durationMs, boolean locksToo) {
        long now = System.currentTimeMillis();
        long until = durationMs == FOREVER ? FOREVER : now + durationMs;
        p(c).edit().putLong("until", until).putLong("since", now).putBoolean("locks", locksToo).apply();
    }

    static void end(Context c) { p(c).edit().clear().apply(); }

    /** True while the Home button should go to the normal Google TV home screen. */
    static boolean homePaused(Context c) { return System.currentTimeMillis() < p(c).getLong("until", 0); }

    /** True while app locks are off too. */
    static boolean locksPaused(Context c) { return homePaused(c) && p(c).getBoolean("locks", false); }

    /** Milliseconds since the pause began (so opening My Home right as it hands over doesn't undo it). */
    static long age(Context c) { return System.currentTimeMillis() - p(c).getLong("since", 0); }
}
