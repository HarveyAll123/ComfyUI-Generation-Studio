#!/bin/bash
# Run in place after extracting the entire archive. macOS ships Bash 3.2.
set -eu
umask 022
cd "$(dirname "$0")"
alert() {
  printf '%s\n' "$1"
  /usr/bin/osascript - "$1" <<'APPLESCRIPT' >/dev/null || true
on run argv
  display dialog (item 1 of argv) with title "Generation Studio" buttons {"OK"} default button 1
end run
APPLESCRIPT
}
stop() { alert "$1"; exit 1; }
case "$(/usr/bin/uname -s)" in Darwin) ;; *) printf '%s\n' 'This installer runs on Apple silicon Macs.'; exit 1 ;; esac
if [ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" != "1" ]; then
  stop "This build needs an Apple silicon Mac. Use the Windows installer on a Windows PC."
fi
version="$(/usr/bin/sw_vers -productVersion)"
if [ "${version%%.*}" -lt 13 ]; then
  stop "This build needs macOS 13 or newer for the native interface. Update macOS in System Settings → General → Software Update and run this installer again."
fi
src="../local_generation_studio"
for f in "$src/__init__.py" "$src/device_info.py" "$src/creations.py" "$src/workers.py" "$src/assistant_runtime.py" "$src/remote.py" "$src/timeline.py" "$src/web/index.html" "$src/web/studio.mjs" "$src/web/graph.mjs" "$src/web/history.mjs" "$src/web/queue.mjs" "$src/web/capacity.mjs" "$src/web/workspace.css" Info.plist GenerationStudio.icns main.swift; do
  [ -f "$f" ] || stop "The package is incomplete. Extract the entire ZIP together, keep the mac folder next to local_generation_studio, and run this installer again."
done
check_tools() {
  /usr/bin/xcode-select -p >/dev/null 2>&1 &&
  /usr/bin/xcrun --sdk macosx --find swiftc >/dev/null 2>&1 &&
  /usr/bin/xcrun --sdk macosx --show-sdk-path >/dev/null 2>&1 &&
  /usr/bin/xcrun --sdk macosx swiftc --version >/dev/null 2>&1
}
while ! check_tools; do
  action="$(/usr/bin/osascript <<'APPLESCRIPT' || true
set helpText to "Apple’s Swift compiler and macOS SDK are required once to build this app." & return & return & "1. Click Install Tools and accept Apple’s installer." & return & "2. Let the installation finish. If Xcode is already installed, open it once and finish setup." & return & "3. Click Check Again here."
return button returned of (display dialog helpText with title "Generation Studio • Apple developer tools" buttons {"Quit", "Install Tools", "Check Again"} default button "Check Again")
APPLESCRIPT
)"
  case "$action" in
    "Install Tools") /usr/bin/xcode-select --install || alert "If the tools are already installed, see System Settings → General → Software Update. You can also open Xcode once to complete its setup." ;;
    "Check Again") ;;
    *) exit 1 ;;
  esac
done

dest="$HOME/Applications"
app="$dest/Generation Studio.app"
exe="Contents/MacOS/GenerationStudio"
mkdir -p "$dest"
if [ -e "$app" ] || [ -L "$app" ]; then
  [ ! -L "$app" ] && [ -f "$app/Contents/Info.plist" ] &&
    [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist" 2>/dev/null)" = "local.generationstudio.app" ] ||
    stop "Another item already uses the name Generation Studio.app in your Applications folder. Move that item yourself and try again."
  if /usr/bin/pgrep -x GenerationStudio >/dev/null 2>&1; then
    stop "Quit Generation Studio using ⌘Q, then run this installer again. Your ComfyUI build can keep running."
  fi
fi
work="$(/usr/bin/mktemp -d "$dest/.studio-build.XXXXXXXX")"
new="$work/Generation Studio.app"
resources="$new/Contents/Resources"
mkdir -p "$new/Contents/MacOS" "$resources"
cp Info.plist "$new/Contents/"
cp GenerationStudio.icns "$resources/"
/usr/bin/ditto "$src" "$resources/local_generation_studio"
printf '%s\n' "Building Generation Studio for this Mac…"
if ! /usr/bin/xcrun --sdk macosx swiftc -parse-as-library -swift-version 5 -target arm64-apple-macos13.0 -framework AppKit -framework WebKit -O main.swift -o "$new/$exe"; then
  stop "The Mac build failed. Check the compiler message above. Update Apple’s Command Line Tools in Software Update, then rerun the installer. Existing installations are unchanged."
fi
/usr/bin/codesign --force --sign - --timestamp=none "$new" || stop "macOS could not sign the local build. Review the Terminal message and retry."
/usr/bin/codesign --verify --strict "$new" || stop "macOS could not verify this build. Review the Terminal message and retry."
previous=""
if [ -e "$app" ]; then
  backups="$HOME/Library/Application Support/Generation Studio/Backups"
  mkdir -p "$backups"
  previous="$backups/Generation Studio $(/bin/date +%Y%m%d-%H%M%S)-$$.app"
  mv "$app" "$previous"
fi
if ! mv "$new" "$app"; then
  if [ -n "$previous" ] && [ ! -e "$app" ]; then mv "$previous" "$app"; fi
  stop "Unable to install the app in your Applications folder. Check folder permissions and retry."
fi
rmdir "$work" || true
shortcut="$HOME/Desktop/Generation Studio.app"
if [ -d "$HOME/Desktop" ] && [ ! -e "$shortcut" ] && [ ! -L "$shortcut" ]; then
  ln -s "$app" "$shortcut" || printf '%s\n' "Optional desktop shortcut unavailable. Use $app"
fi
printf '%s\n' "Installed $app"
/usr/bin/open "$app" || alert "Open Generation Studio from your Applications folder to continue setup."
