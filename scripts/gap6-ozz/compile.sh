#!/usr/bin/env bash
set -eu
root=${1:?pass the ozz source directory}
libs=$root/build/src
g++ -std=c++17 -O3 -DNDEBUG -I"$root/include" "$(dirname "$0")/sample.cc" \
  "$libs/animation/offline/libozz_animation_offline.a" \
  "$libs/animation/runtime/libozz_animation.a" "$libs/base/libozz_base.a" \
  -o "$root/build/sample"
