#!/bin/zsh
base="${0:A:h:h}/app"
exec "$base/bin/fund-desk-macos" launch-docker "$base" "$@"
