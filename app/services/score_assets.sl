# The browser engraver's files (public/eui-score/) and the one version they
# are loaded under.
#
# They are served immutable, for a year, and a module loads the others with
# its own `?v=…`: one version for the whole set keeps a deploy's files
# together. It is a digest of the JavaScript and of `wasm.version`, which
# wasm/build.sh writes from the WebAssembly — computed once per process,
# since a deploy restarts it.
#
# A module asks for the next only once it has run, so on a slow line forty
# round trips came one after another (#418): a page names the modules it
# starts with all at once (`<link rel="modulepreload">`) and the browser
# fetches them together. Which ones is read from the modules' own imports
# (#1101): scripts/module-graph.mjs writes each module's eager imports to
# config/eui_modules.json, and a JS spec holds that file to the modules.

class ScoreAssets
  static cached: String = ""
  static imports: Hash = {}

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

  # Each module's eager imports, config/eui_modules.json (#1101): {"name.js":
  # ["imported.js", …]}. Kept for the process where the version is.
  static def graph
    return ScoreAssets.imports if ScoreAssets.imports.length > 0

    graph = JSON.parse(File.read("config/eui_modules.json"))
    ScoreAssets.imports = graph if ["production", "test"].includes?(getenv("APP_ENV"))
    graph
  end

  # The modules `entries` load as they start, each once: the entries, then
  # what they import, level by level.
  static def module_closure(entries)
    graph = ScoreAssets.graph
    found = []
    queue = entries
    while queue.length > 0
      name = queue[0]
      queue = queue.slice(1, queue.length)
      next if found.includes?(name)

      found.push(name)
      queue = queue + (graph[name] ?? [])
    end
    found
  end

  # What a page that starts `entries` preloads (#418, #1101): {"modules"
  # (each at the set's version), "engine" (the WebAssembly binding) and
  # "wasm" (the engraver), those two at the engraver's own version, as
  # eui-score.js asks for them — nil when nothing loads eui-score.js}.
  static def preloads(entries)
    version = ScoreAssets.version
    modules = ScoreAssets.module_closure(entries)
    engraves = modules.includes?("eui-score.js")
    wasm = (File.read("public/eui-score/wasm.version") rescue "").trim
    {
      "modules": modules.map do |name|
        "/eui-score/#{name}?v=#{version}"
      end,
      "engine": engraves ? "/eui-score/eui_score_web.js?v=#{wasm}" : nil,
      "wasm": engraves ? "/eui-score/eui_score_web_bg.wasm?v=#{wasm}" : nil
    }
  end

  # What the editor's page preloads: studio.js and every module it starts with.
  static def studio_preloads
    ScoreAssets.preloads(["studio.js"])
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
