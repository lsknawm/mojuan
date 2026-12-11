#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

VERSION_NAME="0.1"
VERSION_CODE="1"
OUT_APK=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --version-name)
      VERSION_NAME="$2"
      shift 2
      ;;
    --version-code)
      VERSION_CODE="$2"
      shift 2
      ;;
    --out)
      OUT_APK="$2"
      shift 2
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
BUILD_TOOLS="${ANDROID_BUILD_TOOLS:-$ANDROID_HOME/build-tools/35.0.0}"
PLATFORM_JAR="${ANDROID_PLATFORM_JAR:-$ANDROID_HOME/platforms/android-35/android.jar}"

AAPT2="$BUILD_TOOLS/aapt2"
D8="$BUILD_TOOLS/d8"
ZIPALIGN="$BUILD_TOOLS/zipalign"
APKSIGNER="$BUILD_TOOLS/apksigner"

for bin in "$AAPT2" "$D8" "$ZIPALIGN" "$APKSIGNER" "$PLATFORM_JAR"; do
  if [ ! -e "$bin" ]; then
    echo "Missing required Android build tool/file: $bin" >&2
    exit 1
  fi
done
for cmd in javac keytool python3; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing required command: $cmd" >&2
    exit 1
  fi
done

BUILD_DIR="$SCRIPT_DIR/build"
GEN_DIR="$BUILD_DIR/gen"
OBJ_DIR="$BUILD_DIR/obj"
DEX_DIR="$BUILD_DIR/dex"
RES_ZIP="$BUILD_DIR/compiled-res.zip"
UNALIGNED_APK="$BUILD_DIR/app-unaligned.apk"
ALIGNED_APK="$BUILD_DIR/app-aligned.apk"

if [ -z "$OUT_APK" ]; then
  OUT_APK="$BUILD_DIR/mojuan-v${VERSION_NAME}.apk"
fi

KEYSTORE="${MOJUAN_KEYSTORE:-$SCRIPT_DIR/mojuan-release.jks}"
KEY_ALIAS="${MOJUAN_KEY_ALIAS:-mojuan}"
KEY_PASS="${MOJUAN_KEY_PASS:-mojuan2026}"

rm -rf "$BUILD_DIR"
mkdir -p "$GEN_DIR" "$OBJ_DIR" "$DEX_DIR" "$(dirname "$OUT_APK")"

# Keep launcher icon synced from public/icons/icon-192.png
if [ -f "$ROOT_DIR/public/icons/icon-192.png" ]; then
  mkdir -p "$SCRIPT_DIR/res/mipmap-xxxhdpi"
  cp "$ROOT_DIR/public/icons/icon-192.png" "$SCRIPT_DIR/res/mipmap-xxxhdpi/ic_launcher.png"
fi

if [ ! -f "$KEYSTORE" ]; then
  echo "[1/6] Generating release keystore: $KEYSTORE"
  keytool -genkeypair \
    -v \
    -keystore "$KEYSTORE" \
    -storepass "$KEY_PASS" \
    -keypass "$KEY_PASS" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=MoJuan, OU=App, O=MoJuan, L=Beijing, ST=Beijing, C=CN"
else
  echo "[1/6] Using existing keystore: $KEYSTORE"
fi

echo "[2/6] Compiling Android resources with aapt2..."
"$AAPT2" compile --dir "$SCRIPT_DIR/res" -o "$RES_ZIP"

echo "[3/6] Linking resources and generating R.java..."
"$AAPT2" link \
  -I "$PLATFORM_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME" \
  --java "$GEN_DIR" \
  -o "$UNALIGNED_APK" \
  "$RES_ZIP"

echo "[4/6] Compiling Java sources..."
JAVA_FILES=()
while IFS= read -r -d '' f; do
  JAVA_FILES+=("$f")
done < <(find "$SCRIPT_DIR/src" "$GEN_DIR" -name "*.java" -print0)

javac --release 11 \
  -classpath "$PLATFORM_JAR" \
  -d "$OBJ_DIR" \
  "${JAVA_FILES[@]}"

echo "[5/6] Converting bytecode to DEX with d8..."
CLASS_FILES=()
while IFS= read -r -d '' f; do
  CLASS_FILES+=("$f")
done < <(find "$OBJ_DIR" -name "*.class" -print0)

"$D8" \
  --release \
  --min-api 24 \
  --lib "$PLATFORM_JAR" \
  --output "$DEX_DIR" \
  "${CLASS_FILES[@]}"

echo "[6/6] Packaging, zipaligning, and signing APK..."
cp "$DEX_DIR/classes.dex" "$BUILD_DIR/classes.dex"
(
  cd "$BUILD_DIR"
  python3 -c "
import zipfile
with zipfile.ZipFile('$UNALIGNED_APK', 'a', compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write('classes.dex', 'classes.dex')
"
)

"$ZIPALIGN" -f -p 4 "$UNALIGNED_APK" "$ALIGNED_APK"
"$APKSIGNER" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KEY_PASS" \
  --key-pass "pass:$KEY_PASS" \
  --out "$OUT_APK" \
  "$ALIGNED_APK"

"$APKSIGNER" verify --verbose --print-certs "$OUT_APK"
echo "APK built successfully: $OUT_APK ($(du -h "$OUT_APK" | cut -f1))"
