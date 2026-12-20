#!/usr/bin/env bash
# Windows and Linux RC builds stay local until every architecture has succeeded.
set -euo pipefail
version=${GITHUB_REF_NAME#v}
bundle="target/$TAURI_TARGET_TRIPLE/release/bundle"
args=(--target "$TAURI_TARGET_TRIPLE")
if [[ "$RUNNER_OS" == Windows ]]; then
  # WiX rejects non-numeric prerelease identifiers. Keep the app's SemVer intact.
  printf '{"bundle":{"windows":{"wix":{"version":"%s.%s"}}}}\n' "${version%-rc.*}" "${version##*.}" > apps/desktop/rc-wix.json
  args+=(--config "$(node -p "require('path').resolve('apps/desktop/rc-wix.json')")")
fi
npm --workspace @quiai/loom-desktop run tauri:build -- "${args[@]}"
mkdir dist-rc
if [[ "$RUNNER_OS" == Linux ]]; then
  # Debian sorts 0.4.1-rc.1 after 0.4.1. Use ~ so the stable upgrade works.
  dpkg-deb --raw-extract "$bundle"/deb/*.deb "$RUNNER_TEMP/deb"
  sed -i "s/^Version: .*/Version: ${version/-rc./~rc.}/" "$RUNNER_TEMP/deb/DEBIAN/control"
  dpkg-deb --root-owner-group --build "$RUNNER_TEMP/deb" "dist-rc/Quiteer.Loom_${version}_amd64.deb"
  files=("$bundle"/appimage/*.AppImage "$bundle"/rpm/*.rpm)
else
  files=("$bundle"/msi/*.msi "$bundle"/nsis/*.exe)
fi
for file in "${files[@]}"; do
  name=${file##*/}
  cp "$file" "dist-rc/${name// /.}"
done
