#!/usr/bin/env bash
set -eu
here="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
if [ ! -x /usr/bin/python3 ]; then
    help="Install your distribution's Python 3, PyGObject, GTK 3 and WebKitGTK 4.1 packages. See linux/README.md, then run bash linux/install.sh again."
    printf '%s\n' "$help" >&2
    if [ "$#" -eq 0 ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v zenity >/dev/null 2>&1; then
        zenity --warning --title='Generation Studio Setup' --text="$help" || :
    fi
    exit 1
fi
exec /usr/bin/python3 -B "$here/setup_studio.py" "$@"
