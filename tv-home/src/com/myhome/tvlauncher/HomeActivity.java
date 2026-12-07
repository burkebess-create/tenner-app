package com.myhome.tvlauncher;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.SearchManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.media.tv.TvContract;
import android.media.tv.TvInputInfo;
import android.media.tv.TvInputManager;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Log;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A minimal TV home screen: a circle of favorite apps (navigated clockwise) plus an All apps panel.
 * Hold OK on any app for options: add to / remove from the circle, move, hide, lock.
 */
public class HomeActivity extends Activity {

    /**
     * The starting circle, clockwise from the top, used until you change it. Each entry: display
     * name, a word to look for in the installed app's name, then the package names it may use.
     */
    private static final String[][] DEFAULT_CIRCLE = {
            {"Netflix", "netflix", "com.netflix.ninja"},
            {"Disney+", "disney", "com.disney.disneyplus"},
            {"Peacock TV", "peacock", "com.peacocktv.peacockandroid"},
            {"Prime Video", "prime video", "com.amazon.amazonvideo.livingroom"},
            {"Hulu", "hulu", "com.hulu.livingroomplus", "com.hulu.plus"},
            {"BYU TV", "byu", "org.byutv.android", "com.byutv", "org.byutv"},
    };

    private static final int MAX_CIRCLE = 10;
    private static final int COLS = 5;
    private static final int REQ_VERIFY = 1;

    private static final int BG = Color.rgb(12, 12, 15);
    private static final int TILE_BG = Color.rgb(32, 32, 38);
    /** How much to darken the background picture: 0 = not at all, 255 = black. */
    private static final int BG_DIM = 105;
    private static final int ACCENT = Color.rgb(64, 156, 255);

    // Ring geometry, in dp. The TV screen is about 960 x 540 dp.
    private static final int RING_RADIUS = 150;
    private static final int RING_SHIFT_DOWN = 24; // makes room for the search bar

    /** Something that can be opened: an app, an HDMI input, or a shortcut. */
    private static class Item {
        String key;       // "app:<package>", "input:<id>", "special:settings" or "fixed:..." for built-in entries
        String label;
        Drawable icon;    // square icon, used on the circle
        Drawable banner;  // TV banner if the app has one, used in All apps
        Intent intent;
        String pkg;       // package to check for an app lock; null if it can't be locked
        boolean fixed;    // built-in entries at the end of All apps: can't be moved, hidden or put on the circle
        Runnable action;  // for fixed entries that do something instead of opening an intent
    }

    private FrameLayout root;
    private FrameLayout ring;
    private final List<View> ringTiles = new ArrayList<>();
    private final List<Item> ringItems = new ArrayList<>();
    private int ringIndex = 0;
    private TextView centerName, centerSub;
    private View allAppsPanel;
    private TextView panelSub;
    private TextView hint;
    private EditText searchBar;
    private View settingsBtn, switchBtn;
    private GridView grid;
    private BaseAdapter gridAdapter;
    private final List<Item> gridItems = new ArrayList<>();
    private int gridIndex = 0;
    private View selectedCell;
    private static boolean askedForPin;

    private String movingKey;          // item being moved, or null
    private boolean movingOnCircle;
    private boolean swallowNextOkUp;
    private Runnable afterPin;

    private Map<String, Item> items = new LinkedHashMap<>();

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    // ---------- Saved layout ----------

    private SharedPreferences layout() { return getSharedPreferences("layout", MODE_PRIVATE); }

    private List<String> readList(String name) {
        String s = layout().getString(name, null);
        List<String> out = new ArrayList<>();
        if (s == null || s.isEmpty()) return out;
        out.addAll(Arrays.asList(s.split("\n")));
        return out;
    }

    private void writeList(String name, List<String> list) {
        layout().edit().putString(name, TextUtils.join("\n", list)).apply();
    }

    private Set<String> hidden() { return new HashSet<>(layout().getStringSet("hidden", new HashSet<String>())); }

    private void writeHidden(Set<String> s) { layout().edit().putStringSet("hidden", s).apply(); }

    private List<String> circleKeys() {
        if (!layout().contains("circle")) {
            List<String> start = new ArrayList<>();
            for (String[] fav : DEFAULT_CIRCLE) {
                String pkg = findInstalled(fav);
                if (pkg != null) start.add("app:" + pkg);
            }
            writeList("circle", start);
            return start;
        }
        return readList("circle");
    }

    // ---------- Lifecycle ----------

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        root.setClipChildren(false);
        setContentView(root);

