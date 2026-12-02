# The part of the home page's body between `start` and the next `stop` after it.
def home_part(body, start, stop)
  start_at = body.index_of(start)
  assert_gt(start_at, -1, "the page has #{start}")
  rest = body.substring(start_at, body.length)
  rest.substring(0, rest.index_of(stop))
end

# Each of a feature's `lines` is an item of its list.
def home_has_lines(section, lines)
  lines.each do |line|
    assert_contains(section, "<li>#{h(line)}</li>")
  end
end

# Each group of the page as "layout:id,id" (#1069).
def home_group_names(groups)
  groups.map do |group|
    "#{group["layout"]}:#{group["features"].map(&:id).join(",")}"
  end
end

const HOME_FEATURE_IDS = [
  "editor",
  "midi",
  "together",
  "sound",
  "practice",
  "ai",
  "files",
  "sharing"
]

describe("HomeController") do
  before_each() do
    as_guest()
  end

  describe("GET /") do
    test("leads with the app: its hero, sign-up first, the playground second") do
      response = get("/")
      assert_eq(res_status(response), 200)
      body = res_body(response)
      hero = home_part(body, "<section class=\"hero hero-app\">", "</section>")
      assert_contains(hero, "Write, play and share scores, <em>together</em>, in the browser.")
      start_at = hero.index_of("<a class=\"btn btn-primary\" href=\"/signup\" data-home-start>Create your account</a>")
      playground_at = hero.index_of("<a class=\"btn btn-ghost\" href=\"/playground\">Open the playground</a>")
      assert_gt(start_at, -1, "Create your account, to sign up")
      assert_gt(playground_at, start_at, "the playground after it")
      # The site is free (#699): the note says so, and links to no plan.
      assert_contains(hero, "<p class=\"hero-note\">Free, all of it: no plan, no card.</p>")
      assert_not(hero.contains("/pricing"), "no way to Pricing")
      # The hero shows the discreet manuscript backdrop and interactive score folio.
      assert_contains(body, "<div class=\"hero-backdrop\" aria-hidden=\"true\">")
      assert_contains(hero, "data-hero-folio")
      assert_contains(hero, "Träumerei")
      assert_contains(hero, "Eine kleine Nachtmusik")
      assert_contains(hero, "Symphony No. 5")
      assert_contains(hero, "data-folio-lightbox")
      assert_eq(hero.split("data-folio-sheet=").length - 1, HomeHeroScores.all.length)
      assert_not(hero.contains("loading=\"lazy\""), "the hero's folio is not lazy")
      # The old engraver-first page is gone.
      assert_not(body.contains("Scores engraved"))
      assert_not(body.contains("From text to paths, in four steps"))
    end

    test("has every feature section, in order, each with its lines, its screenshot and its link") do
      body = res_body(get("/"))
      features = assigns()["features"]
      assert_eq(features.map(&:id), HOME_FEATURE_IDS)
      last_at = -1
      features.each do |feature|
        section = home_part(body, "id=\"#{feature["id"]}\" data-feature=\"#{feature["id"]}\"", "</section>")
        at = body.index_of("id=\"#{feature["id"]}\" data-feature=")
        assert_gt(at, last_at, "#{feature["id"]} after the one before")
        last_at = at
        assert_contains(section, "<h2>#{h(feature["title"])}</h2>")
        assert(feature["lines"].length >= 1 && feature["lines"].length <= 3, "#{feature["id"]}: 1 to 3 lines")
        home_has_lines(section, feature["lines"])
        assert_contains(section, "images/home/#{feature["image"]}")
        assert_contains(section, "width=\"1600\" height=\"1010\"")
        assert_contains(section, "alt=\"#{h(feature["alt"])}\"")
        assert_contains(section, "loading=\"lazy\"")
        assert_contains(section, "<a class=\"feature-link\" href=\"#{feature["href"]}\">")
        # And the index at the top jumps to it.
        assert_contains(body, "<a href=\"##{feature["id"]}\">#{h(feature["eyebrow"])}</a>")
      end
      assert_eq(body.split("<section class=\"feature").length - 1, HOME_FEATURE_IDS.length)
    end

    test("breaks the rhythm: two wide rows, a pair on a band, a grid of three, a wide row (#1069)") do
      response = get("/")
      body = res_body(response)
      groups = assigns()["feature_groups"]
      assert_eq(home_group_names(groups), [
        "wide:editor",
        "wide:midi",
        "pair:together,sound",
        "card:practice,ai,files",
        "wide:sharing"
      ])
      # Wide rows alternate sides, counted among the wide ones only.
      assert_eq(groups.map(&:flip), [
        false,
        true,
        false,
        false,
        false
      ])
      assert_contains(body, "<section class=\"feature\" id=\"editor\"")
      assert_contains(body, "<section class=\"feature feature-flip\" id=\"midi\"")
      assert_contains(body, "<section class=\"feature\" id=\"sharing\"")
      pair = home_part(
        body,
        "<div class=\"feature-group feature-group-pair\">",
        "<div class=\"feature-group feature-group-card\">"
      )
      assert_contains(pair, "<section class=\"feature feature-card\" id=\"together\"")
      assert_contains(pair, "<section class=\"feature feature-card\" id=\"sound\"")
      assert_not(pair.contains("id=\"practice\""), "the grid is not in the band")
      cards = home_part(body, "<div class=\"feature-group feature-group-card\">", "id=\"sharing\"")
      assert_eq(cards.split("<section class=\"feature feature-card\"").length - 1, 3)
      # The developers sit on a band of their own.
      assert_contains(body, "<section class=\"section dev feature-band\" id=\"developers\">")
    end

    test("sends each feature's link where it says: sign-up or the playground, never pricing") do
      get("/")
      links = {}
      assigns()["features"].each do |feature|
        links[feature["id"]] = feature["href"]
      end
      assert_eq(links["together"], "/signup")
      assert_eq(links["sharing"], "/signup")
      assert_eq(links["practice"], "/signup")
      # The AI is no longer Pro's (#699): it leads to signing up, as the rest.
      assert_eq(links["ai"], "/signup")
      assert_eq(links["editor"], "/playground")
      assert_eq(links["midi"], "/signup")
      HOME_FEATURE_IDS.each do |id|
        assert(["/signup", "/playground"].includes?(links[id]), "#{id}: #{links[id]}")
      end
      ai = assigns()["features"].find do |feature|
        feature["id"] == "ai"
      end
      assert_eq(ai["eyebrow"], "AI, on your own key")
      assert_eq(ai["label"], "Read your first photo")
    end

    test("every screenshot is on disk, web-sized, and the alt texts name no real address") do
      get("/")
      images = ["hero-editor.jpg"] + assigns()["features"].map(&:image)
      assert_eq(images.length, 9)
      images.each do |image|
        path = "public/images/home/#{image}"
        assert(File.exists(path), path)
        size = File.size(path)
        assert(size > 20000 && size < 400000, "#{path}: #{size} bytes")
      end
      assigns()["features"].each do |feature|
        assert_not(feature["alt"].contains("@"), feature["alt"])
      end
    end

    test("keeps the engraver for developers, with the guide, the syntax and embedding") do
      body = res_body(get("/"))
      developers = home_part(body, "<section class=\"section dev feature-band\" id=\"developers\">", "</section>")
      assert_contains(developers, "For developers")
      assert_contains(developers, "href=\"/guide\"")
      assert_contains(developers, "href=\"/syntax\"")
      assert_contains(developers, "href=\"/embed\"")
      assert_contains(developers, "href=\"/examples\">The #{ScoreLibrary.examples.length} examples")
      assert_contains(developers, "&lt;score-sheet src=\"my-piece.ly\"&gt;&lt;/score-sheet&gt;")
      assert_not(developers.contains("eui-score src="))
      # One piece engraved on the server, none refused.
      assert_eq(developers.split("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox").length - 1, 1)
      assert_not(body.contains("score-sheet-refused"))
      assert_eq(assigns()["example_count"], ScoreLibrary.examples.length)
    end

    test("says it is free, all of it, with no plan, no price and no way to Pricing (#699)") do
      body = res_body(get("/"))
      free = home_part(body, "<section class=\"section\" id=\"free\" data-home-free>", "</section>")
      assert_contains(free, "<h2>Free, all of it.</h2>")
      assert_contains(
        free,
        "every audio track, a score shared with as many people as you like, and AI on your own key"
      )
      assert_not(body.contains("id=\"plans\""), "no plans section")
      assert_not(body.contains("data-home-pricing"), "no Compare the plans")
      assert_not(body.contains("€"), "no price")
      assert_not(body.contains("/pricing"), "no link to Pricing anywhere")
      band = home_part(body, "<section class=\"cta-band\">", "</section>")
      assert_contains(band, "href=\"/signup\">Create your account</a>")
      assert_not(band.contains("See pricing"))
    end

    test("in French too: gratuit, entièrement, and no offer to compare") do
      body = res_body(get("/fr"))
      # The whole body: the offsets of home_part count bytes past the accents.
      assert_contains(body, "<section class=\"section\" id=\"free\" data-home-free>")
      assert_contains(body, "<h2>Gratuit, entièrement.</h2>")
      assert_contains(body, "<p class=\"hero-note\">Gratuit, entièrement : pas d&#x27;offre, pas de carte.</p>")
      assert_not(body.contains("/fr/pricing"), "no link to Tarifs")
      assert_not(body.contains("Tarifs"))
      assert_not(body.contains("Comparer les offres"))
      assert_not(body.contains("avec Pro"))
      assert_contains(body, "avec votre propre clé")
    end

    test("the changelog says the home page shows the app") do
      body = res_body(get("/changelog"))
      assert_contains(body, "The home page shows the app: the editor, playing together, practice, sharing")
    end

    test("has no script of its own: the layout's only, so instant navigation keeps working") do
      body = res_body(get("/"))
      main = home_part(body, "<main>", "</main>")
      assert_not(main.contains("<script"), "no script in the page")
    end

    test("hands the page the player, served here, and credits its sounds") do
      body = res_body(get("/"))
      assert_contains(body, "data-player=\"/eui-score/player.js?v=")
      assert_contains(body, "href=\"/soundfonts/MuseScore_General_License.txt\"")
      # The engraver's fonts, with their licences (#1108).
      assert_contains(body, "href=\"/eui-score/LICENSE-Emmentaler.txt\"")
      assert_contains(body, "href=\"/eui-score/LICENSE-TeX-Gyre.txt\"")
      assert_contains(body, "href=\"/eui-score/THIRD-PARTY-NOTICES.txt\"")
      # Its faces are served here, not by Google (#1112).
      assert_contains(body, "/css/fonts.css")
      assert_not(body.contains("fonts.googleapis.com"), "no Google Fonts")
      assert_not(body.contains("html-midi-player"))
    end

    test("names every engraver module Play loads at the set's one version, so each is loaded once (#689)") do
      body = res_body(get("/"))
      version = ScoreAssets.version
      # The modules name those they import at their own version: the page's must be that one too, or
      # score-model.js, imported by heard.js and by player.js's imports, is fetched and run twice.
      ["player", "engine", "heard", "musicxml"].each do |name|
        found = Regex.capture("data-#{name}=\"(?P<href>[^\"]+)\"", body)
        assert_not_null(found, "data-#{name}")
        assert_match(found["href"], "^/eui-score/[a-z-]+\\.js\\?v=#{version}$")
      end
    end

    test("answers a HEAD as it answers a GET, not with an error (#821)") do
      # An uptime probe asks HEAD /: the layout names the engraver's modules for it too.
      assert_eq(res_status(head("/")), 200)
      assert_eq(res_status(head("/fr")), 200)
    end

    test("names the site once in its title, and carries its share tags") do
      body = res_body(get("/"))
      title = "Write, play and share scores, together · Score"
      assert_contains(body, "<title>#{title}</title>")
      assert_eq(body.split("<title>")[1].split("</title>")[0].split("Score").length - 1, 1)
      assert_contains(body, "<meta property=\"og:title\" content=\"#{title}\">")
      description = h(assigns()["description"])
      assert_contains(description, "score editor in the browser")
      assert_contains(body, "<meta name=\"description\" content=\"#{description}\">")
      assert_contains(body, "<meta property=\"og:description\" content=\"#{description}\">")
      assert_contains(body, "<meta property=\"og:type\" content=\"website\">")
      assert_contains(body, "<meta property=\"og:url\" content=\"")
      assert_contains(body, "<link rel=\"canonical\" href=\"")
      assert_contains(body, "<meta name=\"twitter:card\" content=\"summary_large_image\">")
      assert_contains(body, "og.png")
      assert_not(body.contains("name=\"robots\""), "the home page may be indexed")
    end

    test("its header shows the app: App, Guide, Changelog, then Sign in and Sign up; no Pricing (#699)") do
      body = res_body(get("/"))
      nav = home_part(body, "<nav class=\"site-nav\"", "</nav>")
      labels = ["App", "Guide", "Changelog"]
      paths = ["/app", "/guide", "/changelog"]
      last_at = -1
      [0, 1, 2].each do |index|
        at = nav.index_of("<a href=\"#{paths[index]}\">#{labels[index]}</a>")
        assert_gt(at, last_at, labels[index])
        last_at = at
      end
      assert_not(nav.contains("Pricing"), "no Pricing in the header")
      footer = home_part(body, "<nav class=\"footer-nav\"", "</nav>")
      assert_not(footer.contains("Pricing"), "no Pricing in the footer")
      account = home_part(body, "<div class=\"nav-account\">", "</div>")
      assert_contains(account, "<a class=\"nav-signin\" href=\"/login\">Sign in</a>")
      assert_contains(account, "<a class=\"nav-cta\" href=\"/signup\">Sign up</a>")
      assert_not(account.contains("Open the app"))
    end
  end

  describe("GET / and its engravings") do
    test("reads the hero's kept engravings in one query, not one per score") do
      get("/")
      response = get("/")
      assert_eq(res_status(response), 200)
      assert_no_n_plus_one(response)
      assert_max_queries(response, 3)
    end
  end

  describe("GET /hero/scores/:slug") do
    test("returns the full-resolution engraving and MIDI for a known hero score") do
      response = get("/hero/scores/traumerei")
      assert_eq(res_status(response), 200)
      assert_contains(res_header(response, "Content-Type"), "application/json")
      assert_eq(res_header(response, "Cache-Control"), "public, max-age=3600")
      data = res_json(response)
      assert_eq(data["slug"], "traumerei")
      assert_eq(data["title"], "Träumerei")
      assert_contains(data["svg"], "<svg xmlns=\"http://www.w3.org/2000/svg\"")
      assert(data["midi"].starts_with?("data:audio/midi;base64,"))
    end

    test("answers 404 for an unknown slug") do
      assert_eq(res_status(get("/hero/scores/no-such-piece")), 404)
    end
  end

  describe("GET /health") do
    test("answers ok") do
      response = get("/health")
      assert_eq(res_status(response), 200)
      assert_eq(res_json(response)["status"], "ok")
    end
  end

  describe("GET /health/deep") do
    # Jobs other specs queued wait unclaimed (`soli test` runs no worker).
    before_each() do
      Job.list().each do |job|
        Job.cancel(job["_key"]) rescue nil
      end
    end

    test("answers 200 where the database answers and no job is late") do
      response = get("/health/deep")
      assert_eq(res_status(response), 200)
      assert_eq(res_json(response)["status"], "ok")
      assert_eq(res_json(response)["problems"], [])
      assert_eq(res_header(response, "Cache-Control"), "no-store")
    end

    test("a job left far past its time is a reason not to be ready") do
      # Due in 2099: no worker claims it, and the clock is put past it.
      job_id = Job.enqueue_at("DataCleanupJob", "2099-01-01T00:00:00Z", {})
      later = DateTime.parse("2099-01-01T01:00:00Z").to_unix
      problem = Readiness.jobs_problem(later)
      Job.cancel(job_id) rescue nil
      assert_eq(problem, "1 job(s) waiting past their time: no worker claims them")
      assert_eq(
        Readiness.verdict([problem]),
        {"ready": false, "problems": [problem]}
      )
      # Not yet late at its own time.
      assert_null(Readiness.jobs_problem(DateTime.parse("2099-01-01T00:10:00Z").to_unix))
    end

    test("no reason means ready, and liveness stays green") do
      assert_eq(
        Readiness.verdict([]),
        {"ready": true, "problems": []}
      )
      assert_eq(res_status(get("/health")), 200)
    end
  end
end
