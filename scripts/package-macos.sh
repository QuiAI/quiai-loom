#!/bin/bash
# Run on a native macOS runner after tauri build --bundles app.
set -euo pipefail
case "$TAURI_TARGET_TRIPLE" in
  aarch64-apple-darwin) arch=aarch64 ;;
  x86_64-apple-darwin) arch=x64 ;;
  *) exit 1 ;;
esac
version=$(node -p "require('./apps/desktop/src-tauri/tauri.conf.json').version")
name="Quiteer Loom.app"
bundle="target/$TAURI_TARGET_TRIPLE/release/bundle/macos"
app="$bundle/$name"
test -f "$app/Contents/Info.plist"
tmp=$(mktemp -d)
mount="$tmp/mount"
keychain="$tmp/signing.keychain-db"
cleanup() {
  if [[ -d "$mount/$name" ]]; then hdiutil detach "$mount"; fi
  if [[ -f "$keychain" ]]; then security delete-keychain "$keychain"; fi
  rm -rf "$tmp"
}
trap cleanup EXIT

if [[ -n "${APPLE_CERTIFICATE:-}${APPLE_SIGNING_IDENTITY:-}${APPLE_ID:-}${APPLE_PASSWORD:-}${APPLE_TEAM_ID:-}${APPLE_CERTIFICATE_PASSWORD:-}" ]]; then
  : "${APPLE_CERTIFICATE:?}" "${APPLE_CERTIFICATE_PASSWORD:?}" "${APPLE_SIGNING_IDENTITY:?}" "${APPLE_ID:?}" "${APPLE_PASSWORD:?}" "${APPLE_TEAM_ID:?}"
  [[ "$APPLE_SIGNING_IDENTITY" == "Developer ID Application: "* ]]
  password=$(openssl rand -hex 32)
  security create-keychain -p "$password" "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  printf '%s' "$APPLE_CERTIFICATE" | base64 -D > "$tmp/certificate.p12"
  security import "$tmp/certificate.p12" -k "$keychain" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain"
  sign=(codesign --force --timestamp --options runtime --keychain "$keychain" --sign "$APPLE_SIGNING_IDENTITY")
  # Node needs JIT under the hardened runtime. Restrict this entitlement to Node.
  /usr/libexec/PlistBuddy -c "Add :com.apple.security.cs.allow-jit bool true" "$tmp/node.plist"
  # Sign embedded Mach-O code inside-out, including native modules under Resources.
  find "$app/Contents" -type f \( -perm -111 -o -name "*.node" -o -name "*.dylib" -o -name "*.so" \) -print0 > "$tmp/files"
  while IFS= read -r -d '' file; do
    case "$(file -b "$file")" in
      *Mach-O*)
        if [[ "$file" == */bin/node ]]; then
          "${sign[@]}" --entitlements "$tmp/node.plist" "$file"
        else
          "${sign[@]}" "$file"
        fi ;;
    esac
  done < "$tmp/files"
  "${sign[@]}" "$app"
  ditto -c -k --keepParent "$app" "$tmp/app.zip"
  xcrun notarytool submit "$tmp/app.zip" --apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID" --wait
  xcrun stapler staple "$app"
  xcrun stapler validate "$app"
else
  codesign --force --deep --sign - "$app"
fi

verify() {
  codesign --verify --deep --strict --verbose=2 "$1"
  if [[ -n "${APPLE_CERTIFICATE:-}" ]]; then
    spctl --assess --type execute --verbose=4 "$1"
  fi
}
verify "$app"

# Both downloads must contain the very same signed (and, if applicable, stapled) app.
mkdir -p dist-macos "$tmp/image" "$mount"
tar -czf "dist-macos/Quiteer.Loom_${arch}.app.tar.gz" -C "$bundle" "$name"
ditto "$app" "$tmp/image/$name"
ln -s /Applications "$tmp/image/Applications"
dmg="dist-macos/Quiteer.Loom_${version}_${arch}.dmg"
hdiutil create -volname "Quiteer Loom" -srcfolder "$tmp/image" -format UDZO "$dmg"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$dmg"
verify "$mount/$name"
