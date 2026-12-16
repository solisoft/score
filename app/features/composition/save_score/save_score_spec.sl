class RecordedSaves implements Composition::SaveEvents
  new()
    @events = []
  end

  def deliver(event, score, author, anchors, best_effort) -> Array
    @events.push(event)
    [{"id": "moved"}]
  end

  def events
    @events
  end
end

class BusyEngraver implements Composition::NotationCheck
  def check(source: String, sender) -> Hash
    {"throttled": true}
  end
end

def composition_author
  user = User.new()
  user.email = "composition-#{uuid_v4}@example.com"
  user.set_password("correct horse battery")
  user.save
  user
end

class UnavailableRevisions implements Composition::RevisionStore
  def commit(score, source: String, base_revision: Int, author) -> ScoreSaveResult
    throw "revision store unavailable"
  end

  def conflict(score, source: String, author) -> ScoreSaveResult
    throw "unexpected conflict"
  end
end

def expect_failed_commit(score, author, command)
  assert_raises("revision store unavailable") do
    Composition::SaveScore.call(score, author, command, best_effort: true)
  end
end

feature("Saving a score") do
  scenario("a failed write cannot announce a revision or move comments") do
    author = composition_author()
    score = Score.start(author, Score.blank_source("Canon"))
    command = Composition::SaveScoreCommand.new("{ c'1 }", score.revision)
    deliveries = RecordedSaves.new()
    with_adapter(Composition::SaveEvents, deliveries) do
      with_adapter(Composition::RevisionStore, UnavailableRevisions.new()) do
        expect_failed_commit(score, author, command)
      end
    end
    assert_eq(deliveries.events.length, 0)
    assert_eq(score.revision, command.base_revision)
    assert_eq(Score.find(score._key).revision, command.base_revision)
    assert_eq(ScoreVersion.history(score).length, 0)
  end

  scenario("a revision must be an integer") do
    assert_raises("base_revision must be Int") do
      Composition::SaveScoreCommand.new("{}", "1")
    end
  end

  scenario("only the winning revision reaches the room and moves comments") do
    author = composition_author()
    score = Score.start(author, Score.blank_source("Canon"))
    stale = Score.find(score._key)
    command = Composition::SaveScoreCommand.new("{ c'1 }", score.revision, "window")
    deliveries = RecordedSaves.new()
    with_adapter(Composition::SaveEvents, deliveries) do
      saved = Composition::SaveScore.call(score, author, command)
      assert_eq(saved.outcome, "saved")
      assert_eq(saved.threads, [{"id": "moved"}])
      loser = Composition::SaveScore.call(stale, author, command.with(source: "{ d'1 }"))
      assert_eq(loser.outcome, "conflict")
      assert_eq(loser.source, command.source)
      invalid = command.with(source: "", base_revision: saved.revision)
      assert_eq(Composition::SaveScore.call(score, author, invalid).outcome, "invalid")
    end
    assert_eq(deliveries.events.length, 1)
    event = deliveries.events[0]
    assert_eq(event.score_id, score._key)
    assert_eq(event.author_id, author._key)
    assert_eq(event.origin, "window")
    assert_eq(event.revision, command.base_revision + 1)
    assert_eq(Score.find(score._key).revision, event.revision)
  end

  scenario("access and size precede engraving, and a refusal leaves no history or event") do
    author = composition_author()
    score = Score.start(author, Score.blank_source("Fugue"))
    command = Composition::SaveScoreCommand.new("{ d'1 }", score.revision, require_engraving: true)
    deliveries = RecordedSaves.new()
    with_adapter(Composition::SaveEvents, deliveries) do
      with_adapter(Composition::NotationCheck, BusyEngraver.new()) do
        assert_eq(Composition::SaveScore.call(score, composition_author(), command).outcome, "forbidden")
        large = command.with(source: "x" * 1000001)
        assert_eq(Composition::SaveScore.call(score, author, large).outcome, "bounds")
        assert_eq(Composition::SaveScore.call(score, author, command).outcome, "throttled")
        draft = command.with(require_engraving: false, sender: ScoreSvg.sender("save", author, nil))
        assert_eq(Composition::SaveScore.call(score, author, draft).outcome, "throttled")
      end
    end
    assert_eq(Score.find(score._key).revision, command.base_revision)
    assert_eq(ScoreVersion.history(score).length, 0)
    assert_eq(deliveries.events.length, 0)
  end
end
