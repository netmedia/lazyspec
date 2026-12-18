#!/bin/sh
# LazySpec - install-vscode.sh: installs or updates this repository's VS Code extensions - LazySpec
# (vscode/lazyspec.vsix) and netmedia.md (the newest netmedia-md/releases/netmedia.md-<version>.vsix) - in every
# editor built on VS Code found (VS Code, VS Code Insiders, Cursor, Windsurf, VSCodium). macOS and Linux; on
# Windows: install-vscode.exe.
#   ./install-vscode.sh                    every editor found, both extensions
#   ./install-vscode.sh cursor             only these editors (code, code-insiders, cursor, windsurf, codium)
#   ./install-vscode.sh --only md          only these extensions (lazyspec, md)
#   ./install-vscode.sh --uninstall        removes them (netmedia.lazyspec, netmedia.md)
# After a git pull: run it again to update them.
# Netmedia | https://netmedia.agency | https://github.com/netmedia/lazyspec

here=$(cd "$(dirname "$0")" && pwd)
uninstall=0
only=""
exts=""
next=""
for a in "$@"; do
  if [ "$next" = ext ]; then exts="$exts $a"; next=""; continue; fi
  case "$a" in
    --uninstall|-u) uninstall=1 ;;
    --only|--extension) next=ext ;;
    -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}/  /'; exit 0 ;;
    *) only="$only $a" ;;
  esac
done
[ -z "$exts" ] && exts="lazyspec md"

# The newest netmedia.md build: the newest stable, else the newest alpha or beta.
md_vsix() {
  v=$(ls "$here"/netmedia-md/releases/netmedia.md-*.vsix 2>/dev/null | grep -v -e '-alpha\.vsix$' -e '-beta\.vsix$' | sort -t- -k2 -V | tail -1)
  [ -z "$v" ] && v=$(ls "$here"/netmedia-md/releases/netmedia.md-*.vsix 2>/dev/null | sort -t- -k2 -V | tail -1)
  echo "${v:-$here/netmedia-md/releases/netmedia.md-<version>.vsix}"
}
# An extension's id, name, VSIX and how to build it.
ext_id() { case $1 in lazyspec) echo netmedia.lazyspec ;; md) echo netmedia.md ;; esac; }
ext_name() { case $1 in lazyspec) echo LazySpec ;; md) echo netmedia.md ;; esac; }
ext_vsix() { case $1 in lazyspec) echo "$here/vscode/lazyspec.vsix" ;; md) md_vsix ;; esac; }
ext_build() { case $1 in lazyspec) echo "cd vscode; npm install; npm run package" ;; md) echo "cd netmedia-md; npm ci; npm run package" ;; esac; }
# A VSIX's version, from its extension/package.json.
vsix_version() { unzip -p "$1" extension/package.json 2>/dev/null | sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' | head -1; }

for e in $exts; do
  case $e in lazyspec|md) ;; *) echo "  ERROR: unknown extension $e (lazyspec, md)."; exit 1 ;; esac
  if [ $uninstall = 0 ] && [ ! -f "$(ext_vsix "$e")" ]; then
    echo "  ERROR: $(ext_vsix "$e") isn't there ($(ext_build "$e")).";  exit 1
  fi
done

echo ""
echo "  LazySpec and netmedia.md for VS Code, Cursor, Windsurf"
echo ""
found=0; failed=0
for cmd in code code-insiders cursor windsurf codium; do
  [ -n "$only" ] && case " $only " in *" $cmd "*) ;; *) continue ;; esac
  case $cmd in
    code) app="Visual Studio Code"; name="VS Code" ;;
    code-insiders) app="Visual Studio Code - Insiders"; name="VS Code Insiders" ;;
    cursor) app="Cursor"; name="Cursor" ;;
    windsurf) app="Windsurf"; name="Windsurf" ;;
    codium) app="VSCodium"; name="VSCodium" ;;
  esac
  exe=$(command -v "$cmd" 2>/dev/null)
  [ -z "$exe" ] && [ -x "/Applications/$app.app/Contents/Resources/app/bin/$cmd" ] && exe="/Applications/$app.app/Contents/Resources/app/bin/$cmd"
  [ -z "$exe" ] && { [ -n "$only" ] && echo "  - $name: not found"; continue; }
  found=$((found + 1))
  had=$("$exe" --list-extensions --show-versions 2>/dev/null)
  echo "  $name"
  for e in $exts; do
    id=$(ext_id "$e"); ename=$(ext_name "$e")
    before=$(echo "$had" | grep -i "^$id@" | head -1 | sed 's/^[^@]*@//')
    if [ $uninstall = 1 ]; then
      [ -z "$before" ] && { echo "    - $ename: not installed"; continue; }
      out=$("$exe" --uninstall-extension "$id" 2>&1); rc=$?; what="removed ($before)"
    else
      vsix=$(ext_vsix "$e"); ver=$(vsix_version "$vsix")
      out=$("$exe" --install-extension "$vsix" --force 2>&1); rc=$?
      if [ -z "$before" ]; then what="installed $ver"
      elif [ "$before" = "$ver" ]; then what="$ver, reinstalled"
      else what="$before → $ver"; fi
    fi
    if [ $rc = 0 ]; then echo "    ✓ $ename: $what"; else failed=$((failed + 1)); echo "    ✗ $ename: $out"; fi
  done
done
echo ""
if [ $found = 0 ]; then
  echo "  No VS Code, Cursor, Windsurf or VSCodium found. In the editor: Extensions: Install from VSIX... and pick vscode/lazyspec.vsix and $(md_vsix)."
  exit 1
fi
[ $uninstall = 1 ] || [ $failed != 0 ] || echo "  Done: reload the editor's window. The checklist icon in the activity bar opens LazySpec; netmedia.md opens Markdown as a document."
[ $failed = 0 ]
