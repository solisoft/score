class SoliDbNewScores implements Composition::NewScores
  def insert(owner, source: String) -> Composition::CreateScoreResult
    score = Score.start(owner, source)
    return Composition::CreateScoreResult.new("invalid", error: Score.refusal_in(score, nil)) unless score._errors.nil?

    Composition::CreateScoreResult.new("created", id: score._key, title: score.title, revision: score.revision)
  end
end
