# HomeFeatures.groups (#1069): the home page's features as it lays them out.
describe("HomeFeatures.groups") do
  test("puts a wide feature alone, flipped every other wide one") do
    groups = HomeFeatures.groups([
      {"id": "a", "layout": "wide"},
      {"id": "b", "layout": "wide"},
      {"id": "c", "layout": "wide"}
    ])
    assert_eq(groups.length, 3)
    assert_eq(groups.map(&:flip), [
      false,
      true,
      false
    ])
  end

  test("gathers consecutive pairs or cards, and starts a new group when the layout changes") do
    groups = HomeFeatures.groups([
      {"id": "a", "layout": "pair"},
      {"id": "b", "layout": "pair"},
      {"id": "c", "layout": "card"},
      {"id": "d", "layout": "wide"},
      {"id": "e", "layout": "card"}
    ])
    assert_eq(groups.map(&{ |group|
      "#{group["layout"]}:#{group["features"].map(&:id).join(",")}"
    }), ["pair:a,b", "card:c", "wide:d", "card:e"])
    # A wide one between two card groups does not join them, and is not flipped.
    assert_eq(groups[2]["flip"], false)
  end

  test("answers no group for no feature") do
    assert_eq(HomeFeatures.groups([]).length, 0)
  end

  test("gives every feature of the page a layout it knows") do
    HomeFeatures.all.each do |feature|
      assert(["wide", "pair", "card"].includes?(feature["layout"]), "#{feature["id"]}: #{feature["layout"]}")
    end
  end
end
