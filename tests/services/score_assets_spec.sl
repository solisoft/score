describe("ScoreAssets") do
  test("names the browser files' version, the same on every call") do
    first = ScoreAssets.version
    assert_eq(first.length, 12)
    assert_eq(ScoreAssets.version, first)
  end

  test("answers a module that re-exports a file at that version") do
    entry = ScoreAssets.entry("studio.js")
    assert_eq(entry["status"], 200)
    assert_contains(entry["body"], "/eui-score/studio.js?v=#{ScoreAssets.version}")
  end

  test("ships the player, its synthesizer and the sounds' licence; no player from a CDN") do
    shipped = [
      "player.js",
      "vendor/spessasynth.js",
      "vendor/spessasynth_processor.min.js",
      "vendor/SPESSASYNTH_LICENSE",
      "vendor/STB_VORBIS_LICENSE",
      "vendor/FFLATE_LICENSE"
    ]
    shipped.each do |name|
      assert(File.exists("public/eui-score/#{name}"), name)
    end
    assert_contains(File.read("public/soundfonts/MuseScore_General_License.txt"), "MIT license")
    # What SpessaSynth carries inside (#1112): stb_vorbis's own licence, and fflate's.
    assert_contains(File.read("public/eui-score/vendor/STB_VORBIS_LICENSE"), "ALTERNATIVE A - MIT License")
    assert_contains(File.read("public/eui-score/vendor/STB_VORBIS_LICENSE"), "Copyright (c) 2017 Sean Barrett")
    assert_contains(File.read("public/eui-score/vendor/FFLATE_LICENSE"), "Copyright (c) 2023 Arjun Barrett")
    notice = File.read("NOTICE.md")
    ["STB_VORBIS_LICENSE", "FFLATE_LICENSE", "MuseScore_General v0.2", "public/images/"].each do |named|
      assert_contains(notice, named)
    end
    ["public/eui-score/studio.js", "public/js/score.js"].each do |path|
      code = File.read(path)
      assert_not(code.contains("cdn.jsdelivr.net"), path)
      assert_contains(code, "player.js")
    end
  end

  describe("the editor's preloads (#418, #1101)") do
    test("name every module studio.js and its parts load as they start, each a file at the set's version") do
      preloads = ScoreAssets.studio_preloads
      listed = preloads["modules"].map do |href|
        Regex.replace("\\?v=.*$", Regex.replace("^/eui-score/", href, ""), "")
      end
      assert_eq(listed[0], "studio.js")
      assert(listed.includes?("studio-draw.js"))
      assert_contains(preloads["modules"][0], "?v=#{ScoreAssets.version}")
      listed.each do |name|
        assert(File.exists("public/eui-score/#{name}"), "#{name} is a file")
      end
      assert_eq(listed.uniq.length, listed.length, "each module once")
      # studio.js's own eager imports: the awaited ones and the parts it installs.
      studio = File.read("public/eui-score/studio.js")
      eager = Regex.find_all("(?m)^(?:const [^\\n]*= await import\\(`|  import\\(`)\\./[a-z0-9-]+\\.js", studio)
      assert(eager.length > 30, "studio.js imports its modules")
      eager.each do |found|
        name = Regex.replace("^.*\\./", found["match"], "")
        assert(listed.includes?(name), "#{name}, imported by studio.js, is preloaded")
      end
      # What each preloaded module imports in turn, at its top: the whole graph.
      wanted = listed.map do |name|
        ScoreAssets.graph[name] ?? []
      end.flatten.uniq
      missing = wanted.filter do |name|
        !listed.includes?(name)
      end
      assert_eq(missing, [], "imported by a preloaded module, and not preloaded")
      # The model's modules, gathered by score-model.js, all of them.
      ["model-music.js", "model-read.js", "model-play.js", "model-edit.js", "model-perform.js"].each do |name|
        assert(listed.includes?(name), name)
      end
      # The engraver at its own version, as eui-score.js asks for it.
      wasm = File.read("public/eui-score/wasm.version").trim
      assert_eq(preloads["engine"], "/eui-score/eui_score_web.js?v=#{wasm}")
      assert_eq(preloads["wasm"], "/eui-score/eui_score_web_bg.wasm?v=#{wasm}")
      assert_contains(File.read("public/eui-score/eui-score.js"), "const WASM = \"#{wasm}\";")
      # A module loaded only when asked for (MusicXML, the patterns' tools) is not.
      assert_not(listed.includes?("musicxml.js"))
      assert_not(listed.includes?("pattern-tools.js"))
      assert_not(listed.includes?("accompaniments.js"), "loaded with the patterns' tools, when asked for")
    end
  end

  describe("the import graph (#1101)") do
    test("names each module's eager imports, every one a file") do
      graph = ScoreAssets.graph
      assert_eq(graph["score-model.js"].length, 10)
      assert(graph["studio.js"].includes?("score-model.js"))
      named = graph.keys + graph.keys.map do |name|
        graph[name]
      end.flatten
      named.uniq.each do |name|
        assert(File.exists("public/eui-score/#{name}"), "#{name} is a file")
      end
      # The binding is asked for at the engraver's version, not the set's: never in the graph.
      assert_not(graph.keys.includes?("eui_score_web.js"))
    end

    test("closes over the imports, each module once, the entries first") do
      found = ScoreAssets.module_closure(["heard.js"])
      assert_eq(found[0], "heard.js")
      assert(found.includes?("score-model-lite.js"))
      assert(found.includes?("model-play.js"))
      assert(found.includes?("model-music.js"))
      assert_eq(found.uniq.length, found.length)
      # Play reads and plays: the editing half of the model stays away.
      ["score-model.js", "model-edit.js", "model-staves.js", "model-layout.js", "model-perform.js"].each do |name|
        assert_not(found.includes?(name), name)
      end
      assert_eq(ScoreAssets.module_closure([]), [])
      assert_eq(ScoreAssets.module_closure(["no-such.js"]), ["no-such.js"])
    end

    test("a page that never engraves preloads no engraver") do
      preloads = ScoreAssets.preloads(["words.js"])
      assert_eq(preloads["modules"], ["/eui-score/words.js?v=#{ScoreAssets.version}"])
      assert_null(preloads["engine"])
      assert_null(preloads["wasm"])
    end

    test("the embed page's: the element, the editable score, their words and the engraver, no model") do
      preloads = ScoreAssets.preloads(["eui-score.js", "eui-score-editor.js"])
      listed = preloads["modules"].map do |href|
        Regex.replace("\\?v=.*$", Regex.replace("^/eui-score/", href, ""), "")
      end
      assert_eq(listed, [
        "eui-score.js",
        "eui-score-editor.js",
        "words.js"
      ])
      assert_contains(preloads["engine"], "/eui-score/eui_score_web.js?v=")
    end
  end
end
