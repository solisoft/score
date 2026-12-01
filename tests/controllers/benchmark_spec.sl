# /benchmark (#1105): the method, the measured numbers read from
# public/benchmark/results.json, the renders side by side, in English and
# in French; and Benchmark, which lays the numbers out.
describe("GET /benchmark") do
  test("prints a table per piece, a row per engine, with the run's own numbers") do
    response = get("/benchmark")
    assert_eq(res_status(response), 200)
    tables = assigns()["tables"]
    summary = Benchmark.summary
    assert_eq(tables.length, summary["pieces"].length)
    tables.each do |table|
      assert_eq(table["rows"].map(&:engine), [
        "eui",
        "osmd",
        "vexflow"
      ])
    end
    body = res_body(response)
    first = summary["results"][0]
    assert_contains(body, Benchmark.ms(first["loopback"]["paintedAt"]["median"]))
    assert_contains(body, "OpenSheetMusicDisplay #{summary["versions"]["osmd"]["version"]}")
    assert_contains(body, "VexFlow #{summary["versions"]["vexflow"]["version"]}")
    assert_contains(body, "BSD-3-Clause")
    assert_contains(body, "LilyPond was not measured")
    assert_contains(body, "node run.mjs")
  end

  test("shows every engine's render of every piece, and each capture is there") do
    body = res_body(get("/benchmark"))
    Benchmark.summary["pieces"].each do |piece|
      ["eui", "osmd", "vexflow"].each do |engine|
        assert_contains(body, "src=\"/benchmark/#{piece["id"]}-#{engine}.webp\"")
        assert(File.exists("public/benchmark/#{piece["id"]}-#{engine}.webp"), "#{piece["id"]}-#{engine}.webp")
      end
    end
  end

  test("has a defect grid with a column per engine") do
    body = res_body(get("/benchmark"))
    assert_contains(body, "Defects, looked for in the renders")
    assert_contains(body, "<th>VexFlow + converter</th>")
    assert_contains(body, "printed twice, over each staff")
  end

  test("is in French at /fr/benchmark, numbers and all") do
    response = get("/fr/benchmark")
    assert_eq(res_status(response), 200)
    body = res_body(response)
    assert_contains(body, "Le graveur de Score, mesuré face à VexFlow et OpenSheetMusicDisplay")
    assert_contains(body, "<th>VexFlow + convertisseur</th>")
    assert_contains(body, "le convertisseur du banc")
    assert_not(body.contains("this benchmark's converter"))
    assert_eq(assigns()["tables"].length, 4)
  end

  test("is linked from the footer, in the page's language") do
    assert_contains(res_body(get("/guide")), "<a href=\"/benchmark\">Benchmark</a>")
    assert_contains(res_body(get("/fr/guide")), "<a href=\"/fr/benchmark\">Banc d&#x27;essai</a>")
  end
end

describe("Benchmark") do
  test("reads nothing from a missing file, and lays nothing out") do
    assert_null(Benchmark.summary("public/benchmark/no-such-file.json"))
    assert_eq(Benchmark.tables(nil), [])
    assert_eq(Benchmark.libraries(nil), [])
  end

  test("marks as best only the lowest of each column, ties included") do
    fast = {
      "loopback": {"paintedAt": {"median": 100}, "transferBytes": 900},
      "10mbit": {"paintedAt": {"median": 900}},
      "warmMs": {"median": 5},
      "memoryBytes": {"median": 8}
    }
    small = {
      "loopback": {"paintedAt": {"median": 300}, "transferBytes": 400},
      "10mbit": {"paintedAt": {"median": 700}},
      "warmMs": {"median": 5},
      "memoryBytes": {"median": 3}
    }
    rows = [fast, small]
    assert_eq(Benchmark.best_columns(fast, rows), ["first", "warm"])
    assert_eq(Benchmark.best_columns(small, rows), [
      "first_slow",
      "warm",
      "bytes",
      "memory"
    ])
  end

  test("prints times, spreads and sizes rounded") do
    assert_eq(Benchmark.ms(81.6), "82 ms")
    assert_eq(Benchmark.spread({
      "p25": 80.2,
      "p75": 99.7
    }), "80–100")
    assert_eq(Benchmark.kb(617472), "603 kB")
    assert_eq(Benchmark.mb(5452595), "5.2 MB")
  end

  test("names each engine with its version") do
    versions = {
      "eui": {"version": "abc"},
      "osmd": {"version": "2.3.1"},
      "vexflow": {"version": "5.0.0"}
    }
    assert_eq(Benchmark.engine_name("eui", versions), "eui-score (Score) abc")
    assert_eq(Benchmark.engine_name("osmd", versions), "OpenSheetMusicDisplay 2.3.1")
    assert_eq(Benchmark.engine_name("vexflow", versions), "VexFlow 5.0.0 + this benchmark's converter")
  end
end
