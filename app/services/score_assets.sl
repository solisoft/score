# The browser engraver's files (public/eui-score/) and the one version they
# are loaded under.
#
# They are served immutable, for a year, and a module loads the others with
# its own `?v=…`: one version for the whole set keeps a deploy's files
# together. It is a digest of the JavaScript and of `wasm.version`, which
# wasm/build.sh writes from the WebAssembly — computed once per process,
# since a deploy restarts it.
# The modules the score editor (studio.js) loads as it starts: its own
# imports, the parts it installs and what those import in turn. Each module
# asks for the next only once it has run, so on a slow line forty round trips
# came one after another (#418); the editor's page names them all at once
# (`<link rel="modulepreload">`) and the browser fetches them together. A spec
# holds this list to studio.js's imports.
const SCORE_STUDIO_MODULES = [
  "studio.js",
  "words.js",
  "eui-score.js",
  "score-model.js",
  "player.js",
  "piano-roll.js",
  "shortcuts.js",
  "shortcuts-ui.js",
  "midi-sync.js",
  "mixer.js",
  "velocity.js",
  "mixer-ui.js",
  "practice.js",
  "synth.js",
  "soundbank.js",
  "orchestra.js",
  "mpe.js",
  "instruments-ui.js",
  "feel.js",
  "automation.js",
  "sound.js",
  "channels.js",
  "graces.js",
  "automation-ui.js",
  "sound-ui.js",
  "audio-ui.js",
  "pitch.js",
  "takes.js",
  "follow.js",
  "mic.js",
  "undo-history.js",
  "header-fields.js",
  "merge.js",
  "studio-toolbox.js",
  "studio-files.js",
  "studio-text.js",
  "studio-selection.js",
  "score-tools.js",
  "studio-history.js",
  "studio-source.js",
  "studio-input.js",
  "studio-commands.js",
  "studio-clipboard.js",
  "studio-words.js",
  "voicings.js",
  "drums.js",
  "patterns.js",
  "riffs.js",
  "accompaniments.js",
  "studio-draw.js",
  "studio-peers.js",
  "studio-roll.js",
  "studio-velocity.js",
  "studio-pointer.js",
  "studio-ghost.js",
  "ghost.js",
  "studio-playback.js",
  "studio-mix.js",
  "studio-recording.js",
  "studio-review.js",
  "studio-signs.js",
  "review.js",
  "cues.js",
  "studio-instrument-change.js"
]

class ScoreAssets
  static cached: String = ""

  # The files the version is a digest of, by their path from public/eui-score/.
  static def parts

    # Every module of the set, whatever its name (heard.js, #682, was missing
    # from a list kept by hand: a change to it alone kept the old version).
    modules = File.glob("public/eui-score/*.js").map do |path|
      path.split("/").last
    end.sort
    # The built-in orchestra's manifest too (#1040): the modules ask for it
    # under this version, and it is served immutable — a bank made again must
    # be another address.
    modules + ["vendor/README.md", "wasm.version", "../soundfonts/orchestra.json"]
  end

  static def version
    return ScoreAssets.cached unless ScoreAssets.cached.blank?

    text = ScoreAssets.parts.map do |name|
      File.read("public/eui-score/#{name}") rescue name
    end.join("\n")
    digest = Crypto.sha256(text).substring(0, 12)
    # Kept for the process in production, where a deploy restarts it, and in
    # the specs (every page asks for it, #689); read again each time in
    # development, where the files change under a running server.
    ScoreAssets.cached = digest if ["production", "test"].includes?(getenv("APP_ENV"))
    digest
  end

  # What the editor's page preloads (#418): {"modules" (each at the set's
  # version), "engine" (the WebAssembly binding) and "wasm" (the engraver),
  # those two at the engraver's own version, as eui-score.js asks for them}.
  static def studio_preloads
    version = ScoreAssets.version
    wasm = (File.read("public/eui-score/wasm.version") rescue "").trim
    {
      "modules": SCORE_STUDIO_MODULES.map do |name|
        "/eui-score/#{name}?v=#{version}"
      end,
      "engine": "/eui-score/eui_score_web.js?v=#{wasm}",
      "wasm": "/eui-score/eui_score_web_bg.wasm?v=#{wasm}"
    }
  end

  # A module at a stable address that loads the current version: what other
  # sites link to (`/eui-score.js`), kept five minutes in their caches.
  static def entry(file)
    {
      "status": 200,
      "headers": {"Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300"},
      "body": "export * from \"/eui-score/#{file}?v=#{ScoreAssets.version}\";\n"
    }
  end
end