        // Background picture, darkened a little so the circles and text stay easy to read.
        ImageView bgImage = new ImageView(this);
        bgImage.setImageResource(R.drawable.bg_home);
        bgImage.setScaleType(ImageView.ScaleType.CENTER_CROP);
        root.addView(bgImage, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        View dim = new View(this);
        dim.setBackgroundColor(Color.argb(BG_DIM, 0, 0, 0));
        root.addView(dim, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        ring = new FrameLayout(this);
        ring.setClipChildren(false);
        root.addView(ring, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ring.setTranslationY(dp(RING_SHIFT_DOWN));

        searchBar = makeSearchBar();
        FrameLayout.LayoutParams sbp = new FrameLayout.LayoutParams(dp(440), dp(44),
                Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        sbp.topMargin = dp(22);
        root.addView(searchBar, sbp);

        // Quick buttons, top right: Settings and Switch to Google TV home (both ask for the PIN).
        LinearLayout quick = new LinearLayout(this);
        quick.setOrientation(LinearLayout.HORIZONTAL);
        settingsBtn = makeQuickButton(R.drawable.ic_gear, "Settings", new Runnable() {
            @Override public void run() {
                requirePin(new Runnable() { @Override public void run() { openSettingsUnlocked(); } });
            }
        });
        switchBtn = makeQuickButton(android.R.drawable.ic_menu_rotate, "Switch to Google TV home", new Runnable() {
            @Override public void run() {
                requirePin(new Runnable() { @Override public void run() { chooseNormalMode(); } });
            }
        });
        LinearLayout.LayoutParams qp = new LinearLayout.LayoutParams(dp(44), dp(44));
        qp.leftMargin = dp(12);
        quick.addView(settingsBtn, qp);
        quick.addView(switchBtn, new LinearLayout.LayoutParams(qp));
        FrameLayout.LayoutParams qlp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.RIGHT);
        qlp.topMargin = dp(22);
        qlp.rightMargin = dp(40);
        root.addView(quick, qlp);

        hint = new TextView(this);
        hint.setTextColor(Color.argb(150, 255, 255, 255));
        hint.setTextSize(13);
        hint.setGravity(Gravity.CENTER);
        hint.setShadowLayer(dp(4), 0, dp(1), Color.BLACK);
        hint.setText("Tip: open All apps → \"Make Home button open this screen\" to replace the Google TV home screen.");
        FrameLayout.LayoutParams hp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        hp.bottomMargin = dp(12);
        root.addView(hint, hp);
    }

    @Override
    protected void onResume() {
        super.onResume();
        AppLock.relockAll();
        if (Pause.homePaused(this) && Pause.age(this) > 4000) {
            // Opening My Home while switched to Google TV home turns My Home back on.
            Pause.end(this);
            Toast.makeText(this, "Welcome back: My Home is on again", Toast.LENGTH_SHORT).show();
        }
        refresh();
        if (!AppLock.hasPin(this) && !askedForPin) {
            askedForPin = true;
            startActivity(PinActivity.intent(this, PinActivity.MODE_SETUP, null, null));
        }
        hint.setVisibility(HomeButtonService.isEnabled(this) ? View.GONE : View.VISIBLE);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        endMove();
        closeAllApps();
        focusRing(0);
    }

    @Override
    public void onBackPressed() {
        if (movingKey != null) { endMove(); return; }
        if (searchBar.hasFocus() || settingsBtn.hasFocus() || switchBtn.hasFocus()) { focusRing(ringIndex); return; }
        // A home screen has nowhere to go "back" to; Back just closes the All apps panel.
        closeAllApps();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_VERIFY) {
            Runnable r = afterPin;
            afterPin = null;
            if (resultCode == RESULT_OK && r != null) r.run();
        }
    }

    /** Ask for the PIN, then run the action. */
    private void requirePin(Runnable action) {
        afterPin = action;
        startActivityForResult(PinActivity.verifyIntent(this), REQ_VERIFY);
    }

    /** Reload apps and redraw the circle and (if open) All apps. */
    private void refresh() {
        items = loadItems();
        buildRing();
        if (allAppsPanel != null) fillGrid();
    }

    // ---------- Loading apps and inputs ----------

    private Map<String, Item> loadItems() {
        PackageManager pm = getPackageManager();
        List<Item> apps = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        seen.add(getPackageName());

        String[] categories = {Intent.CATEGORY_LEANBACK_LAUNCHER, Intent.CATEGORY_LAUNCHER};
        for (String cat : categories) {
            for (ResolveInfo ri : pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(cat), 0)) {
                ActivityInfo ai = ri.activityInfo;
                if (!seen.add(ai.packageName)) continue;
                Item e = new Item();
                e.key = "app:" + ai.packageName;
                e.label = String.valueOf(ri.loadLabel(pm));
                e.pkg = ai.packageName;
                e.icon = ri.loadIcon(pm);
                Drawable banner = ai.loadBanner(pm);
                if (banner == null) banner = ai.applicationInfo.loadBanner(pm);
                e.banner = banner;
                e.intent = new Intent(Intent.ACTION_MAIN).addCategory(cat)
                        .setComponent(new ComponentName(ai.packageName, ai.name))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
                apps.add(e);
            }
        }
        Collections.sort(apps, new Comparator<Item>() {
            @Override public int compare(Item a, Item b) { return a.label.compareToIgnoreCase(b.label); }
        });

        Map<String, Item> out = new LinkedHashMap<>();
        for (Item i : loadInputs()) out.put(i.key, i);
        for (Item i : apps) out.put(i.key, i);

        Item settings = new Item();
        settings.key = "special:settings";
        settings.label = "Settings";
        settings.icon = getDrawable(R.drawable.ic_gear);
        settings.intent = new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ResolveInfo sr = pm.resolveActivity(settings.intent, 0);
        if (sr != null) settings.pkg = sr.activityInfo.packageName;
        out.put(settings.key, settings);
        return out;
    }

