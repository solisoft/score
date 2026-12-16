module Composition

  struct SaveScoreCommand
    source: String
    base_revision: Int
    origin: String = ""
    sender: Hash?
    require_engraving: Bool = false
  end

  class ScoreSaved < DomainEvent
    score_id: String
    revision: Int
    author_id: String
    origin: String
  end

  # Delivery is synchronous. The editor needs the moved comments in its reply.
  interface SaveEvents
    def deliver(event: ScoreSaved, score, author, anchors, best_effort) -> Array
  end

  class SaveScore

    # Check access before engraving or retaining a conflict version.
    static def call(score, author, command: SaveScoreCommand, anchors = nil, best_effort = false) -> ScoreSaveResult
      return ScoreSaveResult.new("forbidden", score.revision) unless score.writable_by?(author)

      sender = command.sender
      if command.require_engraving
        # A complete score must engrave even before checking its revision.
        # Drafts only spend their allowance after the revision check.
        bounds = Score.bounds_refusal(command.source)
        return ScoreSaveResult.new("bounds", score.revision, error: bounds) unless bounds.nil?

        checked = adapter(NotationCheck).check(command.source, sender)
        return ScoreSaveResult.new("throttled", score.revision) if checked["throttled"] == true
        return ScoreSaveResult.new("unreadable", score.revision, error: checked["error"]) unless checked["error"].nil?

        sender = nil
      end

      result = score.save_from_editor(command.source, command.base_revision, author, sender)
      return result unless result.outcome == "saved"

      event = ScoreSaved.new(score._key, result.revision, author._key, command.origin)
      moved = adapter(SaveEvents).deliver(event, score, author, anchors, best_effort)
      moved.empty? ? result : result.with(threads: moved)
    end
  end
end
