package com.myhome.tvlauncher;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.media.tv.TvContract;
import android.media.tv.TvInputInfo;
import android.media.tv.TvInputManager;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.BaseAdapter;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** A clean, minimal TV home screen: one row of favorite apps plus an "All apps" panel. */
public class HomeActivity extends Activity {

    /**
     * Favorite apps, clockwise from the top. Each entry: display name, a word to look for in the
     * installed app's name (used if none of the known package names is installed), then package names.
     */
    private static final String[][] FAVORITES = {
            {"Netflix", "netflix", "com.netflix.ninja"},
            {"Disney+", "disney", "com.disney.disneyplus"},
            {"Peacock TV", "peacock", "com.peacocktv.peacockandroid"},
            {"Prime Video", "prime video", "com.amazon.amazonvideo.livingroom"},
            {"Hulu", "hulu", "com.hulu.livingroomplus", "com.hulu.plus"},
            {"BYU TV", "byu", "org.byutv.android", "com.byutv", "org.byutv"},
    };

    private static final int BG = Color.rgb(12, 12, 15);
    private static final int TILE_BG = Color.rgb(32, 32, 38);

    private FrameLayout root;
    private FrameLayout ring;
    private final List<View> ringTiles = new ArrayList<>();
    private int ringIndex = 0;
    private TextView centerName;
    private View allAppsPanel;
    private TextView hint;
    private GridView grid;
    private int gridIndex = 0;
    private static boolean askedForPin;

    // Ring geometry, in dp. The TV screen is about 960 x 540 dp.
    private static final int RING_RADIUS = 165;
    private static final int CIRCLE_SIZE = 100;

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        root.setClipChildren(false);
        setContentView(root);

        ring = new FrameLayout(this);
        ring.setClipChildren(false);
        root.addView(ring, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        hint = new TextView(this);
        hint.setTextColor(Color.argb(150, 255, 255, 255));
        hint.setTextSize(13);
        hint.setGravity(Gravity.CENTER);
        hint.setText("Tip: open All apps → \"Make Home button open this screen\" to replace the Google TV home screen.");
        FrameLayout.LayoutParams hp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        hp.topMargin = dp(24);
        root.addView(hint, hp);
    }

    @Override
    protected void onResume() {
        super.onResume();
        AppLock.relockAll();
        buildRing();
        if (allAppsPanel != null) {
            int keep = gridIndex;
            root.removeView(allAppsPanel);
            allAppsPanel = null;
            openAllApps();
            if (grid != null && keep < grid.getCount()) grid.setSelection(keep);
        }
        if (!AppLock.hasPin(this) && !askedForPin) {
            askedForPin = true;
            startActivity(PinActivity.intent(this, PinActivity.MODE_SETUP, null, null));
        }
        hint.setVisibility(HomeButtonService.isEnabled(this) ? View.GONE : View.VISIBLE);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        closeAllApps();
        focusRing(0);
    }

    @Override
    public void onBackPressed() {
        // A home screen has nowhere to go "back" to; Back just closes the All apps panel.
        closeAllApps();
    }

    // ---------- Ring of favorite apps ----------

