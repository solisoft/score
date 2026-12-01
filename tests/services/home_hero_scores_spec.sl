# The home hero's curated public-domain classical scores (HomeHeroScores):
# every listed piece exists on disk, engraves cleanly as a preview and in full,
# and unknown slugs resolve to nil.

describe("HomeHeroScores") do
  test("lists curated public-domain scores with localized ensemble labels") do
    scores = HomeHeroScores.all
    assert_eq(scores.length, 5)
    assert_eq(scores.map(&:slug), [
      "traumerei",
      "eine-kleine-nachtmusik",
      "bwv846-fuga",
      "gymnopedie-1",
      "symphony-5"
    ])
    scores.each do |score|
      assert(File.exists(score["path"]), score["path"])
      assert_not(score["ensemble"].blank?, score["slug"])
    end
  end

  test("finds a score by slug and returns nil for an unknown one") do
    found = HomeHeroScores.named("traumerei")
    assert_not_null(found)
    assert_eq(found["title"], "Träumerei")
    assert_null(HomeHeroScores.named("does-not-exist"))
  end

  test("engraves compact previews and full-resolution figures with MIDI") do
    previews = HomeHeroScores.previews
    assert_eq(previews.length, 5)
    previews.each do |preview|
      assert_contains(preview["svg"], "<svg xmlns=\"http://www.w3.org/2000/svg\"", preview["slug"])
    end
    full = HomeHeroScores.full(HomeHeroScores.named("traumerei"))
    assert_contains(full["svg"], "<svg xmlns=\"http://www.w3.org/2000/svg\"")
    assert(full["midi"].starts_with?("data:audio/midi;base64,"))
    assert_contains(full["src"], "Träumerei")
  end
end
