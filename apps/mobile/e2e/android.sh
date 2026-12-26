#!/bin/bash
# Called by .github/workflows/android-phone.yml once the virtual phone is up.
cd "$(dirname "$0")/.." || exit 1
adb install -r android/app/build/outputs/apk/release/app-release.apk || exit 1
pip install --quiet --break-system-packages uiautomator2==3.15.4 || exit 1
timeout 1200 npx tsx e2e/android.mts
