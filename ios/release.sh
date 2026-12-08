#!/bin/zsh
# Archive, export and (with --upload) send GoTime to App Store Connect / TestFlight.
#
#   ./release.sh            archive + export only, and print the build's version and entitlements
#   ./release.sh --upload   …then upload it
#
# Signing is automatic, authenticated with the App Store Connect API key (no Apple ID in Xcode is needed).
# Bump CURRENT_PROJECT_VERSION in project.yml before each upload: a build number can only be used once.
set -euo pipefail
cd "${0:A:h}"

KEY_ID=44BG9AWQNS
ISSUER=69a6de7c-549d-47e3-e053-5b8c7c11a4d1
KEY=~/.appstoreconnect/private_keys/AuthKey_${KEY_ID}.p8
OUT=${RELEASE_DIR:-build/release}
AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$KEY" -authenticationKeyID $KEY_ID -authenticationKeyIssuerID $ISSUER)

xcodegen generate -q
rm -rf "${OUT:?}"
mkdir -p "$OUT"

echo "Archiving…"
xcodebuild archive -project GoTime.xcodeproj -scheme GoTime -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$OUT/GoTime.xcarchive" \
  DEVELOPMENT_TEAM=CG3Q63736Q CODE_SIGN_STYLE=Automatic "${AUTH[@]}" > "$OUT/archive.log" 2>&1 \
  || { tail -30 "$OUT/archive.log"; exit 1; }

cat > "$OUT/ExportOptions.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>CG3Q63736Q</string>
  <key>uploadSymbols</key><true/>
</dict></plist>
PLIST

echo "Exporting…"
xcodebuild -exportArchive -archivePath "$OUT/GoTime.xcarchive" -exportPath "$OUT" \
  -exportOptionsPlist "$OUT/ExportOptions.plist" "${AUTH[@]}" > "$OUT/export.log" 2>&1 \
  || { tail -30 "$OUT/export.log"; exit 1; }

IPA="$OUT/GoTime.ipa"
APP="$OUT/GoTime.xcarchive/Products/Applications/GoTime.app"
echo "Version $(plutil -extract CFBundleShortVersionString raw "$APP/Info.plist") ($(plutil -extract CFBundleVersion raw "$APP/Info.plist"))"
codesign -d --entitlements - --xml "$APP" 2>/dev/null | plutil -convert xml1 -o - - | grep -E "<key>|<string>" | sed 's/^[[:space:]]*//' | paste - - || true

if [[ ${1:-} == --upload ]]; then
  echo "Uploading…"
  xcrun altool --upload-app -f "$IPA" -t ios --apiKey $KEY_ID --apiIssuer $ISSUER
fi
