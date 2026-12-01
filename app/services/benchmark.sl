# The /benchmark page's numbers (#1105): Score's engraver against VexFlow
# and OpenSheetMusicDisplay, measured by bench/run.mjs in headless
# Chromium. The run writes public/benchmark/results.json (medians and
# spreads) and runs.json (every run); this reads the first and lays it out
# for the page: one table per piece, one row per engine, the best of each
# column marked. Nothing here is typed in by hand.
const BENCHMARK_FILE = "public/benchmark/results.json"
const BENCHMARK_ENGINES = [
  "eui",
  "osmd",
  "vexflow"
]

class Benchmark
  # The run's summary, or nil when the file is missing or unreadable.
  static def summary(path = BENCHMARK_FILE)
    return nil unless File.exists(path)

    JSON.parse(File.read(path)) rescue nil
  end

  # The engine's name as the page prints it, with its version.
  static def engine_name(engine, versions)
    version = versions[engine]["version"].to_s
    return "eui-score (Score) #{version}" if engine == "eui"
    return "OpenSheetMusicDisplay #{version}" if engine == "osmd"

    "VexFlow #{version} + this benchmark's converter"
  end

  # One table per piece: its label and the engines' rows, each a hash of
  # printed values; `best` names the columns where that engine did best.
  static def tables(summary)
    return [] if summary.nil?

    summary["pieces"].map do |piece|
      rows = summary["results"].filter { |row| row["piece"] == piece["id"] }
      {
        "id": piece["id"],
        "label": piece["label"],
        "rows": rows.map { |row| Benchmark.row(row, rows, summary["versions"]) }
      }
    end
  end

  # An engine's row of one piece's table.
  static def row(result, rows, versions)
    loopback = result["loopback"]
    slow = result["10mbit"]
    {
      "engine": result["engine"],
      "name": Benchmark.engine_name(result["engine"], versions),
      "first": Benchmark.ms(loopback["paintedAt"]["median"]),
      "first_spread": Benchmark.spread(loopback["paintedAt"]),
      "first_slow": Benchmark.ms(slow["paintedAt"]["median"]),
      "first_slow_spread": Benchmark.spread(slow["paintedAt"]),
      "warm": Benchmark.ms(result["warmMs"]["median"]),
      "warm_spread": Benchmark.spread(result["warmMs"]),
      "bytes": Benchmark.kb(loopback["transferBytes"]),
      "memory": Benchmark.mb(result["memoryBytes"]["median"]),
      "best": Benchmark.best_columns(result, rows)
    }
  end

  # The columns where `result` has the lowest median of the piece's rows.
  static def best_columns(result, rows)
    columns = {
      "first": fn(row) { row["loopback"]["paintedAt"]["median"] },
      "first_slow": fn(row) { row["10mbit"]["paintedAt"]["median"] },
      "warm": fn(row) { row["warmMs"]["median"] },
      "bytes": fn(row) { row["loopback"]["transferBytes"] },
      "memory": fn(row) { row["memoryBytes"]["median"] }
    }
    columns.keys.filter do |column|
      value = columns[column]
      lowest = rows.map { |row| value(row) }.min()
      value(result) == lowest
    end
  end

  # The engines' library files: name, version, licence, bytes as served and gzipped.
  static def libraries(summary)
    return [] if summary.nil?

    versions = summary["versions"]
    BENCHMARK_ENGINES.map do |engine|
      files = versions[engine]["files"]
      {
        "name": Benchmark.engine_name(engine, versions),
        "licence": versions[engine]["licence"],
        "bytes": Benchmark.kb(files.map(&:bytes).sum),
        "gzip": Benchmark.kb(files.map(&:gzip).sum)
      }
    end
  end

  static def ms(value)
    "#{value.to_f.round()} ms"
  end

  # The middle half of the runs, "p25–p75".
  static def spread(stats)
    "#{stats["p25"].to_f.round()}–#{stats["p75"].to_f.round()}"
  end

  static def kb(bytes)
    "#{(bytes.to_f / 1024).round()} kB"
  end

  static def mb(bytes)
    "#{(bytes.to_f / 1048576).round(1)} MB"
  end
end
