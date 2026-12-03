# The editor's AI assistant at work on a score (ScoreAssistant), in a job
# (ScoreSuggestionJob): "working", then "done" with the new `source` and
# its `explanation`, or "failed" with its `error`. The score itself does
# not change: the editor applies the suggestion when the person says so.
# Asked only with a person's own AI key
# (AiClient.refusal, #396). SCORE_SUGGESTIONS_OWN_PER_DAY in any 24 hours (as
# many as photos, ScoreReading): their provider bills them, so this only
# stops a runaway loop.
const SCORE_SUGGESTIONS_OWN_PER_DAY = 200
# The longest request one may write to the assistant, in characters.
const SCORE_SUGGESTION_REQUEST_LIMIT = 2000

class ScoreSuggestion < Model
  validates("user_id", {"presence": true})
  validates("score_id", {"presence": true})
  validates("action", {"inclusion": [
    "chords",
    "harmonize",
    "improve",
    "audio",
    "ask"
  ]})
  validates("state", {"inclusion": [
    "working",
    "done",
    "failed"
  ]})

  # `action` asked of `source` (the editor's text of `score`) by `user`,
  # handed to the job; or, when it may not be, why (`refusal`), with
  # nothing kept and nothing queued. Counted once written: of two asked at
  # once for the last one, neither passes unseen by the other. `heard`: what
  # an audio import heard, kept until the answer is there (#1216).
  static def start(user, score, action, request, source, heard = nil)
    refusal = AiClient.refusal(user)
    return refusal unless refusal.nil?

    suggestion = ScoreSuggestion.create({
      "user_id": user._key,
      "score_id": score._key,
      "action": action,
      "request": request.to_s.trim,
      "original": source,
      "heard": action == "audio" ? heard.to_s.trim : nil,
      "state": "working",
      "created_at": DateTime.utc.to_unix
    })
    refusal = ScoreSuggestion.refusal(user, 1)
    unless refusal.nil?
      suggestion.delete
      return refusal
    end

    ScoreSuggestionJob.perform_later({"suggestion_id": suggestion._key}, {"max_retries": 0})
    suggestion
  end

  # Why `user` may not ask one more now, or nil: AiClient.refusal
  # ("no_key"), or "used_up" (the day's SCORE_SUGGESTIONS_OWN_PER_DAY).
  # `counted`: 1 once the suggestion is written, as it then counts itself.
  static def refusal(user, counted = 0)
    ai = AiClient.refusal(user)
    return ai unless ai.nil?
    return "used_up" if ScoreSuggestion.used_today(user) - counted >= SCORE_SUGGESTIONS_OWN_PER_DAY

    nil
  end

  # How many more `user` may ask now.
  static def left_today(user)
    [SCORE_SUGGESTIONS_OWN_PER_DAY - ScoreSuggestion.used_today(user), 0].max()
  end

  # The last question `user` asked of `score` (#975), for the editor to
  # find its answer again: {id, action, request, asked_at}, or nil.
  static def last_of(user, score)
    return nil if user.nil? || score.nil?

    found = ScoreSuggestion.where(
      "doc.user_id == @user AND doc.score_id == @score",
      {"user": user._key, "score": score._key}
    ).order("created_at", "desc").limit(1).all
    return nil if found.length == 0

    last = found[0]

    {
      "id": last._key,
      "action": last.action,
      "request": last.request.to_s,
      "asked_at": last.created_at.to_s.to_i
    }
  end

  # The suggestions `user` asked for in the last 24 hours.
  static def used_today(user)
    since = DateTime.utc.to_unix - 86400
    ScoreSuggestion.where(
      "doc.user_id == @user AND doc.created_at > @since",
      {"user": user._key, "since": since}
    ).count
  end

  # The suggestions still "working" with no news for SCORE_AI_STUCK_SECONDS
  # (their last progress, else their start: one still streaming is not cut
  # off, #973): failed, the score's text and the request sent with them
  # dropped. Answers how many.
  static def expire_stuck
    since = DateTime.utc.to_unix - SCORE_AI_STUCK_SECONDS
    stuck = ScoreSuggestion.where(
      "doc.state == @state AND (doc.progressed_at != null ? doc.progressed_at : doc.created_at) < @since",
      {"state": "working", "since": since}
    ).limit(5000).all
    stuck.each do |suggestion|
      suggestion.state = "failed"
      suggestion.error = "The request was interrupted. Try again."
      suggestion.original = nil
      suggestion.request = nil
      suggestion.heard = nil
      suggestion.draft = nil
      suggestion.finished_at = DateTime.utc.to_unix
      suggestion.save
    end
    stuck.length
  end

  # Every request `user` made, scores' texts included: their account is going.
  static def delete_all_of(user)
    ScoreSuggestion.where({"user_id": user._key}).delete_all
  end

  # The job's work: the assistant asked, the outcome kept.
  def perform
    return true unless @state == "working"

    outcome = @_outcome rescue {"error": "Something went wrong while asking the AI. Try again."}
    @state = outcome["error"].nil? ? "done" : "failed"
    @source = outcome["source"]
    @explanation = outcome["explanation"]
    @error = outcome["error"]
    @draft = nil
    @heard = nil
    @finished_at = DateTime.utc.to_unix
    @save
  end

  # What the AI answered, or why there is no answer: asked again here, as
  # the key may have gone since the suggestion was queued.
  def _outcome
    user = User.find(@user_id)
    settings = AiClient.settings_for(user)
    return {"error": AiClient.refusal_text(AiClient.refusal(user))} if settings.nil?

    suggestion = this
    ScoreAssistant.suggest(
      @original.to_s,
      @action,
      @request,
      settings,
      fn(phase, text, thought) { suggestion.progressed(phase, text, thought) },
      @heard
    )
  end

  # The suggestion's news as the answer comes (#973), kept for the editor
  # that asks after it: the phase, the answer so far, the reasoning's length.
  def progressed(phase, text, thought = 0)
    @phase = phase
    @draft = text
    @thought = thought
    @progressed_at = DateTime.utc.to_unix
    @save
  end

  # What the editor is told of a suggestion still working: its phase, the
  # reasoning's length so far and the seconds since it was asked.
  def news
    {
      "phase": @phase ?? "waiting",
      "thought": @thought.to_s.to_i,
      "seconds": DateTime.utc.to_unix - @created_at.to_s.to_i
    }
  end

  # The score written so far, engraved (ScoreReader.draft_svg), or nil.
  def draft_svg
    return nil unless @phase == "writing"

    ScoreReader.draft_svg(ScoreAssistant.draft_of(@draft))
  end

  def owned_by?(user)
    !user.nil? && @user_id == user._key
  end
end
