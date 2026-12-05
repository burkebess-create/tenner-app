#!/bin/bash
set -euo pipefail
S=/tmp/claude-0/s/418232985575/scratchpad; T=$S/tools; P=$S/launcher; B=$P/build
rm -rf $B && mkdir -p $B/classes $B/compiled
# Framework resources for aapt2
if [ ! -f $T/framework-res.zip ]; then (cd $B && unzip -q -o $T/android-all.jar resources.arsc AndroidManifest.xml && zip -q $T/framework-res.zip resources.arsc AndroidManifest.xml && rm resources.arsc AndroidManifest.xml); fi
if [ ! -x $T/aapt2 ]; then (cd $T && unzip -q -o -j apktool-lib-3.0.3.jar prebuilt/linux/aapt2 && chmod +x aapt2); fi
$T/aapt2 compile --dir $P/res -o $B/compiled/res.zip
$T/aapt2 link -I $T/framework-res.zip --manifest $P/AndroidManifest.xml -o $B/base.apk --java $B/gen $B/compiled/res.zip --auto-add-overlay
javac -nowarn --release 8 -classpath $T/android-all.jar -d $B/classes $(find $P/src $B/gen -name '*.java') 2>&1 | grep -v 'warning' || true
java -cp $T/dalvik-dx-16.0.1.jar com.android.dx.command.Main --dex --min-sdk-version=26 --output=$B/classes.dex $B/classes
python3 $P/pack.py $B/base.apk $B/classes.dex $B/unsigned.apk
[ -f $T/key.jks ] || keytool -genkeypair -keystore $T/key.jks -storepass android -keypass android -alias home -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=My Home" >/dev/null 2>&1
java --add-exports java.base/sun.security.x509=ALL-UNNAMED --add-exports java.base/sun.security.pkcs=ALL-UNNAMED --add-exports java.base/sun.security.util=ALL-UNNAMED -cp $T/apksig-2.3.0.jar:$P/signer SignApk $T/key.jks android home $B/unsigned.apk $P/MyHome.apk
ls -la $P/MyHome.apk
