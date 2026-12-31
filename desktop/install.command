#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"
dest="$HOME/Applications"
mkdir -p "$dest"
target="$dest/NiuMark.app"
if /usr/bin/pgrep -x NiuMark >/dev/null; then
  echo "请先在菜单栏退出牛马知微，再执行升级。"
  exit 1
fi
/usr/bin/codesign --verify --deep --strict NiuMark.app
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' NiuMark.app/Contents/Info.plist)" == local.niumalabs.niumark ]]
temp="$(mktemp -d "$dest/.niumark-install.XXXXXXXX")"
/usr/bin/ditto NiuMark.app "$temp/NiuMark.app"
/usr/bin/codesign --verify --deep --strict "$temp/NiuMark.app"
if [[ -e "$target" ]]; then
  [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$target/Contents/Info.plist")" == local.niumalabs.niumark ]] || { echo '目标不是牛马知微，已取消。';exit 1; }
  previous="$dest/NiuMark-$(date +%Y%m%d-%H%M%S).app"
  [[ ! -e "$previous" ]]
  mv "$target" "$previous"
  echo "上一版保留在 $previous"
fi
if ! mv "$temp/NiuMark.app" "$target"; then
  if [[ -n "${previous:-}" ]]; then mv "$previous" "$target"; fi
  exit 1
fi
rmdir "$temp"
echo "已安装到 $target"
if [[ "${NIUMARK_NO_LAUNCH:-0}" != 1 ]];then open "$target";fi
