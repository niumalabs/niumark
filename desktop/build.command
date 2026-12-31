#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."
source desktop/env.zsh
[[ "$(uname -m)" == arm64 && "$(uname -s)" == Darwin ]]
npm run build
cargo build --release --locked --bin niumark
version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' desktop/Info.plist)"
[[ "$(target/release/niumark --version)" == "NiuMark $version" ]]
name="NiuMark-$version-macOS-arm64"
mkdir -p release
stage="$(mktemp -d "$PWD/release/.pack.XXXXXXXX")"
dir="$stage/$name"
app="$dir/NiuMark.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp desktop/Info.plist "$app/Contents/"
cp desktop/NiuMark.icns "$app/Contents/Resources/"
cp target/release/niumark "$app/Contents/MacOS/NiuMark"
if otool -L "$app/Contents/MacOS/NiuMark" | tail -n +2 | grep -Ev '^[[:space:]]+/(System/Library|usr/lib)/';then
 echo "出现非系统动态依赖，中止打包"
 exit 1
fi
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
cp desktop/install.command "$dir/安装或升级.command"
chmod 755 "$dir/安装或升级.command"
cp docs/1.1验收指南.md "$dir/使用与验收.md"
# Write the ZIP UTF-8 name flag for the Chinese installer and guide.
(cd "$stage"; /usr/bin/python3 -m zipfile -c "$name.zip" "$name")
(cd "$stage"; shasum -a 256 "$name.zip" > "$name.sha256")
if [[ -e "release/$name" || -e "release/$name.zip" ]]; then
 previous="$(mktemp -d "$PWD/release/previous.XXXXXXXX")"
 for f in "$name" "$name.zip" "$name.sha256"; do
  if [[ -e "release/$f" ]]; then mv "release/$f" "$previous/";fi
 done
fi
mv "$stage/$name" "$stage/$name.zip" "$stage/$name.sha256" release/
rmdir "$stage"
cat "release/$name.sha256"