    private void buildRing() {
        ring.removeAllViews();
        ringTiles.clear();
        PackageManager pm = getPackageManager();

        // Faint guide circle the apps sit on.
        View track = new View(this);
        GradientDrawable trackBg = new GradientDrawable();
        trackBg.setShape(GradientDrawable.OVAL);
        trackBg.setStroke(dp(1.5f), Color.argb(28, 255, 255, 255));
        track.setBackground(trackBg);
        ring.addView(track, new FrameLayout.LayoutParams(dp(RING_RADIUS * 2), dp(RING_RADIUS * 2), Gravity.CENTER));

        // Name of the selected app, in the middle of the ring.
        LinearLayout center = new LinearLayout(this);
        center.setOrientation(LinearLayout.VERTICAL);
        center.setGravity(Gravity.CENTER);
        centerName = new TextView(this);
        centerName.setTextColor(Color.WHITE);
        centerName.setTextSize(28);
        centerName.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        centerName.setGravity(Gravity.CENTER);
        center.addView(centerName);
        TextView sub = new TextView(this);
        sub.setText("OK to open");
        sub.setTextColor(Color.argb(110, 255, 255, 255));
        sub.setTextSize(13);
        sub.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sp.topMargin = dp(6);
        center.addView(sub, sp);
        ring.addView(center, new FrameLayout.LayoutParams(dp(200), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        for (String[] fav : FAVORITES) {
            final String pkg = findInstalled(fav);
            if (pkg == null) continue;
            Drawable icon = null;
            try { icon = pm.getApplicationIcon(pkg); } catch (PackageManager.NameNotFoundException ignored) { }
            View tile = makeCircle(fav[0], icon, null);
            tile.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { launch(pkg); }
            });
            tile.setOnLongClickListener(new View.OnLongClickListener() {
                @Override public boolean onLongClick(View v) { toggleLock(pkg); return true; }
            });
            if (AppLock.isLocked(this, pkg)) addLockBadge((FrameLayout) tile);
            ringTiles.add(tile);
        }
        View all = makeCircle("All apps", null, "⋯");
        all.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { openAllApps(); }
        });
        ringTiles.add(all);

        // Place the circles clockwise, starting at 12 o'clock.
        int n = ringTiles.size();
        for (int i = 0; i < n; i++) {
            double angle = Math.toRadians(-90 + i * 360.0 / n);
            View t = ringTiles.get(i);
            ring.addView(t, new FrameLayout.LayoutParams(dp(CIRCLE_SIZE), dp(CIRCLE_SIZE), Gravity.CENTER));
            t.setTranslationX((float) (Math.cos(angle) * dp(RING_RADIUS)));
            t.setTranslationY((float) (Math.sin(angle) * dp(RING_RADIUS)));
        }
        if (allAppsPanel == null) focusRing(Math.min(ringIndex, n - 1));
    }

    /** The installed package for a favorite: a known package name, else an app whose name matches. */
    private String findInstalled(String[] fav) {
        for (int i = 2; i < fav.length; i++) {
            if (launchIntentFor(fav[i]) != null) return fav[i];
        }
        PackageManager pm = getPackageManager();
        String[] categories = {Intent.CATEGORY_LEANBACK_LAUNCHER, Intent.CATEGORY_LAUNCHER};
        for (String cat : categories) {
            for (ResolveInfo ri : pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(cat), 0)) {
                String label = String.valueOf(ri.loadLabel(pm)).toLowerCase();
                if (label.contains(fav[1]) && !ri.activityInfo.packageName.equals(getPackageName())) {
                    return ri.activityInfo.packageName;
                }
            }
        }
        return null;
    }

    private void addLockBadge(FrameLayout circle) {
        TextView lock = new TextView(this);
        lock.setText("🔒");
        lock.setTextSize(15);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        lp.bottomMargin = dp(6);
        circle.addView(lock, lp);
    }

    private void toggleLock(String pkg) {
        if (pkg == null) return;
        startActivity(PinActivity.intent(this, PinActivity.MODE_TOGGLE, pkg, null));
    }

    private void focusRing(int i) {
        if (ringTiles.isEmpty()) return;
        int n = ringTiles.size();
        ringIndex = ((i % n) + n) % n;
        ringTiles.get(ringIndex).requestFocus();
    }

    /** One round button showing an app's icon (or a symbol). */
    private View makeCircle(final String label, Drawable icon, String symbol) {
        final FrameLayout circle = new FrameLayout(this);
        circle.setFocusable(true);
        final GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(TILE_BG);
        circle.setBackground(bg);
        circle.setClipToOutline(true);

        if (icon != null) {
            ImageView iv = new ImageView(this);
            iv.setImageDrawable(icon);
            iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
            circle.addView(iv, new FrameLayout.LayoutParams(dp(58), dp(58), Gravity.CENTER));
        } else {
            TextView sym = new TextView(this);
            sym.setText(symbol);
            sym.setTextColor(Color.WHITE);
            sym.setTextSize(34);
            sym.setGravity(Gravity.CENTER);
            circle.addView(sym, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }

        circle.setOnFocusChangeListener(new View.OnFocusChangeListener() {
            @Override public void onFocusChange(View v, boolean hasFocus) {
                float s = hasFocus ? 1.18f : 1f;
                circle.animate().scaleX(s).scaleY(s).setDuration(160).start();
                bg.setStroke(hasFocus ? dp(3) : 0, Color.WHITE);
                circle.setElevation(hasFocus ? dp(12) : 0);
                if (hasFocus) {
                    ringIndex = ringTiles.indexOf(circle);
                    centerName.setText(label);
                }
            }
        });
        return circle;
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        // On the ring, Right/Down go clockwise and Left/Up go counterclockwise, wrapping around.
        if (allAppsPanel == null && !ringTiles.isEmpty()) {
            int code = event.getKeyCode();
            int step = 0;
            if (code == KeyEvent.KEYCODE_DPAD_RIGHT || code == KeyEvent.KEYCODE_DPAD_DOWN) step = 1;
            if (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_UP) step = -1;
            if (step != 0) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) focusRing(ringIndex + step);
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    // ---------- All apps panel ----------

    private static class AppEntry {
        String label;
        Drawable image;
        boolean isBanner;
        Intent intent;
        String pkg; // null for shortcuts that can't be locked
    }

    private void openAllApps() {
        if (allAppsPanel != null) return;
        final List<AppEntry> apps = loadAllApps();

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackgroundColor(BG);
        panel.setPadding(dp(48), dp(32), dp(48), dp(16));
        panel.setClickable(true);

        TextView title = new TextView(this);
        title.setText("All apps");
        title.setTextColor(Color.WHITE);
        title.setTextSize(22);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        panel.addView(title);
        TextView sub = new TextView(this);
        sub.setText("Hold OK on an app to lock or unlock it");
        sub.setTextColor(Color.argb(120, 255, 255, 255));
        sub.setTextSize(13);
        panel.addView(sub);

        grid = new GridView(this);
        grid.setNumColumns(5);
        grid.setVerticalSpacing(dp(20));
        grid.setHorizontalSpacing(dp(20));
        grid.setPadding(dp(8), dp(20), dp(8), dp(20));
        grid.setClipToPadding(false);
        grid.setSelector(new GradientDrawable());
        grid.setDrawSelectorOnTop(false);
        grid.setAdapter(new BaseAdapter() {
            @Override public int getCount() { return apps.size(); }
            @Override public Object getItem(int i) { return apps.get(i); }
            @Override public long getItemId(int i) { return i; }
            @Override public View getView(int i, View convert, ViewGroup parent) {
                return gridCell(apps.get(i));
            }
        });
        grid.setOnItemClickListener(new android.widget.AdapterView.OnItemClickListener() {
            @Override public void onItemClick(android.widget.AdapterView<?> p, View v, int i, long id) {
                AppEntry a = apps.get(i);
                gridIndex = i;
                if (a.pkg != null && AppLock.needsPin(HomeActivity.this, a.pkg)) {
                    startActivity(PinActivity.intent(HomeActivity.this, PinActivity.MODE_UNLOCK, a.pkg, a.intent));
                } else {
                    start(a.intent);
                }
            }
        });
        grid.setOnItemLongClickListener(new android.widget.AdapterView.OnItemLongClickListener() {
            @Override public boolean onItemLongClick(android.widget.AdapterView<?> p, View v, int i, long id) {
                gridIndex = i;
                toggleLock(apps.get(i).pkg);
                return true;
            }
        });
        grid.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener() {
            View last;
            @Override public void onItemSelected(android.widget.AdapterView<?> p, View v, int i, long id) {
                gridIndex = i;
                if (last != null) highlight(last, false);
                highlight(v, true);
                last = v;
            }
            @Override public void onNothingSelected(android.widget.AdapterView<?> p) {
                if (last != null) highlight(last, false);
                last = null;
            }
        });
        panel.addView(grid, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        allAppsPanel = panel;
        root.addView(panel, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        grid.requestFocus();
    }

    private void highlight(View cell, boolean on) {
        View card = ((ViewGroup) cell).getChildAt(0);
        GradientDrawable bg = (GradientDrawable) card.getBackground();
        bg.setStroke(on ? dp(3) : 0, Color.WHITE);
        float s = on ? 1.08f : 1f;
        cell.animate().scaleX(s).scaleY(s).setDuration(120).start();
    }

    private View gridCell(AppEntry app) {
        LinearLayout cell = new LinearLayout(this);
        cell.setOrientation(LinearLayout.VERTICAL);
        cell.setGravity(Gravity.CENTER_HORIZONTAL);

        FrameLayout card = new FrameLayout(this);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(TILE_BG);
        bg.setCornerRadius(dp(10));
        card.setBackground(bg);
        card.setClipToOutline(true);
        cell.addView(card, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(84)));

        ImageView iv = new ImageView(this);
        iv.setImageDrawable(app.image);
        if (app.isBanner) {
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            card.addView(iv, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        } else {
            card.addView(iv, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER));
        }

        TextView name = new TextView(this);
        name.setText(app.pkg != null && AppLock.isLocked(this, app.pkg) ? "🔒 " + app.label : app.label);
        name.setTextColor(Color.argb(220, 255, 255, 255));
        name.setTextSize(13);
        name.setSingleLine(true);
        name.setEllipsize(TextUtils.TruncateAt.END);
        name.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        np.topMargin = dp(8);
        cell.addView(name, np);
        return cell;
    }

    private List<AppEntry> loadAllApps() {
        PackageManager pm = getPackageManager();
        List<AppEntry> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        seen.add(getPackageName());

        String[] categories = {Intent.CATEGORY_LEANBACK_LAUNCHER, Intent.CATEGORY_LAUNCHER};
        for (String cat : categories) {
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(cat);
            for (ResolveInfo ri : pm.queryIntentActivities(q, 0)) {
                ActivityInfo ai = ri.activityInfo;
                if (!seen.add(ai.packageName)) continue;
                AppEntry e = new AppEntry();
                e.label = String.valueOf(ri.loadLabel(pm));
                e.pkg = ai.packageName;
                Drawable banner = ai.loadBanner(pm);
                if (banner == null) banner = ai.applicationInfo.loadBanner(pm);
                e.isBanner = banner != null;
                e.image = banner != null ? banner : ri.loadIcon(pm);
                e.intent = new Intent(Intent.ACTION_MAIN).addCategory(cat)
                        .setComponent(new ComponentName(ai.packageName, ai.name))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
                out.add(e);
            }
        }
        Collections.sort(out, new Comparator<AppEntry>() {
            @Override public int compare(AppEntry a, AppEntry b) { return a.label.compareToIgnoreCase(b.label); }
        });
        out.addAll(0, loadInputs());

        // Two shortcuts at the end: TV settings, and the switch that makes the Home button open this screen.
        AppEntry settings = new AppEntry();
        settings.label = "Settings";
        settings.image = getDrawable(android.R.drawable.ic_menu_preferences);
        settings.intent = new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ResolveInfo sr = pm.resolveActivity(settings.intent, 0);
        if (sr != null) settings.pkg = sr.activityInfo.packageName;
        out.add(settings);

        AppEntry pin = new AppEntry();
        pin.label = AppLock.hasPin(this) ? "Change app-lock PIN" : "Set up app lock";
        pin.image = getDrawable(android.R.drawable.ic_lock_lock);
        pin.intent = PinActivity.intent(this,
                AppLock.hasPin(this) ? PinActivity.MODE_CHANGE : PinActivity.MODE_SETUP, null, null);
        out.add(pin);

        AppEntry homeBtn = new AppEntry();
        homeBtn.label = HomeButtonService.isEnabled(this)
                ? "Home button: on (tap to change)" : "Make Home button open this screen";
        homeBtn.image = getDrawable(android.R.drawable.ic_menu_revert);
        homeBtn.intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        out.add(homeBtn);
        return out;
    }

    /**
     * The TV's HDMI inputs (Blu-ray player, game console...), shown first in All apps. Where a port
     * reports the device plugged into it (HDMI-CEC), that device's name is used instead of "HDMI 2".
     */
    private List<AppEntry> loadInputs() {
        List<AppEntry> out = new ArrayList<>();
        TvInputManager tim = (TvInputManager) getSystemService(Context.TV_INPUT_SERVICE);
        if (tim == null) return out;
        List<TvInputInfo> all;
        try {
            all = tim.getTvInputList();
        } catch (Exception e) {
            return out;
        }
        Set<String> parentsWithDevices = new HashSet<>();
        for (TvInputInfo info : all) {
            if (info.getParentId() != null) parentsWithDevices.add(info.getParentId());
        }
        for (TvInputInfo info : all) {
            if (!info.isPassthroughInput() || info.isHidden(this)) continue;
            if (parentsWithDevices.contains(info.getId())) continue; // show the device, not the bare port
            CharSequence label = info.loadCustomLabel(this);
            if (label == null || label.length() == 0) label = info.loadLabel(this);
            AppEntry e = new AppEntry();
            e.label = "Input: " + label;
            Drawable icon = null;
            try { icon = info.loadIcon(this); } catch (Exception ignored) { }
            e.image = icon != null ? icon : getDrawable(android.R.drawable.ic_menu_slideshow);
            e.intent = new Intent(Intent.ACTION_VIEW, TvContract.buildChannelUriForPassthroughInput(info.getId()))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            out.add(e);
        }
        return out;
    }

    private void closeAllApps() {
        if (allAppsPanel == null) return;
        root.removeView(allAppsPanel);
        allAppsPanel = null;
        focusRing(ringTiles.size() - 1);
    }

    // ---------- Launching ----------

    private Intent launchIntentFor(String pkg) {
        PackageManager pm = getPackageManager();
        Intent i = pm.getLeanbackLaunchIntentForPackage(pkg);
        if (i == null) i = pm.getLaunchIntentForPackage(pkg);
        return i;
    }

    private void launch(String pkg) {
        if (AppLock.needsPin(this, pkg)) {
            startActivity(PinActivity.intent(this, PinActivity.MODE_UNLOCK, pkg, null));
            return;
        }
        Intent i = launchIntentFor(pkg);
        if (i != null) start(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED));
    }

    private void start(Intent i) {
        try {
            startActivity(i);
        } catch (Exception e) {
            Toast.makeText(this, "Couldn't open that app", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // Menu key on the remote opens All apps too.
        if (keyCode == KeyEvent.KEYCODE_MENU && allAppsPanel == null) {
            openAllApps();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

}
