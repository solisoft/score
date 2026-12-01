# The landing page, and the probe soli-proxy health-checks.
class HomeController < Controller
  # GET / — the app and what it does, section by section (HOME_FEATURES),
  # then the engraver for developers, and that it is free (#699)
  def index
    @title = SiteText.t("home.title")
    @description = SiteText.t("home.description")
    @app_open = AppSetup.ready?
    @features = HomeFeatures.all.map do |feature|
      feature.merge({"href": @_href(feature["link"], @app_open)})
    end
    @feature_groups = HomeFeatures.groups(@features)
    @shot_width = HOME_SHOT_WIDTH
    @shot_height = HOME_SHOT_HEIGHT
    # Every engraving the page shows, read in one query: the hero's scores,
    # and the example's drawing and MIDI file.
    example = {"home": ScoreLibrary.source_named("syntax/home")}
    kept = Engraving.recall_many(HomeHeroScores.preview_digests + ScoreSvg.figure_digests(example, 520, 8))
    @hero_scores = HomeHeroScores.previews(kept)
    @engraved = ScoreSvg.figures(example, 520, 8, kept)["home"]
    @example_count = ScoreLibrary.examples.length
  end

  # GET /hero/scores/:slug — full-resolution engraving and MIDI for the hero folio lightbox
  def hero_score
    score = HomeHeroScores.named(params["slug"])
    halt(404, "Unknown score") if score.nil?

    {
      "status": 200,
      "headers": {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=3600"},
      "body": HomeHeroScores.full(score).to_json
    }
  end

  # GET /health — liveness: the process answers (soli-proxy's slot check)
  def health
    {
      "status": 200,
      "headers": {"Content-Type": "application/json"},
      "body": "{\"status\":\"ok\"}"
    }
  end

  # GET /health/deep — readiness: the database answers and no job waits
  # far past its time; 503 with the reasons otherwise (Readiness)
  def ready
    report = Readiness.check
    {
      "status": report["ready"] ? 200 : 503,
      "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
      "body": {"status": report["ready"] ? "ok" : "not ready", "problems": report["problems"]}.to_json
    }
  end

  private

  # Where a feature's link goes: "signup" (the playground where
  # the app is not open: there is no account to make) or "playground".
  def _href(link, open)
    return SiteLocale.path(signup_path()) if link == "signup" && open

    playground_path()
  end
end
