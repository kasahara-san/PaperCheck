#!/bin/sh
# PaperCheck.app を作る。必要なもの: Xcode Command Line Tools
set -eu
cd "$(dirname "$0")/.."
APP=PaperCheck.app
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/$APP/Contents/MacOS" "$WORK/$APP/Contents/Resources" "$WORK/icon.iconset"
swiftc -swift-version 5 app/main.swift -o "$WORK/$APP/Contents/MacOS/PaperCheck"
cp papercheck.py ai.py "$WORK/$APP/Contents/Resources/"
cp -R static "$WORK/$APP/Contents/Resources/"
for size in 16 32 128 256 512; do
  sips -z $size $size app/icon.png --out "$WORK/icon.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) app/icon.png --out "$WORK/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$WORK/icon.iconset" -o "$WORK/$APP/Contents/Resources/icon.icns"
cat > "$WORK/$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>PaperCheck</string>
  <key>CFBundleIdentifier</key><string>local.papercheck</string>
  <key>CFBundleExecutable</key><string>PaperCheck</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleLocalizations</key><array><string>en</string><string>ja</string></array>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
xattr -cr "$WORK/$APP"
codesign --force --sign - "$WORK/$APP"
rm -rf "$APP"
ditto "$WORK/$APP" "$APP"
echo "作成しました: $PWD/$APP"
