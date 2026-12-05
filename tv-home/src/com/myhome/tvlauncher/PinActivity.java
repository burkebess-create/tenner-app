package com.myhome.tvlauncher;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.GridLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/** Full-screen PIN pad, usable with the remote's arrow keys or its number buttons. */
public class PinActivity extends Activity {

    static final String EXTRA_MODE = "mode";        // one of the MODE_ values
    static final String EXTRA_PKG = "pkg";          // the app being opened or (un)locked
    static final String EXTRA_THEN = "then";        // what to open after a successful unlock
    static final String MODE_UNLOCK = "unlock", MODE_TOGGLE = "toggle", MODE_CHANGE = "change", MODE_SETUP = "setup",
            MODE_VERIFY = "verify";

    static volatile boolean showing;

    private enum Stage { ENTER, CREATE, CONFIRM }

    private String mode, pkg, appName;
    private Intent then;
    private Stage stage;
    private String newPin;
    private final StringBuilder entry = new StringBuilder();
    private TextView title, message;
    private final TextView[] dots = new TextView[4];

    static Intent intent(Context c, String mode, String pkg, Intent then) {
        Intent i = new Intent(c, PinActivity.class).putExtra(EXTRA_MODE, mode)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (pkg != null) i.putExtra(EXTRA_PKG, pkg);
        if (then != null) i.putExtra(EXTRA_THEN, then);
        return i;
    }

