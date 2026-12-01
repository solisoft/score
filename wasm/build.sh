#!/usr/bin/env bash
# Builds the browser module into public/eui-score/, where the site serves it
# and any page can load it. Needs the wasm32 target and wasm-bindgen 0.2.126:
#   rustup target add wasm32-unknown-unknown
#   cargo install wasm-bindgen-cli --version 0.2.126 --locked
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../public/eui-score"
# EUI_LOCAL=<an eui checkout> builds against that checkout instead of the pin
# (bin/engraver-dev, #1116): cargo patches both eui crates to its paths, and
# Cargo.lock is put back as it was afterwards. engraver/REVISION then says
# "local …", which the deploy's "One engraver" check refuses.
patch=()
if [ -n "${EUI_LOCAL:-}" ]; then
  eui="$(cd "$EUI_LOCAL" && pwd)"
  [ -f "$eui/crates/eui-score/Cargo.toml" ] || { echo "EUI_LOCAL: $eui is not an eui checkout" >&2; exit 1; }
  patch=(--config "patch.\"https://github.com/solisoft/eui\".eui-score.path=\"$eui/crates/eui-score\""
         --config "patch.\"https://github.com/solisoft/eui\".eui-score-server.path=\"$eui/crates/eui-score-server\"")
  cp "$here/Cargo.lock" "$here/Cargo.lock.pinned"
  trap 'mv "$here/Cargo.lock.pinned" "$here/Cargo.lock"' EXIT
fi
cargo build "${patch[@]}" --manifest-path "$here/Cargo.toml" --release --target wasm32-unknown-unknown
wasm-bindgen --target web --no-typescript --out-dir "$out" \
  "$here/target/wasm32-unknown-unknown/release/eui_score_web.wasm"
if command -v wasm-opt >/dev/null; then
  wasm-opt -Oz -o "$out/eui_score_web_bg.wasm" "$out/eui_score_web_bg.wasm"
fi
# The WebAssembly's own digest: the site's asset version is made from it
# and from the JavaScript (app/services/score_assets.sl).
sha256sum "$out/eui_score_web_bg.wasm" | cut -c1-16 > "$out/wasm.version"
# …and eui-score.js asks for the binding and the WebAssembly by it.
perl -pi -e "s/^const WASM = \".*\";/const WASM = \"$(cat "$out/wasm.version")\";/" "$out/eui-score.js"
# The server's engraver (#1090): eui-score-server at the same pin, the module
# soli.toml names ([eui] score_wasm). Kept out of public/: only Soli reads it.
cargo build "${patch[@]}" --manifest-path "$here/Cargo.toml" --release --target wasm32-unknown-unknown -p eui-score-server-app
mkdir -p "$here/../engraver"
cp "$here/target/wasm32-unknown-unknown/release/score_engraver.wasm" "$here/../engraver/eui_score_server.wasm"
if [ -n "${EUI_LOCAL:-}" ]; then
  dirty="$(git -C "$eui" status --porcelain -- crates | grep -q . && echo " +changes" || true)"
  echo "local $(git -C "$eui" rev-parse --short=7 HEAD)$dirty $eui" > "$here/../engraver/REVISION"
else
  grep -oE '^eui-score-server = \{ git = "[^"]+", rev = "[0-9a-f]+"' "$here/Cargo.toml" | grep -oE '[0-9a-f]{7,}"$' | tr -d '"' > "$here/../engraver/REVISION"
fi
# The fonts the engraver draws with travel inside both modules: their
# licences go with them (#1108) — Emmentaler (OFL 1.1, the glyph table stays
# under it) and TeX Gyre Schola (GUST Font License), from eui-score's source
# at the pin.
eui_score_dir="$(cargo metadata "${patch[@]}" --manifest-path "$here/Cargo.toml" --format-version 1 \
  | python3 -c 'import json,sys; print(next(p["manifest_path"] for p in json.load(sys.stdin)["packages"] if p["name"] == "eui-score").rsplit("/", 1)[0])')"
for f in LICENSE-Emmentaler.txt LICENSE-TeX-Gyre.txt; do
  cp "$eui_score_dir/data/$f" "$out/$f"
  cp "$eui_score_dir/data/$f" "$here/../engraver/$f"
done
# The crates both modules link, with their copyright lines and licences (#1109).
python3 "$here/../scripts/third-party-notices.py" "$here/Cargo.toml" wasm32-unknown-unknown eui-score-web eui-score-server-app > "$out/THIRD-PARTY-NOTICES.txt"
cp "$out/THIRD-PARTY-NOTICES.txt" "$here/../engraver/THIRD-PARTY-NOTICES.txt"
ls -l "$out" "$here/../engraver"
