package com.myhome.tvlauncher;

import android.accessibilityservice.AccessibilityService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Google TV doesn't let you pick a different home screen, so this service watches for the built-in
 * home screen coming to the front (Home button, boot, closing an app) and opens My Home instead.
 * It also puts up the PIN screen when a locked app opens. It only looks at which app's window
 * opened and which app is in front; it never reads what is on screen.
 */
public class HomeButtonService extends AccessibilityService {

    private final Set<String> systemHomes = new HashSet<>();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable pendingLockCheck;

    @Override
    protected void onServiceConnected() {
        systemHomes.clear();
        // Known Google TV / Android TV home screens, plus whatever this TV reports as its home app.
        systemHomes.add("com.google.android.apps.tv.launcherx");
        systemHomes.add("com.google.android.tvlauncher");
        systemHomes.add("com.google.android.leanbacklauncher");
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        List<ResolveInfo> homes = getPackageManager().queryIntentActivities(home, PackageManager.MATCH_DEFAULT_ONLY);
        for (ResolveInfo ri : homes) {
            String pkg = ri.activityInfo.packageName;
            if (!pkg.equals(getPackageName()) && !pkg.startsWith("com.android.tv.settings")
                    && !pkg.equals("com.android.settings")) {
                systemHomes.add(pkg);
            }
        }
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence cs = event.getPackageName();
        if (cs == null) return;
        String pkg = cs.toString();
        if (pkg.equals(getPackageName())) return;

        // A locked app came to the front some other way (voice search, casting, another launcher):
        // cover it with the PIN screen.
        if (AppLock.needsPin(this, pkg)) {
            // Android also reports a window when an app is closing (e.g. Settings closing as you press
            // Home), so wait a moment and only ask for the PIN if that app is really in front.
            final String target = pkg;
            if (pendingLockCheck != null) handler.removeCallbacks(pendingLockCheck);
            pendingLockCheck = new Runnable() {
                @Override public void run() {
                    pendingLockCheck = null;
                    if (PinActivity.showing || !AppLock.needsPin(HomeButtonService.this, target)) return;
                    String front = frontPackage();
                    if (front != null && !front.equals(target)) return;
                    startActivity(PinActivity.intent(HomeButtonService.this, PinActivity.MODE_UNLOCK, target, null));
                }
            };
            handler.postDelayed(pendingLockCheck, 400);
            return;
        }
        // Something else came to the front: cancel any pending PIN check.
        if (pendingLockCheck != null) {
            handler.removeCallbacks(pendingLockCheck);
            pendingLockCheck = null;
        }
        if (!systemHomes.contains(pkg)) return;
        Intent i = new Intent(this, HomeActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                        | Intent.FLAG_ACTIVITY_NO_ANIMATION);
        startActivity(i);
    }

    /** Package name of the app window that is in front right now, or null if it can't be told. */
    private String frontPackage() {
        try {
            for (AccessibilityWindowInfo w : getWindows()) {
                if (w.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
                if (!w.isActive() && !w.isFocused()) continue;
                AccessibilityNodeInfo root = w.getRoot();
                if (root != null && root.getPackageName() != null) return root.getPackageName().toString();
            }
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root != null && root.getPackageName() != null) return root.getPackageName().toString();
        } catch (Exception ignored) { }
        return null;
    }

    @Override
    public void onInterrupt() { }

    static boolean isEnabled(Context ctx) {
        String enabled = Settings.Secure.getString(ctx.getContentResolver(),
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (TextUtils.isEmpty(enabled)) return false;
        String me = new ComponentName(ctx, HomeButtonService.class).flattenToString();
        String meShort = new ComponentName(ctx, HomeButtonService.class).flattenToShortString();
        for (String s : enabled.split(":")) {
            if (s.equalsIgnoreCase(me) || s.equalsIgnoreCase(meShort)) return true;
        }
        return false;
    }
}