    /** For startActivityForResult: just checks the PIN (creating one first if none is set). */
    static Intent verifyIntent(Context c) {
        return new Intent(c, PinActivity.class).putExtra(EXTRA_MODE, MODE_VERIFY);
    }

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.rgb(12, 12, 15));
        setContentView(root);

        title = new TextView(this);
        title.setTextColor(Color.WHITE);
        title.setTextSize(24);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        title.setGravity(Gravity.CENTER);
        root.addView(title);

        LinearLayout dotRow = new LinearLayout(this);
        dotRow.setGravity(Gravity.CENTER);
        for (int i = 0; i < 4; i++) {
            dots[i] = new TextView(this);
            dots[i].setTextSize(26);
            dots[i].setTextColor(Color.WHITE);
            dots[i].setPadding(dp(10), 0, dp(10), 0);
            dotRow.addView(dots[i]);
        }
        LinearLayout.LayoutParams dp1 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dp1.topMargin = dp(18);
        root.addView(dotRow, dp1);

        message = new TextView(this);
        message.setTextColor(Color.rgb(255, 120, 120));
        message.setTextSize(13);
        message.setGravity(Gravity.CENTER);
        root.addView(message, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(26)));

        GridLayout pad = new GridLayout(this);
        pad.setColumnCount(3);
        String[] keys = {"1", "2", "3", "4", "5", "6", "7", "8", "9", "Cancel", "0", "⌫"};
        View first = null;
        for (final String k : keys) {
            TextView key = makeKey(k);
            key.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) {
                    if (k.equals("Cancel")) cancel();
                    else if (k.equals("⌫")) backspace();
                    else digit(k.charAt(0));
                }
            });
            GridLayout.LayoutParams lp = new GridLayout.LayoutParams();
            lp.width = dp(64); lp.height = dp(64);
            lp.setMargins(dp(8), dp(8), dp(8), dp(8));
            pad.addView(key, lp);
            if (first == null) first = key;
        }
        root.addView(pad);
        if (first != null) first.requestFocus();

        load(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        load(i);
    }

    @Override protected void onResume() { super.onResume(); showing = true; }
    @Override protected void onPause() { super.onPause(); showing = false; }

    private void load(Intent i) {
        mode = i.getStringExtra(EXTRA_MODE);
        if (mode == null) mode = MODE_SETUP;
        pkg = i.getStringExtra(EXTRA_PKG);
        then = i.getParcelableExtra(EXTRA_THEN);
        appName = labelFor(pkg);
        newPin = null;
        boolean needsCreate = !AppLock.hasPin(this) || MODE_SETUP.equals(mode);
        setStage(needsCreate ? Stage.CREATE : Stage.ENTER);
    }

    private void setStage(Stage s) {
        stage = s;
        entry.setLength(0);
        if (s == Stage.CREATE) {
            title.setText(MODE_CHANGE.equals(mode) ? "Choose a new 4-digit PIN" : "Create a 4-digit PIN for locked apps");
        } else if (s == Stage.CONFIRM) {
            title.setText("Enter the same PIN again");
        } else if (MODE_UNLOCK.equals(mode)) {
            title.setText("Enter PIN to open " + appName);
        } else if (MODE_TOGGLE.equals(mode)) {
            title.setText("Enter PIN to " + (AppLock.isLocked(this, pkg) ? "unlock " : "lock ") + appName);
        } else if (MODE_VERIFY.equals(mode)) {
            title.setText("Enter your PIN");
        } else {
            title.setText("Enter your current PIN");
        }
        updateDots();
    }

    private void digit(char c) {
        if (entry.length() >= 4) return;
        message.setText("");
        entry.append(c);
        updateDots();
        if (entry.length() == 4) {
            final String pin = entry.toString();
            title.postDelayed(new Runnable() { @Override public void run() { submit(pin); } }, 150);
        }
    }

    private void backspace() {
        if (entry.length() > 0) entry.setLength(entry.length() - 1);
        updateDots();
    }

    private void updateDots() {
        for (int i = 0; i < 4; i++) dots[i].setText(i < entry.length() ? "●" : "○");
    }

    private void submit(String pin) {
        switch (stage) {
            case CREATE:
                newPin = pin;
                setStage(Stage.CONFIRM);
                break;
            case CONFIRM:
                if (pin.equals(newPin)) {
                    AppLock.setPin(this, pin);
                    Toast.makeText(this, "PIN saved", Toast.LENGTH_SHORT).show();
                    if (MODE_CHANGE.equals(mode) || MODE_SETUP.equals(mode)) finish();
                    else succeed();
                } else {
                    message.setText("Those didn't match. Try again.");
                    setStage(Stage.CREATE);
                }
                break;
            case ENTER:
                if (!AppLock.checkPin(this, pin)) {
                    message.setText("Wrong PIN");
                    setStage(Stage.ENTER);
                } else if (MODE_CHANGE.equals(mode)) {
                    setStage(Stage.CREATE);
                } else {
                    succeed();
                }
                break;
        }
    }

    private void succeed() {
        if (MODE_VERIFY.equals(mode)) {
            setResult(RESULT_OK);
            finish();
            return;
        }
        if (MODE_TOGGLE.equals(mode)) {
            boolean nowLocked = !AppLock.isLocked(this, pkg);
            AppLock.setLocked(this, pkg, nowLocked);
            Toast.makeText(this, appName + (nowLocked ? " is now locked" : " is now unlocked"), Toast.LENGTH_SHORT).show();
            finish();
            return;
        }
        AppLock.unlock(pkg);
        Intent open = then;
        if (open == null && pkg != null) {
            PackageManager pm = getPackageManager();
            open = pm.getLeanbackLaunchIntentForPackage(pkg);
            if (open == null) open = pm.getLaunchIntentForPackage(pkg);
        }
        if (open != null) {
            try {
                startActivity(open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception e) {
                Toast.makeText(this, "Couldn't open that app", Toast.LENGTH_SHORT).show();
            }
        }
        finish();
    }

    private void cancel() {
        if (MODE_VERIFY.equals(mode)) {
            setResult(RESULT_CANCELED);
            finish();
            return;
        }
        // Go back to the home screen, not to the locked app that may be sitting underneath.
        startActivity(new Intent(this, HomeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }

    @Override public void onBackPressed() { cancel(); }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode >= KeyEvent.KEYCODE_0 && keyCode <= KeyEvent.KEYCODE_9) {
            digit((char) ('0' + keyCode - KeyEvent.KEYCODE_0));
            return true;
        }
        if (keyCode >= KeyEvent.KEYCODE_NUMPAD_0 && keyCode <= KeyEvent.KEYCODE_NUMPAD_9) {
            digit((char) ('0' + keyCode - KeyEvent.KEYCODE_NUMPAD_0));
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_DEL) { backspace(); return true; }
        return super.onKeyDown(keyCode, event);
    }

    private TextView makeKey(String k) {
        final TextView t = new TextView(this);
        t.setText(k);
        t.setTextColor(Color.WHITE);
        t.setTextSize(k.length() > 1 ? 13 : 22);
        t.setGravity(Gravity.CENTER);
        t.setFocusable(true);
        final GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(Color.rgb(32, 32, 38));
        t.setBackground(bg);
        t.setOnFocusChangeListener(new View.OnFocusChangeListener() {
            @Override public void onFocusChange(View v, boolean f) {
                bg.setStroke(f ? dp(3) : 0, Color.WHITE);
                t.animate().scaleX(f ? 1.1f : 1f).scaleY(f ? 1.1f : 1f).setDuration(100).start();
            }
        });
        return t;
    }

    private String labelFor(String p) {
        if (p == null) return "this app";
        try {
            ApplicationInfo ai = getPackageManager().getApplicationInfo(p, 0);
            return String.valueOf(getPackageManager().getApplicationLabel(ai));
        } catch (PackageManager.NameNotFoundException e) {
            return "this app";
        }
    }
}
