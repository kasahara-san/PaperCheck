#!/bin/sh
# Ubuntuのアプリ一覧にPaperCheckを登録する。sudoは不要
set -eu
SOURCE=$(cd "$(dirname "$0")/.." && pwd)
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
TARGET="$DATA/papercheck"

mkdir -p "$TARGET" "$DATA/applications"
rm -rf "$TARGET/static"
cp -R "$SOURCE/static" "$SOURCE/papercheck.py" "$SOURCE/ai.py" "$SOURCE/app/icon.png" "$TARGET/"
cat > "$DATA/applications/papercheck.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=PaperCheck
Comment=PDF editor for peer review
Comment[ja]=査読用PDFエディタ
Exec=python3 "$TARGET/papercheck.py"
Icon=$TARGET/icon.png
Terminal=false
Categories=Office;
DESKTOP
echo "登録しました。アプリ一覧から PaperCheck を起動してください。"
echo "Done. Open PaperCheck from the app list."
