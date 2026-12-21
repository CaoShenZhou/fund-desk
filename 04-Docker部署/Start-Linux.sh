#!/bin/sh
exec "$(dirname -- "$0")/../app/bin/launcher.sh" launch-docker "$@"
