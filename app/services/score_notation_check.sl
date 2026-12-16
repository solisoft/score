class ScoreNotationCheck implements Composition::NotationCheck
  def check(source: String, sender) -> Hash
    ScoreSvg.check(source, sender)
  end
end
