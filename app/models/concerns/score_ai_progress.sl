# Shared by queued photo readings and editor suggestions.
module ScoreAiProgress
  # The account may have removed its key since the job was queued.
  def _outcome
    user = User.find(@user_id)
    settings = AiClient.settings_for(user)
    return {"error": AiClient.refusal_text(AiClient.refusal(user))} if settings.nil?

    job = this
    @_ask_ai(settings, fn(phase, text, thought) { job.progressed(phase, text, thought) })
  end

  def _keep_progress(phase, text, thought)
    @phase = phase
    @draft = text
    @thought = thought
    @progressed_at = DateTime.utc.to_unix
    @save
  end
end
