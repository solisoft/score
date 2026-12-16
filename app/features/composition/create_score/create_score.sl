module Composition

  struct CreateScoreCommand
    source: String
    sender: Hash
    title: String = ""
    allow_blank: Bool = false
    require_engraving: Bool = false
  end

  struct CreateScoreResult
    outcome: String
    id: String?
    title: String?
    revision: Int?
    error: String?
  end

  interface NewScores
    def insert(owner, source: String) -> CreateScoreResult
  end

  class CreateScore
    static def call(owner, command: CreateScoreCommand) -> CreateScoreResult
      source = command.source
      if source.blank?
        return CreateScoreResult.new("invalid") unless command.allow_blank

        source = Score.blank_source(command.title)
      elsif !command.title.blank? && Score.title_in(source).nil?
        source = Score.with_title(source, command.title)
      end

      # Check the final header before consuming an engraving. The editor
      # accepts unfinished notation, subject to the model's resource limits.
      bounds = Score.bounds_refusal(source)
      return CreateScoreResult.new("invalid", error: bounds) unless bounds.nil?

      checked = adapter(NotationCheck).check(source, command.sender)
      return CreateScoreResult.new("throttled", error: checked["error"]) if checked["throttled"] == true
      if command.require_engraving && !checked["error"].nil?
        return CreateScoreResult.new("invalid", error: checked["error"])
      end

      adapter(NewScores).insert(owner, source)
    end
  end
end
