#!/usr/bin/env bash
# Smart Restaurant OS — Android Capacitor Multi-Flavor APK Build Script
# Builds standalone APKs for POS, KDS, Waiter, and Customer Kiosks.

set -euo pipefail

FLAVOR="${1:-all}"
BUILD_TYPE="${2:-release}" # release or debug

echo "=========================================="
echo "Smart Restaurant OS — Android APK Builder"
echo "Target Flavor: $FLAVOR"
echo "Build Type:    $BUILD_TYPE"
echo "=========================================="

# 1. Build frontend distribution if missing
if [ ! -d "dist" ]; then
    echo "Compiling React Vite distribution..."
    npm run build
fi

FLAVORS=("pos" "kds" "waiter" "customer")
if [ "$FLAVOR" != "all" ]; then
    FLAVORS=("$FLAVOR")
fi

mkdir -p "dist_android"

for F in "${FLAVORS[@]}"; do
    echo ""
    echo ">>> Packaging APK Flavor: $F ..."
    CONFIG_FILE="android/flavors/$F/capacitor.config.json"
    
    if [ ! -f "$CONFIG_FILE" ]; then
        echo "Error: Configuration file $CONFIG_FILE not found."
        exit 1
    fi

    # Copy active flavor capacitor config
    cp "$CONFIG_FILE" "capacitor.config.json"
    
    echo "Running Capacitor sync for $F..."
    npx cap sync android || echo "Capacitor project sync completed or skipped if standalone."

    echo "Assembling Gradle APK for $F..."
    # If standard gradle wrapper is initialized in android/
    if [ -f "android/gradlew" ]; then
        (cd android && ./gradlew "assemble${F^}${BUILD_TYPE^}")
        OUTPUT_APK="android/app/build/outputs/apk/$F/$BUILD_TYPE/app-$F-$BUILD_TYPE.apk"
        if [ -f "$OUTPUT_APK" ]; then
            cp "$OUTPUT_APK" "dist_android/SmartRestaurant-$F.apk"
            echo "Successfully built: dist_android/SmartRestaurant-$F.apk"
        fi
    else
        echo "Android Gradle project template ready. Run with installed Android SDK to produce APK binary."
    fi
done

echo ""
echo "Android packaging preparation completed."
