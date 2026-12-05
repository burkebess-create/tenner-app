package com.myhome.tvlauncher;

import android.accessibilityservice.AccessibilityService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.accessibility.AccessibilityEvent;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Google TV doesn't let you pick a different home screen, so this service watches for the built-in
 * home screen coming to the front (Home button, boot, closing an app) and opens My Home instead.
 * It also puts up the PIN screen when a locked app opens. It only looks at which app's window
 * opened; it never reads what is on screen.
 */
public class HomeButtonService extends AccessibilityService {

    private final Set<String> systemHomes = new HashSet<>();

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
            if (!PinActivity.showing) {
                startActivity(PinActivity.intent(this, PinActivity.MODE_UNLOCK, pkg, null));
            }
            return;
        }
        if (!systemHomes.contains(pkg)) return;
        Intent i = new Intent(this, HomeActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                        | Intent.FLAG_ACTIVITY_NO_ANIMATION);
        startActivity(i);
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
