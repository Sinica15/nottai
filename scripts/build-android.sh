#!/usr/bin/env bash
# Android release APK (signed with the Expo debug keystore — fine for sideloading, NOT for Play Store).
# Needs JDK 17+ and the Android SDK (ANDROID_HOME). Gradle may auto-install missing SDK build-tools.
set -euo pipefail
cd "$(dirname "$0")/../apps/mobile"
npx expo prebuild --platform android --no-install
echo "sdk.dir=${ANDROID_HOME:?set ANDROID_HOME}" > android/local.properties
(cd android && ./gradlew assembleRelease)
mkdir -p ../../dist
cp android/app/build/outputs/apk/release/app-release.apk ../../dist/PersonalOS-android.apk
ls -lh ../../dist
