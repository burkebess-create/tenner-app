package com.myhome.tvlauncher;

import android.content.Context;
import android.content.SharedPreferences;

import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/** Which apps are locked, the PIN (stored only as a salted hash), and which apps are unlocked right now. */
final class AppLock {
    private static final String PREFS = "app_lock";
    private static final String[] DEFAULT_LOCKED = {
            "com.google.android.youtube.tv", "com.google.android.youtube.googletv", "com.google.android.youtube",
            "com.instagram.android", "com.instagram.lite",
            "com.android.tv.settings", "com.android.settings",
    };
    /** An unlock lasts until you return to the home screen, or at most this long. */
    private static final long UNLOCK_MAX_MS = 4 * 60 * 60 * 1000L;

    private static final Map<String, Long> unlockedAt = new HashMap<>();

    private AppLock() { }

    private static SharedPreferences prefs(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!p.contains("locked")) {
            p.edit().putStringSet("locked", new HashSet<>(Arrays.asList(DEFAULT_LOCKED))).apply();
        }
        return p;
    }

    static boolean hasPin(Context c) { return prefs(c).contains("pin_hash"); }

    static void setPin(Context c, String pin) {
        byte[] salt = new byte[16];
        new SecureRandom().nextBytes(salt);
        String s = hex(salt);
        prefs(c).edit().putString("pin_salt", s).putString("pin_hash", hash(s, pin)).apply();
    }

    static boolean checkPin(Context c, String pin) {
        SharedPreferences p = prefs(c);
        String salt = p.getString("pin_salt", null), h = p.getString("pin_hash", null);
        return salt != null && h != null && MessageDigest.isEqual(h.getBytes(), hash(salt, pin).getBytes());
    }

    static boolean isLocked(Context c, String pkg) {
        return pkg != null && prefs(c).getStringSet("locked", new HashSet<String>()).contains(pkg);
    }

    static void setLocked(Context c, String pkg, boolean locked) {
        Set<String> s = new HashSet<>(prefs(c).getStringSet("locked", new HashSet<String>()));
        if (locked) s.add(pkg); else s.remove(pkg);
        prefs(c).edit().putStringSet("locked", s).apply();
    }

    /** True if opening this app right now should ask for the PIN. */
    static synchronized boolean needsPin(Context c, String pkg) {
        if (!isLocked(c, pkg)) return false;
        if (Pause.locksPaused(c)) return false;
        Long t = unlockedAt.get(pkg);
        return t == null || System.currentTimeMillis() - t > UNLOCK_MAX_MS;
    }

    static synchronized void unlock(String pkg) { unlockedAt.put(pkg, System.currentTimeMillis()); }

    /** Called when the home screen comes back: everything locks again (except an app unlocked a moment ago). */
    static synchronized void relockAll() {
        long now = System.currentTimeMillis();
        for (java.util.Iterator<Map.Entry<String, Long>> it = unlockedAt.entrySet().iterator(); it.hasNext(); ) {
            if (now - it.next().getValue() > 5000) it.remove();
        }
    }

    private static String hash(String salt, String pin) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return hex(md.digest((salt + ":" + pin).getBytes("UTF-8")));
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }
}
