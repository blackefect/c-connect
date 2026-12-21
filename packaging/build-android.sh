#!/usr/bin/env bash
# Baut die Android-App auf dem Mac (oder Linux-Rechner) nach dist/:
#   C-Connect_<Version>_android-arm64.apk – ausgelegt auf Tablets, arm64, signiert mit dem eigenen Schlüssel
# Aufruf: packaging/build-android.sh [--upload]
#   --upload  die .apk danach an das GitHub-Release v<Version> hängen (packaging/upload-github.sh)
#
# Voraussetzungen: JDK 17+ (JAVA_HOME, sonst /usr/libexec/java_home), Android-SDK (ANDROID_HOME,
# Standard ~/Library/Android/sdk) mit Plattform 37, Build-Tools und NDK (NDK_HOME, sonst das neueste
# unter $ANDROID_HOME/ndk), Rust-Ziel aarch64-linux-android, Tauri-CLI.
#
# RDP/VNC: vm-remote (eigener Workspace) wird als Bibliothek libvm_remote.so gebaut und neben die
# App-Bibliothek gelegt; Android erlaubt der App kein eigenes Hilfsprogramm (siehe src/guac.rs).
#
# Signatur: ~/.config/verbindungsmanager-signing/android/keystore.properties (storeFile, storePassword,
# keyAlias, keyPassword; anderer Ort über CC_ANDROID_KEYSTORE_PROPS) – nie ins Repo. Derselbe Schlüssel
# für alle Versionen, sonst lässt Android kein Update über die alte App zu.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"; DIST="$ROOT/dist"; mkdir -p "$DIST"
export PATH="$HOME/.cargo/bin:$PATH"

VER=$(grep -m1 '^version' Cargo.toml | cut -d'"' -f2)
UPLOAD=0
UNSIGNED=0
for a in "$@"; do
  case "$a" in
    --upload) UPLOAD=1 ;;
    --unsigned) UNSIGNED=1 ;;
    *) echo "Unbekannte Option: $a (bekannt: --upload)" >&2; exit 1 ;;
  esac
done
if [[ $UPLOAD == 1 && -z "${GITHUB_TOKEN:-}" && ! -s "$HOME/.config/github-token" ]]; then
  echo "--upload braucht einen GitHub-Token in ~/.config/github-token (oder GITHUB_TOKEN)." >&2; exit 1
fi
PROPS=${CC_ANDROID_KEYSTORE_PROPS:-$HOME/.config/verbindungsmanager-signing/android/keystore.properties}
if [[ $UNSIGNED == 1 ]]; then
  [[ $UPLOAD == 0 ]] || { echo "Keine unsignierte APK veröffentlichen." >&2; exit 1; }
  export CC_ANDROID_KEYSTORE_PROPS="$ROOT/target/unsigned-no-keystore"
else
  [[ -s "$PROPS" ]] || { echo "Signaturschlüssel fehlt: $PROPS" >&2; exit 1; }
fi

if [[ -z "${JAVA_HOME:-}" ]]; then
  JAVA_HOME=$(/usr/libexec/java_home -v 17+ 2>/dev/null || true)
fi
[[ -x "${JAVA_HOME:-}/bin/java" ]] || { echo "JDK 17+ fehlt (JAVA_HOME setzen)." >&2; exit 1; }
export JAVA_HOME
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Library/Android/sdk}
[[ -d "$ANDROID_HOME/platforms" ]] || { echo "Android-SDK fehlt (ANDROID_HOME setzen)." >&2; exit 1; }
if [[ -z "${NDK_HOME:-}" ]]; then
  NDK_HOME=$(ls -d "$ANDROID_HOME"/ndk/* 2>/dev/null | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)
fi
[[ -d "${NDK_HOME:-}" ]] || { echo "Android-NDK fehlt (NDK_HOME setzen)." >&2; exit 1; }
export NDK_HOME
HOST=$(uname -s | tr '[:upper:]' '[:lower:]')-x86_64   # das NDK liefert auch für Apple Silicon x86_64-Namen
TC="$NDK_HOME/toolchains/llvm/prebuilt/$HOST/bin"
TARGET=aarch64-linux-android; MIN_API=24
rustup target add "$TARGET" >/dev/null
export CC_aarch64_linux_android="$TC/aarch64-linux-android$MIN_API-clang"
export AR_aarch64_linux_android="$TC/llvm-ar"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$TC/aarch64-linux-android$MIN_API-clang"

# RDP/VNC-Modul als Bibliothek
(cd remote && cargo rustc --lib --release --locked --target "$TARGET" --crate-type cdylib)
JNI=gen/android/app/src/main/jniLibs/arm64-v8a
mkdir -p "$JNI"
cp "remote/target/$TARGET/release/libvm_remote.so" "$JNI/"

cargo tauri android build --apk --target aarch64 --ci

APK=$(ls gen/android/app/build/outputs/apk/*/release/*.apk | head -1)
if [[ $UNSIGNED == 1 ]]; then
  [[ "$APK" == *-unsigned.apk ]] || { echo "Unsignierte APK erwartet" >&2; exit 1; }
  cp -v "$APK" "$DIST/C-Connect_${VER}_android-arm64-unsigned.apk"
  exit 0
fi
OUT="$DIST/C-Connect_${VER}_android-arm64.apk"
cp -v "$APK" "$OUT"

echo "--- Prüfung"
BT=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)
"$BT/apksigner" verify --print-certs "$OUT" | grep -E 'SHA-256|DN' | head -2
unzip -l "$OUT" | grep -E 'lib/.*\.so' || true
ls -la "$OUT"

if [[ $UPLOAD == 1 ]]; then
  packaging/upload-github.sh "$VER" "$OUT"
fi
