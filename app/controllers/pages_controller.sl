# The reading pages: how to use the engraver, the notation it reads, and what
# it refuses.
class PagesController < Controller
  # GET /guide — score(), the native builtins, MIDI and PDF
  def guide
    @_page_texts("guide")
    hello = ScoreLibrary.source_named("syntax/hello")
    @hello = ScoreSvg.figure(hello, 640, 9)
    @marked = ScoreSvg.marked_figure(hello, 640, 9, {
      "1": "#8b2b2c",
      "3": "#a7843d"
    })
    waltz = ScoreLibrary.source_named("piano/waltz")
    @narrow = ScoreSvg.figure(waltz, 440, 5.5)
    @wide = ScoreSvg.figure(waltz, 1000, 6.5)
    @_in_language("guide")
  end

  # GET /syntax — the LilyPond subset, one engraved snippet per construct
  def syntax
    @_page_texts("syntax")
    @figures = ScoreSvg.figures(ScoreLibrary.snippets, 700, 7)
    @_in_language("syntax")
  end

  # GET /embed — eui-score in the browser, on any site
  def embed
    @eui_version = ScoreAssets.version
    # The element, the editable score and what they import, fetched at once (#1101).
    @embed_preloads = ScoreAssets.preloads(["eui-score.js", "eui-score-editor.js"])
    @_page_texts("embed")
    @_in_language("embed")
  end

  # GET /licensing — commercial licensing for eui-score and the Studio SDK
  def licensing
    @eui_version = ScoreAssets.version
    @licensing_preloads = ScoreAssets.preloads(["eui-score.js"])
    @contact_email = Licensing.email
    @samples = Licensing.samples.map do |sample|
      sample.merge({"src": example_source_path(sample["category"], sample["slug"])})
    end
    @_page_texts("licensing")
    @_in_language("licensing")
  end

  # GET /claude — Score in Claude: the MCP server, installed in Claude Code,
  # claude.ai, Claude Desktop and other MCP clients (#464)
  def claude
    base = auth_base_url()
    @mcp_url = base + "/mcp"
    @skill_install = ScoreMcp.skill_install_command(base)
    @skill_url = base + "/skills/transcribe-score/SKILL.md"
    @_page_texts("claude")
    @_in_language("claude")
  end

  # GET /limits — what the engraver refuses, with its own messages
  def limits
    @_page_texts("limits")
    @refusals = ScoreLibrary.refusals.map do |refusal|
      laid = eui_score_layout(refusal["src"], 100, {})
      refusal.merge({"message": laid["error"]})
    end
    @_in_language("limits")
  end

  # GET /benchmark — Score's engraver against VexFlow and OpenSheetMusicDisplay,
  # measured: the method, the numbers, the renders side by side (#1105)
  def benchmark
    @_page_texts("benchmark")
    summary = Benchmark.summary
    @machine = summary&.machine
    @tables = Benchmark.tables(summary)
    @libraries = Benchmark.libraries(summary)
    @pieces = summary.nil? ? [] : summary["pieces"]
    @_in_language("benchmark")
  end

  # GET /pricing — the paid plan's page is gone (#699, #1097): a 301 to the
  # home page in the same language, so links to it keep working
  def pricing
    {
      "status": 301,
      "headers": {"Location": SiteLocale.path(root_path())},
      "body": ""
    }
  end

  # GET /changelog — what changed lately, on the site and in the engraver
  def changelog
    @_page_texts("changelog")
    # The Pricing page is gone (#1097): the entries that linked it lead home.
    pages = {
      "playground": playground_path(),
      "limits": SiteLocale.path(limits_path()),
      "pricing": SiteLocale.path(root_path()),
      "claude": SiteLocale.path(claude_path()),
      "embed": SiteLocale.path(embed_path()),
      "benchmark": SiteLocale.path(benchmark_path()),
      "home": SiteLocale.path(root_path()),
      "app": app_home_path()
    }
    @days = Changelog.shown(AppSetup.ready?).map do |day|
      entries = day["entries"].map do |entry|
        entry.merge({
          "label": Changelog.area_label(entry["area"]),
          "href": pages[entry["link"].to_s],
          "sample": Changelog.sample(entry["sample"])
        })
      end
      day.merge({"entries": entries, "heading": Changelog.day_heading(day["date"], I18n.locale())})
    end
  end

  private

  # The page's @title and @description in the request's language (#471).
  def _page_texts(page)
    @title = SiteText.t("pages.#{page}.title")
    @description = SiteText.t("pages.#{page}.description")
  end

  # In French, the page's French template (app/views/pages/fr/), else the
  # English one by convention (#471): a page of prose is translated whole.
  def _in_language(page)
    return nil unless I18n.locale() == "fr"

    render("pages/fr/#{page}")
  end
end
