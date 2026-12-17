# Android APK Build & Customer-Independent Release Signing Guide

Smart Restaurant OS builds four dedicated Android Capacitor APKs (`waiter`, `pos`, `kds`, `customer`) that bundle the React web UI offline inside `dist/` and connect to any restaurant's Windows Local Server over LAN (`http://<WINDOWS_PC_IP>:3000`) via an in-app **Local Server URL** selector.

No customer credentials or server IPs are hardcoded in the APK.

## 1. Local Server Configuration Inside the APK

1. Install the APK on the Android phone/tablet (`Smart Restaurant Waiter`, `KDS`, `POS`, or `Table Kiosk`).
2. On the Windows restaurant PC, open **Admin -> LAN & Offline PWA** to see the PC's LAN URL (for example `http://192.168.1.50:3000`).
3. On the Android device login/connection screen, tap **Configure Local Server URL**, enter `http://192.168.1.50:3000`, and tap **Test & Connect**.
4. Staff sign in using their Email/Password or Quick PIN. Orders, KDS updates, and offline IndexedDB queuing operate completely without internet.

## 2. Generating Your Release Keystore (Outside GitHub)

Run `keytool` (included with JDK 17+) on your private build machine:

```bash
keytool -genkeypair -v \
  -keystore smart-restaurant-release.jks \
  -alias smart-restaurant-key \
  -keyalg RSA -keysize 2048 -validity 10000
```

Keep `smart-restaurant-release.jks` and its passwords **strictly private**. Never commit `.jks` or `keystore.properties` to GitHub (both are listed in `.gitignore`).

### Option A — Local Signed Release Build

1. Copy `android/keystore.properties.example` to `android/keystore.properties`:
   ```properties
   storeFile=../smart-restaurant-release.jks
   storePassword=YOUR_STORE_PASSWORD
   keyAlias=smart-restaurant-key
   keyPassword=YOUR_KEY_PASSWORD
   ```
2. Build all release APKs:
   ```bash
   npm run build
   bash android/scripts/build-apks.sh all release
   ```

### Option B — GitHub Actions Signed Release Build

Add these four repository **Actions Secrets** in GitHub (`Settings -> Secrets and variables -> Actions`):

- `ANDROID_KEYSTORE_BASE64`: Base64-encoded contents of `smart-restaurant-release.jks` (`base64 -w0 smart-restaurant-release.jks`)
- `ANDROID_KEYSTORE_PASSWORD`: Keystore password
- `ANDROID_KEY_ALIAS`: Key alias (e.g. `smart-restaurant-key`)
- `ANDROID_KEY_PASSWORD`: Key password

When those secrets are present, `.github/workflows/android-apk.yml` decodes the keystore in memory on the runner, signs the release APKs, and deletes the temporary keystore file when the job finishes. When secrets are absent, the workflow still builds installable **Debug APKs** for testing.

## 3. Exact APK Output Paths

### Debug APKs (`buildType = debug`)
- `android/app/build/outputs/apk/waiter/debug/app-waiter-debug.apk` -> copied to `dist_android/SmartRestaurant-waiter-debug.apk`
- `android/app/build/outputs/apk/pos/debug/app-pos-debug.apk` -> copied to `dist_android/SmartRestaurant-pos-debug.apk`
- `android/app/build/outputs/apk/kds/debug/app-kds-debug.apk` -> copied to `dist_android/SmartRestaurant-kds-debug.apk`
- `android/app/build/outputs/apk/customer/debug/app-customer-debug.apk` -> copied to `dist_android/SmartRestaurant-customer-debug.apk`

### Signed Release APKs (`buildType = release` with keystore)
- `android/app/build/outputs/apk/waiter/release/app-waiter-release.apk` -> copied to `dist_android/SmartRestaurant-waiter-release.apk`
- `android/app/build/outputs/apk/pos/release/app-pos-release.apk` -> copied to `dist_android/SmartRestaurant-pos-release.apk`
- `android/app/build/outputs/apk/kds/release/app-kds-release.apk` -> copied to `dist_android/SmartRestaurant-kds-release.apk`
- `android/app/build/outputs/apk/customer/release/app-customer-release.apk` -> copied to `dist_android/SmartRestaurant-customer-release.apk`

*(If built in `release` mode without a keystore, Gradle emits `app-<flavor>-release-unsigned.apk`, which cannot be installed on Android until signed with `apksigner`.)*