    /**
     * The TV's HDMI inputs (Blu-ray player, game console...). Where a port reports the device plugged
     * into it (HDMI-CEC), that device's name is used instead of "HDMI 2".
     */
    private List<Item> loadInputs() {
        List<Item> out = new ArrayList<>();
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
            Item e = new Item();
            e.key = "input:" + info.getId();
            e.label = "Input: " + label;
            Drawable icon = null;
            try { icon = info.loadIcon(this); } catch (Exception ignored) { }
            e.icon = icon != null ? icon : getDrawable(android.R.drawable.ic_menu_slideshow);
            e.intent = new Intent(Intent.ACTION_VIEW, TvContract.buildChannelUriForPassthroughInput(info.getId()))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            out.add(e);
        }
        return out;
    }

    /** The installed package for a default favorite: a known package name, else an app whose name matches. */
    private String findInstalled(String[] fav) {
        PackageManager pm = getPackageManager();
        for (int i = 2; i < fav.length; i++) {
            if (pm.getLeanbackLaunchIntentForPackage(fav[i]) != null || pm.getLaunchIntentForPackage(fav[i]) != null) {
                return fav[i];
            }
        }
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

    // ---------- The circle ----------

    private void buildRing() {
        ring.removeAllViews();
        ringTiles.clear();
        ringItems.clear();

        View track = new View(this);
        GradientDrawable trackBg = new GradientDrawable();
        trackBg.setShape(GradientDrawable.OVAL);
        trackBg.setStroke(dp(1.5f), Color.argb(28, 255, 255, 255));
        track.setBackground(trackBg);
        ring.addView(track, new FrameLayout.LayoutParams(dp(RING_RADIUS * 2), dp(RING_RADIUS * 2), Gravity.CENTER));

        LinearLayout center = new LinearLayout(this);
        center.setOrientation(LinearLayout.VERTICAL);
        center.setGravity(Gravity.CENTER);
        centerName = new TextView(this);
        centerName.setTextColor(Color.WHITE);
        centerName.setTextSize(26);
        centerName.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        centerName.setGravity(Gravity.CENTER);
        centerName.setShadowLayer(dp(6), 0, dp(1), Color.argb(220, 0, 0, 0));
        center.addView(centerName);
        centerSub = new TextView(this);
        centerSub.setTextColor(Color.argb(110, 255, 255, 255));
        centerSub.setTextSize(13);
        centerSub.setGravity(Gravity.CENTER);
        centerSub.setShadowLayer(dp(5), 0, dp(1), Color.argb(230, 0, 0, 0));
        centerSub.setTextColor(Color.argb(190, 255, 255, 255));
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sp.topMargin = dp(6);
        center.addView(centerSub, sp);
        ring.addView(center, new FrameLayout.LayoutParams(dp(220), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        Set<String> hid = hidden();
        for (String key : circleKeys()) {
            Item it = items.get(key);
            if (it == null || hid.contains(key)) continue; // uninstalled or hidden
            ringItems.add(it);
        }
        Item all = new Item();
        all.key = "fixed:all";
        all.label = "All apps";
        all.fixed = true;
        ringItems.add(all);

        int n = ringItems.size();
        // Shrink the circles as more are added so neighbors never overlap.
        int size = (int) Math.min(100, 2 * RING_RADIUS * Math.sin(Math.PI / Math.max(n, 3)) / 1.3);
        for (int i = 0; i < n; i++) {
            final Item it = ringItems.get(i);
            View tile = makeCircle(it, size);
            double angle = Math.toRadians(-90 + i * 360.0 / n);
            ring.addView(tile, new FrameLayout.LayoutParams(dp(size), dp(size), Gravity.CENTER));
            tile.setTranslationX((float) (Math.cos(angle) * dp(RING_RADIUS)));
            tile.setTranslationY((float) (Math.sin(angle) * dp(RING_RADIUS)));
            ringTiles.add(tile);
        }
        if (allAppsPanel == null) {
            int idx = ringIndex;
            if (movingKey != null && movingOnCircle) idx = indexOfKey(ringItems, movingKey);
            focusRing(Math.max(0, Math.min(idx, n - 1)));
        }
        updateCenterText();
    }

    private void updateCenterText() {
        if (centerName == null || ringItems.isEmpty()) return;
        if (movingKey != null && movingOnCircle) {
            Item it = items.get(movingKey);
            centerName.setText("Moving " + (it != null ? it.label : ""));
            centerSub.setText("Arrows to move · OK to place");
        } else {
            int i = Math.max(0, Math.min(ringIndex, ringItems.size() - 1));
            centerName.setText(ringItems.get(i).label);
            centerSub.setText(ringIndex == 0 ? "Up for search & settings" : "OK to open · hold OK for options");
        }
    }

    private void focusRing(int i) {
        if (ringTiles.isEmpty()) return;
        int n = ringTiles.size();
        ringIndex = ((i % n) + n) % n;
        ringTiles.get(ringIndex).requestFocus();
    }

    private View makeCircle(final Item it, int size) {
        final FrameLayout circle = new FrameLayout(this);
        circle.setFocusable(true);
        final GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(TILE_BG);
        circle.setBackground(bg);
        circle.setClipToOutline(true);

        if (it.icon != null) {
            ImageView iv = new ImageView(this);
            iv.setImageDrawable(it.icon);
            iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
            int s = Math.round(size * 0.58f);
            circle.addView(iv, new FrameLayout.LayoutParams(dp(s), dp(s), Gravity.CENTER));
        } else {
            TextView sym = new TextView(this);
            sym.setText("⋯");
            sym.setTextColor(Color.WHITE);
            sym.setTextSize(Math.max(20, size / 3f));
            sym.setGravity(Gravity.CENTER);
            circle.addView(sym, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        if (it.pkg != null && AppLock.isLocked(this, it.pkg)) {
            TextView lock = new TextView(this);
            lock.setText("🔒");
            lock.setTextSize(size > 80 ? 15 : 12);
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
            lp.bottomMargin = dp(size > 80 ? 6 : 3);
            circle.addView(lock, lp);
        }

        final boolean moving = it.key.equals(movingKey) && movingOnCircle;
        circle.setOnFocusChangeListener(new View.OnFocusChangeListener() {
            @Override public void onFocusChange(View v, boolean hasFocus) {
                float s = hasFocus ? 1.18f : 1f;
                circle.animate().scaleX(s).scaleY(s).setDuration(160).start();
                bg.setStroke(hasFocus || moving ? dp(3) : 0, moving ? ACCENT : Color.WHITE);
                circle.setElevation(hasFocus ? dp(12) : 0);
                if (hasFocus) {
                    ringIndex = ringTiles.indexOf(circle);
                    updateCenterText();
                }
            }
        });
        if (moving) bg.setStroke(dp(3), ACCENT);

        circle.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                if (it.key.equals("fixed:all")) openAllApps(); else open(it);
            }
        });
        circle.setOnLongClickListener(new View.OnLongClickListener() {
            @Override public boolean onLongClick(View v) {
                if (!it.fixed) showOptions(it, true);
                return true;
            }
        });
        return circle;
    }

    // ---------- All apps ----------

    private void openAllApps() {
        if (allAppsPanel != null) return;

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
        panelSub = new TextView(this);
        panelSub.setTextColor(Color.argb(120, 255, 255, 255));
        panelSub.setTextSize(13);
        panel.addView(panelSub);

        grid = new GridView(this);
        grid.setNumColumns(COLS);
        grid.setVerticalSpacing(dp(20));
        grid.setHorizontalSpacing(dp(20));
        grid.setPadding(dp(8), dp(20), dp(8), dp(20));
        grid.setClipToPadding(false);
        grid.setSelector(new GradientDrawable());
        grid.setDrawSelectorOnTop(false);
        gridAdapter = new BaseAdapter() {
            @Override public int getCount() { return gridItems.size(); }
            @Override public Object getItem(int i) { return gridItems.get(i); }
            @Override public long getItemId(int i) { return i; }
            @Override public View getView(int i, View convert, ViewGroup parent) { return gridCell(gridItems.get(i)); }
        };
        grid.setAdapter(gridAdapter);
        grid.setOnItemClickListener(new android.widget.AdapterView.OnItemClickListener() {
            @Override public void onItemClick(android.widget.AdapterView<?> p, View v, int i, long id) {
                gridIndex = i;
                Item it = gridItems.get(i);
                if (it.action != null) it.action.run(); else open(it);
            }
        });
        grid.setOnItemLongClickListener(new android.widget.AdapterView.OnItemLongClickListener() {
            @Override public boolean onItemLongClick(android.widget.AdapterView<?> p, View v, int i, long id) {
                gridIndex = i;
                Item it = gridItems.get(i);
                if (!it.fixed) showOptions(it, false);
                return true;
            }
        });
        grid.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(android.widget.AdapterView<?> p, View v, int i, long id) {
                gridIndex = i;
                if (selectedCell != null) highlight(selectedCell, false);
                highlight(v, true);
                selectedCell = v;
            }
            @Override public void onNothingSelected(android.widget.AdapterView<?> p) {
                if (selectedCell != null) highlight(selectedCell, false);
                selectedCell = null;
            }
        });
        panel.addView(grid, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        allAppsPanel = panel;
        root.addView(panel, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        fillGrid();
        grid.requestFocus();
    }

    /** All apps: your saved order first, new apps after it, then the built-in entries. */
    private void fillGrid() {
        Set<String> hid = hidden();
        List<Item> movable = new ArrayList<>();
        Set<String> placed = new HashSet<>();
        for (String key : readList("order")) {
            Item it = items.get(key);
            if (it != null && !hid.contains(key) && placed.add(key)) movable.add(it);
        }
        for (Item it : items.values()) {
            if (!hid.contains(it.key) && placed.add(it.key)) movable.add(it);
        }
        gridItems.clear();
        gridItems.addAll(movable);
        gridItems.addAll(fixedEntries(hid.size()));

        if (movingKey != null && !movingOnCircle) {
            Item it = items.get(movingKey);
            panelSub.setText("Moving " + (it != null ? it.label : "") + ": use the arrows, then press OK to place it");
            panelSub.setTextColor(ACCENT);
        } else {
            panelSub.setText("Hold OK on an app for options: add to circle, move, hide or lock");
            panelSub.setTextColor(Color.argb(120, 255, 255, 255));
        }
        selectedCell = null;
        gridAdapter.notifyDataSetChanged();
        int sel = movingKey != null && !movingOnCircle ? indexOfKey(gridItems, movingKey) : gridIndex;
        if (sel >= 0 && sel < gridItems.size()) grid.setSelection(sel);
    }

    private List<Item> fixedEntries(int hiddenCount) {
        List<Item> out = new ArrayList<>();
        final boolean hasPin = AppLock.hasPin(this);
        Item pin = new Item();
        pin.key = "fixed:pin";
        pin.fixed = true;
        pin.label = hasPin ? "Change app-lock PIN" : "Set up app lock";
        pin.icon = getDrawable(android.R.drawable.ic_lock_lock);
        pin.intent = PinActivity.intent(this, hasPin ? PinActivity.MODE_CHANGE : PinActivity.MODE_SETUP, null, null);
        out.add(pin);

        Item homeBtn = new Item();
        homeBtn.key = "fixed:homebutton";
        homeBtn.fixed = true;
        homeBtn.label = HomeButtonService.isEnabled(this)
                ? "Home button: on (tap to change)" : "Make Home button open this screen";
        homeBtn.icon = getDrawable(android.R.drawable.ic_menu_revert);
        homeBtn.intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        out.add(homeBtn);

        Item normal = new Item();
        normal.key = "fixed:normal";
        normal.fixed = true;
        normal.label = "Switch to Google TV home (PIN)";
        normal.icon = getDrawable(android.R.drawable.ic_menu_rotate);
        normal.action = new Runnable() {
            @Override public void run() {
                requirePin(new Runnable() { @Override public void run() { chooseNormalMode(); } });
            }
        };
        out.add(normal);

        if (hiddenCount > 0) {
            Item hiddenApps = new Item();
            hiddenApps.key = "fixed:hidden";
            hiddenApps.fixed = true;
            hiddenApps.label = "Hidden apps (" + hiddenCount + ")";
            hiddenApps.icon = getDrawable(android.R.drawable.ic_menu_view);
            hiddenApps.action = new Runnable() {
                @Override public void run() {
                    requirePin(new Runnable() { @Override public void run() { showHiddenApps(); } });
                }
            };
            out.add(hiddenApps);
        }
        return out;
    }

    private void highlight(View cell, boolean on) {
        if (cell == null) return;
        View card = ((ViewGroup) cell).getChildAt(0);
        GradientDrawable bg = (GradientDrawable) card.getBackground();
        boolean moving = movingKey != null && !movingOnCircle;
        bg.setStroke(on ? dp(3) : 0, moving ? ACCENT : Color.WHITE);
        float s = on ? (moving ? 1.12f : 1.08f) : 1f;
        cell.animate().scaleX(s).scaleY(s).setDuration(120).start();
    }

    private View gridCell(Item app) {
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
        if (app.banner != null) {
            iv.setImageDrawable(app.banner);
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            card.addView(iv, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        } else {
            iv.setImageDrawable(app.icon);
            card.addView(iv, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER));
        }

        boolean onCircle = !app.fixed && circleKeys().contains(app.key);
        TextView name = new TextView(this);
        String label = app.label;
        if (app.pkg != null && AppLock.isLocked(this, app.pkg)) label = "🔒 " + label;
        if (onCircle) label = "◉ " + label;
        name.setText(label);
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

    private void closeAllApps() {
        if (allAppsPanel == null) return;
        root.removeView(allAppsPanel);
        allAppsPanel = null;
        grid = null;
        selectedCell = null;
        focusRing(ringTiles.size() - 1);
    }

    // ---------- Options menu (hold OK) ----------

    private void showOptions(final Item it, final boolean fromCircle) {
        final List<String> labels = new ArrayList<>();
        final List<Runnable> actions = new ArrayList<>();
        final boolean onCircle = circleKeys().contains(it.key);

        if (onCircle) {
            labels.add("Remove from home circle");
            actions.add(new Runnable() { @Override public void run() { removeFromCircle(it); } });
        } else {
            labels.add("Add to home circle");
            actions.add(new Runnable() { @Override public void run() { addToCircle(it); } });
        }
        labels.add(fromCircle ? "Move around the circle" : "Move");
        actions.add(new Runnable() { @Override public void run() { startMove(it, fromCircle); } });
        if (!fromCircle) {
            labels.add("Hide (PIN)");
            actions.add(new Runnable() {
                @Override public void run() {
                    requirePin(new Runnable() { @Override public void run() { hide(it); } });
                }
            });
        }
        if (it.pkg != null) {
            labels.add(AppLock.isLocked(this, it.pkg) ? "Unlock (PIN)" : "Lock with PIN");
            actions.add(new Runnable() {
                @Override public void run() {
                    startActivity(PinActivity.intent(HomeActivity.this, PinActivity.MODE_TOGGLE, it.pkg, null));
                }
            });
        }

        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(it.label)
                .setItems(labels.toArray(new String[0]), new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface d, int which) { actions.get(which).run(); }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void addToCircle(Item it) {
        List<String> c = circleKeys();
        if (c.contains(it.key)) return;
        if (c.size() >= MAX_CIRCLE) {
            Toast.makeText(this, "The circle is full (" + MAX_CIRCLE + " apps). Remove one first.", Toast.LENGTH_LONG).show();
            return;
        }
        c.add(it.key);
        writeList("circle", c);
        Toast.makeText(this, it.label + " added to the home circle", Toast.LENGTH_SHORT).show();
        refresh();
    }

    private void removeFromCircle(Item it) {
        List<String> c = circleKeys();
        if (c.remove(it.key)) {
            writeList("circle", c);
            Toast.makeText(this, it.label + " removed from the home circle", Toast.LENGTH_SHORT).show();
            refresh();
        }
    }

    private void hide(Item it) {
        Set<String> h = hidden();
        h.add(it.key);
        writeHidden(h);
        removeFromCircleSilently(it.key);
        Toast.makeText(this, it.label + " is hidden. Find it under Hidden apps.", Toast.LENGTH_LONG).show();
        refresh();
    }

    private void removeFromCircleSilently(String key) {
        List<String> c = circleKeys();
        if (c.remove(key)) writeList("circle", c);
    }

    private void showHiddenApps() {
        final List<String> keys = new ArrayList<>(hidden());
        if (keys.isEmpty()) return;
        final List<String> labels = new ArrayList<>();
        for (String k : keys) {
            Item it = items.get(k);
            labels.add(it != null ? it.label : k.replaceFirst("^[a-z]+:", "") + " (not installed)");
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("Hidden apps: choose one to show it again")
                .setItems(labels.toArray(new String[0]), new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface d, int which) {
                        Set<String> h = hidden();
                        h.remove(keys.get(which));
                        writeHidden(h);
                        Toast.makeText(HomeActivity.this, labels.get(which) + " is back in All apps", Toast.LENGTH_SHORT).show();
                        refresh();
                    }
                })
                .setNegativeButton("Close", null)
                .show();
    }

    // ---------- Moving ----------

    private void startMove(Item it, boolean onCircle) {
        movingKey = it.key;
        movingOnCircle = onCircle;
        if (!onCircle && allAppsPanel != null) {
            // Save the current order so the moved app has a fixed place to move from.
            List<String> order = new ArrayList<>();
            for (Item g : gridItems) if (!g.fixed) order.add(g.key);
            writeList("order", order);
        }
        refresh();
    }

    private void endMove() {
        if (movingKey == null) return;
        movingKey = null;
        refresh();
    }

    /** Move the item being moved one step. Returns true if the key was handled. */
    private boolean moveStep(int keyCode) {
        if (movingOnCircle) {
            int step = 0;
            if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT || keyCode == KeyEvent.KEYCODE_DPAD_DOWN) step = 1;
            if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_UP) step = -1;
            if (step == 0) return false;
            // Work on the circle as shown (installed, not hidden), then save it.
            List<String> shown = new ArrayList<>();
            for (Item r : ringItems) if (!r.fixed) shown.add(r.key);
            int from = shown.indexOf(movingKey);
            if (from < 0 || shown.size() < 2) return true;
            int to = ((from + step) % shown.size() + shown.size()) % shown.size();
            shown.remove(from);
            shown.add(to, movingKey);
            // Keep any saved-but-not-shown entries (e.g. an app that's uninstalled for now) at the end.
            for (String k : circleKeys()) if (!shown.contains(k)) shown.add(k);
            writeList("circle", shown);
            buildRing();
            return true;
        } else {
            int delta = 0;
            if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) delta = 1;
            if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) delta = -1;
            if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) delta = COLS;
            if (keyCode == KeyEvent.KEYCODE_DPAD_UP) delta = -COLS;
            if (delta == 0) return false;
            List<String> order = new ArrayList<>();
            for (Item g : gridItems) if (!g.fixed) order.add(g.key);
            int from = order.indexOf(movingKey);
            if (from < 0) return true;
            int to = Math.max(0, Math.min(order.size() - 1, from + delta));
            if (to != from) {
                order.remove(from);
                order.add(to, movingKey);
                writeList("order", order);
                gridIndex = to;
                fillGrid();
            }
            return true;
        }
    }

    // ---------- Keys ----------

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        boolean ok = code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER
                || code == KeyEvent.KEYCODE_NUMPAD_ENTER;

        if (ok && event.getAction() == KeyEvent.ACTION_UP && swallowNextOkUp) {
            swallowNextOkUp = false;
            return true;
        }
        if (movingKey != null) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                if (ok || code == KeyEvent.KEYCODE_BACK) {
                    swallowNextOkUp = ok;
                    endMove();
                    return true;
                }
                if (moveStep(code)) return true;
            } else if (code == KeyEvent.KEYCODE_BACK) {
                return true;
            }
            if (code >= KeyEvent.KEYCODE_DPAD_UP && code <= KeyEvent.KEYCODE_DPAD_RIGHT) return true;
        }

        if (allAppsPanel == null && (settingsBtn.hasFocus() || switchBtn.hasFocus())) {
            // Top-right buttons: Left/Right between them and the search bar, Down back to the circle.
            boolean down = event.getAction() == KeyEvent.ACTION_DOWN;
            if (code == KeyEvent.KEYCODE_DPAD_DOWN) { if (down) focusRing(ringIndex); return true; }
            if (code == KeyEvent.KEYCODE_DPAD_UP) return true;
            if (code == KeyEvent.KEYCODE_DPAD_LEFT) {
                if (down) { if (switchBtn.hasFocus()) settingsBtn.requestFocus(); else searchBar.requestFocus(); }
                return true;
            }
            if (code == KeyEvent.KEYCODE_DPAD_RIGHT) {
                if (down && settingsBtn.hasFocus()) switchBtn.requestFocus();
                return true;
            }
            return super.dispatchKeyEvent(event);
        }
        if (allAppsPanel == null && searchBar.hasFocus()) {
            // From the search bar, Down goes back to the circle, Right (at the end of the text) to the
            // top-right buttons; otherwise Left/Right move the text cursor.
            if (code == KeyEvent.KEYCODE_DPAD_DOWN) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) focusRing(ringIndex);
                return true;
            }
            if (code == KeyEvent.KEYCODE_DPAD_UP) return true;
            if (code == KeyEvent.KEYCODE_DPAD_RIGHT && searchBar.getSelectionEnd() >= searchBar.length()) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) settingsBtn.requestFocus();
                return true;
            }
            return super.dispatchKeyEvent(event);
        }
        // Up from the top circle goes to the search bar.
        if (allAppsPanel == null && code == KeyEvent.KEYCODE_DPAD_UP && ringIndex == 0 && !ringTiles.isEmpty()) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) searchBar.requestFocus();
            return true;
        }
        // On the circle, Right/Down go clockwise and Left/Up go counterclockwise, wrapping around.
        if (allAppsPanel == null && !ringTiles.isEmpty()) {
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

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // Menu key on the remote opens All apps too.
        if (keyCode == KeyEvent.KEYCODE_MENU && allAppsPanel == null) {
            openAllApps();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    // ---------- Top-right quick buttons ----------

    private View makeQuickButton(int iconRes, final String label, final Runnable action) {
        final FrameLayout b = new FrameLayout(this);
        b.setFocusable(true);
        final GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(TILE_BG);
        b.setBackground(bg);
        ImageView iv = new ImageView(this);
        iv.setImageResource(iconRes);
        iv.setColorFilter(Color.WHITE);
        b.addView(iv, new FrameLayout.LayoutParams(dp(24), dp(24), Gravity.CENTER));
        b.setOnFocusChangeListener(new View.OnFocusChangeListener() {
            @Override public void onFocusChange(View v, boolean hasFocus) {
                bg.setStroke(hasFocus ? dp(2) : 0, Color.WHITE);
                b.animate().scaleX(hasFocus ? 1.12f : 1f).scaleY(hasFocus ? 1.12f : 1f).setDuration(120).start();
                if (centerName == null) return;
                if (hasFocus) {
                    centerName.setText(label);
                    centerSub.setText("OK to open · needs PIN");
                } else {
                    updateCenterText();
                }
            }
        });
        b.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { action.run(); }
        });
        return b;
    }

    /** Settings, after the PIN was just checked: mark it unlocked so the lock doesn't ask again. */
    private void openSettingsUnlocked() {
        Item settings = items.get("special:settings");
        if (settings == null) {
            settings = new Item();
            settings.intent = new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        if (settings.pkg != null) AppLock.unlock(settings.pkg);
        try {
            startActivity(settings.intent);
        } catch (Exception e) {
            Toast.makeText(this, "Couldn't open Settings", Toast.LENGTH_SHORT).show();
        }
    }

    // ---------- Switching to the normal Google TV home ----------

    private void chooseNormalMode() {
        // App locks always stay on while the Google TV home screen is in use.
        final String[] labels = {
                "Google TV home for 1 hour",
                "Google TV home until I switch back",
        };
        final long hour = 60 * 60 * 1000L;
        final long[] durations = {hour, Pause.FOREVER};
        final boolean[] locks = {false, false};
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("Switch to Google TV home (app locks stay on)")
                .setItems(labels, new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface d, int which) {
                        Pause.start(HomeActivity.this, durations[which], locks[which]);
                        Toast.makeText(HomeActivity.this,
                                "To come back, open My Home from your apps", Toast.LENGTH_LONG).show();
                        openSystemHome();
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    /** Open the TV's own home screen (Google TV), not My Home. */
    private void openSystemHome() {
        PackageManager pm = getPackageManager();
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        ResolveInfo pick = null;
        for (ResolveInfo ri : pm.queryIntentActivities(home, PackageManager.MATCH_DEFAULT_ONLY)) {
            String pkg = ri.activityInfo.packageName;
            if (pkg.equals(getPackageName()) || pkg.contains("settings")) continue;
            if (pick == null || pkg.equals("com.google.android.apps.tv.launcherx")) pick = ri;
        }
        if (pick == null) {
            Toast.makeText(this, "Couldn't find the Google TV home screen. Press Home on the remote.", Toast.LENGTH_LONG).show();
            return;
        }
        Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                .setComponent(new ComponentName(pick.activityInfo.packageName, pick.activityInfo.name))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(i);
        } catch (Exception e) {
            Toast.makeText(this, "Press Home on the remote to go to Google TV", Toast.LENGTH_LONG).show();
        }
    }

    // ---------- Search ----------

    private EditText makeSearchBar() {
        final EditText bar = new EditText(this);
        bar.setSingleLine(true);
        bar.setHint("🔍  Search movies & shows in all your apps");
        bar.setHintTextColor(Color.argb(120, 255, 255, 255));
        bar.setTextColor(Color.WHITE);
        bar.setTextSize(15);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(20), 0, dp(20), 0);
        bar.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        bar.setInputType(android.text.InputType.TYPE_CLASS_TEXT);
        final GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.argb(220, 32, 32, 38));
        bg.setCornerRadius(dp(22));
        bar.setBackground(bg);
        bar.setOnFocusChangeListener(new View.OnFocusChangeListener() {
            @Override public void onFocusChange(View v, boolean hasFocus) {
                bg.setStroke(hasFocus ? dp(2) : 0, Color.WHITE);
                if (centerName == null) return;
                if (hasFocus) {
                    centerName.setText("Search");
                    centerSub.setText("OK to type · Down to go back");
                } else {
                    updateCenterText();
                }
            }
        });
        bar.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override public boolean onEditorAction(TextView v, int actionId, KeyEvent e) {
                boolean submit = actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE
                        || actionId == EditorInfo.IME_ACTION_GO
                        || (e != null && e.getKeyCode() == KeyEvent.KEYCODE_ENTER && e.getAction() == KeyEvent.ACTION_DOWN);
                if (!submit) return false;
                String q = bar.getText().toString().trim();
                InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) imm.hideSoftInputFromWindow(bar.getWindowToken(), 0);
                if (!q.isEmpty()) {
                    bar.setText("");
                    runSearch(q);
                }
                return true;
            }
        });
        return bar;
    }

    /** Hand the search to Google TV's search, which looks across all your streaming apps. */
    private void runSearch(String q) {
        PackageManager pm = getPackageManager();
        Intent[] tries = {
                new Intent(SearchManager.INTENT_ACTION_GLOBAL_SEARCH).putExtra(SearchManager.QUERY, q),
                new Intent(Intent.ACTION_SEARCH).setPackage("com.google.android.katniss").putExtra(SearchManager.QUERY, q),
                new Intent(Intent.ACTION_WEB_SEARCH).putExtra(SearchManager.QUERY, q),
        };
        for (Intent i : tries) {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ResolveInfo ri = pm.resolveActivity(i, 0);
            if (ri == null) continue;
            try {
                startActivity(i);
                Log.i(HomeButtonService.TAG, "search '" + q + "' via " + i.getAction() + " -> " + ri.activityInfo.packageName);
                return;
            } catch (Exception e) {
                Log.i(HomeButtonService.TAG, "search via " + i.getAction() + " failed: " + e);
            }
        }
        Toast.makeText(this, "Search isn't available on this TV. Try the mic button on your remote.", Toast.LENGTH_LONG).show();
    }

    // ---------- Launching ----------

    private void open(Item it) {
        if (it.intent == null) return;
        if (it.pkg != null && AppLock.needsPin(this, it.pkg)) {
            startActivity(PinActivity.intent(this, PinActivity.MODE_UNLOCK, it.pkg, it.intent));
            return;
        }
        try {
            startActivity(it.intent);
        } catch (Exception e) {
            Toast.makeText(this, "Couldn't open that", Toast.LENGTH_SHORT).show();
        }
    }

    private static int indexOfKey(List<Item> list, String key) {
        for (int i = 0; i < list.size(); i++) if (list.get(i).key.equals(key)) return i;
        return -1;
    }
}
