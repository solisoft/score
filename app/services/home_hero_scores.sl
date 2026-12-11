# The curated public-domain classical scores shown in the home page's hero
# folio: engraved once on the server (ScoreSvg.engrave, cached in Engraving)
# as compact first pages for the fanned deck, and in full on demand for the
# fullscreen viewer.
const HOME_HERO_PREVIEW_WIDTH = 560
const HOME_HERO_PREVIEW_STAFF = 5.2
const HOME_HERO_PREVIEW_MAX_HEIGHT = 440
const HOME_HERO_FULL_WIDTH = 960
const HOME_HERO_FULL_STAFF = 7

class HomeHeroScores
  static def all
    [
      {
        "slug": "traumerei",
        "title": "Träumerei",
        "subtitle": "Kinderszenen, Op. 15 No. 7",
        "composer": "Robert Schumann",
        "ensemble_key": "piano",
        "path": "scores/hero/traumerei.ly"
      },
      {
        "slug": "eine-kleine-nachtmusik",
        "title": "Eine kleine Nachtmusik",
        "subtitle": "Serenade No. 13, K. 525 — I. Allegro",
        "composer": "Wolfgang Amadeus Mozart",
        "ensemble_key": "string_quartet",
        "path": "scores/hero/eine-kleine-nachtmusik.ly"
      },
      {
        "slug": "bwv846-fuga",
        "title": "Fuga I à 4, BWV 846",
        "subtitle": "Das Wohltemperierte Clavier I",
        "composer": "Johann Sebastian Bach",
        "ensemble_key": "four_voices",
        "path": "scores/hero/bwv846-fuga.ly"
      },
      {
        "slug": "gymnopedie-1",
        "title": "Gymnopédie No. 1",
        "subtitle": "Lent et douloureux",
        "composer": "Erik Satie",
        "ensemble_key": "piano",
        "path": "scores/hero/gymnopedie-1.ly"
      },
      {
        "slug": "symphony-5",
        "title": "Symphony No. 5",
        "subtitle": "1st movement, Allegro con brio",
        "composer": "Ludwig van Beethoven",
        "ensemble_key": "orchestra",
        "path": "scores/ensembles/symphony-5.ly"
      }
    ].map do |score|
      score.merge({"ensemble": SiteText.t("home.folio.ensembles.#{score["ensemble_key"]}")})
    end
  end

  static def named(slug)
    HomeHeroScores.all.find do |score|
      score["slug"] == slug
    end
  end

  static def source(score)
    File.read(score["path"])
  end

  # Each hero score's LilyPond source, in their order.
  static def sources
    HomeHeroScores.all.map { |score| HomeHeroScores.source(score) }
  end

  # The digests `previews` reads, to be read with a page's others.
  static def preview_digests
    ScoreSvg.digests_all(
      HomeHeroScores.sources,
      HOME_HERO_PREVIEW_WIDTH,
      HOME_HERO_PREVIEW_STAFF,
      HOME_HERO_PREVIEW_MAX_HEIGHT
    )
  end

  # Compact first-page engravings for the hero's fanned stack, the kept
  # ones read in one query, or taken from `kept` (Engraving.recall_many).
  static def previews(kept = nil)
    scores = HomeHeroScores.all
    engraved = ScoreSvg.engrave_all(
      HomeHeroScores.sources,
      HOME_HERO_PREVIEW_WIDTH,
      HOME_HERO_PREVIEW_STAFF,
      HOME_HERO_PREVIEW_MAX_HEIGHT,
      kept
    )
    (0 ... scores.length).map { |i| scores[i].merge({"svg": engraved[i]["svg"]}) }
  end

  # Complete engraving and MIDI for the fullscreen viewer.
  static def full(score)
    figure = ScoreSvg.figure(HomeHeroScores.source(score), HOME_HERO_FULL_WIDTH, HOME_HERO_FULL_STAFF)
    {
      "slug": score["slug"],
      "title": score["title"],
      "subtitle": score["subtitle"],
      "composer": score["composer"],
      "ensemble": score["ensemble"],
      "svg": figure["svg"],
      "midi": figure["midi"],
      "src": figure["src"]
    }
  end
end
