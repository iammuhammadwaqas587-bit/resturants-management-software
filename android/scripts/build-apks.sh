#!/usr/bin/env bash
# Smart Restaurant OS — Android Capacitor Multi-Flavor APK Build Script
# Builds standalone APKs for POS, KDS, Waiter, and Customer Kiosks.

set -euo pipefail

FLAVOR="${1:-all}"
BUILD_TYPE="${2:-debug}" # debug or release

echo "=========================================="
echo "Smart Restaurant OS — Android APK Builder"
echo "Target Flavor: $FLAVOR"
echo "Build Type:    $BUILD_TYPE"
echo "=========================================="

echo "Building production web bundle..."
npm run build

FLAVORS=("pos" "kds" "waiter" "customer")
if [ "$FLAVOR" != "all" ]; then
    FLAVORS=("$FLAVOR")
fi

mkdir -p "dist_android"

# Sync Capacitor web assets once into android/app/src/main/assets/public
cp "capacitor.config.json" "capacitor.config.json.bak" 2>/dev/null || true
npx cap sync android

if [ ! -f "android/gradlew" ]; then
    echo "Error: android/gradlew not found."
    exit 1
fi

chmod +x android/gradlew

for F in "${FLAVORS[@]}"; do
    echo ""
    echo ">>> Assembling APK Flavor: $F ($BUILD_TYPE) ..."
    TASK="assemble${F^}${BUILD_TYPE^}"
    (cd android && ./gradlew "$TASK")

    APK_DIR="android/app/build/outputs/apk/$F/$BUILD_TYPE"
    SIGNED_APK="$APK_DIR/app-$F-$BUILD_TYPE.apk"
    UNSIGNED_APK="$APK_DIR/app-$F-$BUILD_TYPE-unsigned.apk"

    if [ -f "$SIGNED_APK" ]; then
        cp "$SIGNED_APK" "dist_android/SmartRestaurant-$F-$BUILD_TYPE.apk"
        echo "Built: dist_android/SmartRestaurant-$F-$BUILD_TYPE.apk"
    elif [ -f "$UNSIGNED_APK" ]; then
        cp "$UNSIGNED_APK" "dist_android/SmartRestaurant-$F-$BUILD_TYPE-unsigned.apk"
        echo "Built unsigned: dist_android/SmartRestaurant-$F-$BUILD_TYPE-unsigned.apk (sign with apksigner before installing)"
    else
        echo "Warning: Expected APK not found in $APK_DIR"
    fi
done

echo ""
echo "Android APK build complete. Outputs in dist_android/:"
ls -lh dist_android/
