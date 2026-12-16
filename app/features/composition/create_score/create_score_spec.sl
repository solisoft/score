class UnreadableNotation implements Composition::NotationCheck
  def check(source: String, sender) -> Hash
    {"error": "unfinished notation"}
  end
end

def creation_owner
  owner = User.new()
  owner.email = "creation-#{uuid_v4}@example.com"
  owner.set_password("correct horse battery")
  owner.save
  owner
end

feature("Creating a score") do
  scenario("a blank page is explicit and an empty import leaves the library unchanged") do
    owner = creation_owner()
    sender = ScoreSvg.sender("save", owner, nil)
    empty = Composition::CreateScoreCommand.new("  ", sender, title: "Blank")
    assert_eq(Composition::CreateScore.call(owner, empty).outcome, "invalid")
    assert_eq(Score.where({"user_id": owner._key}).count, 0)
    made = Composition::CreateScore.call(owner, empty.with(allow_blank: true))
    assert_eq(made.outcome, "created")
    stored = Score.find(made.id)
    assert_eq(stored.title, "Blank")
    assert_eq(stored.source, Score.blank_source("Blank"))
    assert_eq(stored.revision, made.revision)
    assert_eq(stored.saved_by, owner._key)
  end

  scenario("strict notation and draft imports keep their distinct policies") do
    owner = creation_owner()
    sender = ScoreSvg.sender("save", owner, nil)
    command = Composition::CreateScoreCommand.new("{ c'4 }", sender, require_engraving: true)
    with_adapter(Composition::NotationCheck, UnreadableNotation.new()) do
      refused = Composition::CreateScore.call(owner, command)
      assert_eq(refused.outcome, "invalid")
      assert_eq(refused.error, "unfinished notation")
      assert_eq(Score.where({"user_id": owner._key}).count, 0)
      draft = Composition::CreateScore.call(owner, command.with(require_engraving: false))
      assert_eq(draft.outcome, "created")
      assert_eq(Score.find(draft.id).source, command.source)
    end
  end
end
