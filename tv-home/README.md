# My Home — custom Google TV home screen

A minimal home screen for a TCL Google TV (Android TV 14): seven app circles navigated clockwise,
an All apps panel with HDMI inputs, and PIN locks for chosen apps (YouTube, Instagram and Settings
are locked by default).

- `MyHome.apk`: the installable app (install on the TV with the Downloader app)
- `preview.html`: interactive browser preview of the design
- `src/`, `res/`, `AndroidManifest.xml`: app source
- `build.sh`: builds the APK without the Android SDK (aapt2 from apktool, dalvik-dx, apksig, from Maven Central)
