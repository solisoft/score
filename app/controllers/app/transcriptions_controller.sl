# Songs written down as notes by the transcriber (#1259, AudioTranscription):
# the editor's audio import sends one (create, then its sound in parts),
# and its page follows it as the notes come, live (events), until it can be
# kept as a score. Behind sign-in; a song is only its sender's.
class AppTranscriptionsController < AppBaseController
  # POST /app/transcriptions — JSON {title, effort, duration, parts, peaks}: 201 {id, url}, or 422 {error}
  def create
    started = AudioTranscription.start(current_user(), req["json"] ?? params)
    refusal = started["error"]
    return render_json({"error": SiteText.t("app.transcriptions.refused_#{refusal}")}, 422) unless refusal.nil?

    transcription = started["transcription"]
    render_json(
      {"id": transcription._key, "url": app_transcription_path(transcription._key)},
      201
    )
  end

  # POST /app/transcriptions/:id/parts — multipart {index, sound}: a piece of its sound; 201 {state}
  def part
    transcription = @_own_transcription
    problem = transcription.receive(params["index"].to_s.to_i, find_uploaded_file(req, "sound"))
    return render_json({"error": SiteText.t("app.transcriptions.refused_#{problem}")}, 422) unless problem.nil?

    render_json({"state": transcription.state}, 201)
  end

  # GET /app/transcriptions/:id — the song's page: its notes written as they come, then its score
  # GET /app/transcriptions/:id?frame=1 — the same, bare, for the editor's dialog
  def show
    @transcription = @_own_transcription
    @transcription.expire_if_silent
    @editor_words = EditorWords.of(I18n.locale())
    @title = @transcription.title
    @description = SiteText.t("app.transcriptions.page_description")
    @framed = params["frame"] == "1"
    render("app/transcriptions/show", {"layout": "frame"}) if @framed
  end

  # GET /app/transcriptions/:id/news — JSON: its state and the notes from `from` on, with its MIDI once done
  def news
    transcription = @_own_transcription
    transcription.expire_if_silent
    news = transcription.news(params["from"].to_s.to_i)
    news["midi"] = transcription.midi if transcription.state == "done"
    news["key"] = transcription.key
    render_json(news)
  end

  # GET /app/transcriptions/:id/events — server-sent events as it goes: "state", "progress", "done"
  def events
    transcription = @_own_transcription
    sse_subscribe(req, AudioTranscription.topic(transcription._key))
  end

  # POST /app/transcriptions/:id/score — JSON {source}: the song, as the page wrote it, kept as a score; {url}
  def keep
    transcription = @_own_transcription
    halt(422, SiteText.t("app.transcriptions.not_done")) unless transcription.state == "done"

    source = (req["json"] ?? params)["source"].to_s
    halt(422, SiteText.t("app.transcriptions.not_done")) if source.blank?

    # Read by the engraver first, counted against the account's engravings (#684).
    sender = ScoreSvg.sender("save", current_user(), client_ip(req))
    return ScoreSvg.too_many if Score.engraving_held?(source, sender)

    score = Score.start(current_user(), source)
    halt(422, Score.refusal_in(score, SiteText.t("app.transcriptions.not_created"))) if score._errors

    transcription.score_id = score._key
    transcription.save
    render_json({"url": app_score_path(score)}, 201)
  end

  private

  # The song of the route, if it is the signed-in person's (404 otherwise).
  def _own_transcription
    transcription = AudioTranscription.find(params["id"])
    halt(404, SiteText.t("app.transcriptions.no_such")) unless transcription.owned_by?(current_user())

    transcription
  end
end
