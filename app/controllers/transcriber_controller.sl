# The transcriber's side of the songs sent to be written down (#1259,
# AudioTranscription): it asks for the next one, fetches its sound, reports
# what it hears and hands back the MIDI. JSON, no session: its key
# (Transcriber.key_ok?) or 401. CSRF is skipped for /transcriber/*
# (config/application.sl): no browser calls it, and a cookie opens nothing.
class TranscriberController < Controller
  # POST /transcriber/claim — the next song waiting, now its own; 204 when none waits
  def claim
    @_transcriber_only
    transcription = AudioTranscription.claim
    if transcription.nil?
      return {"status": 204, "body": ""}
    end

    render_json(transcription.claimed)
  end

  # GET /transcriber/jobs/:id/parts/:index — a piece of the song's sound, as the editor sent it
  def part
    @_transcriber_only
    transcription = AudioTranscription.find(params["id"])
    halt(409, "not working") unless transcription.state == "working"

    piece = transcription.part(params["index"].to_s.to_i)
    halt(404, "no such part") if piece.nil?

    piece.sound_response(req)
  end

  # POST /transcriber/jobs/:id/progress — {stage, progress, notes}: what it heard since its last news
  def progress
    @_transcriber_only
    body = req["json"] ?? {}
    problem = AudioTranscription.find(params["id"]).progressed(body["stage"], body["progress"], body["notes"])
    return render_json({"error": problem}, 409) unless problem.nil?

    render_json({"ok": true})
  end

  # POST /transcriber/jobs/:id/done — {midi (base64), key}: the song written down
  def done
    @_transcriber_only
    body = req["json"] ?? {}
    problem = AudioTranscription.find(params["id"]).finish(body["midi"], body["key"])
    return render_json({"error": problem}, 409) unless problem.nil?

    render_json({"ok": true})
  end

  # POST /transcriber/jobs/:id/failed — {error}: it could not write the song down
  def failed
    @_transcriber_only
    body = req["json"] ?? {}
    problem = AudioTranscription.find(params["id"]).fail(body["error"])
    return render_json({"error": problem}, 409) unless problem.nil?

    render_json({"ok": true})
  end

  private

  # 401 unless the request carries the transcriber's key.
  def _transcriber_only
    halt(401, "unauthorized") unless Transcriber.key_ok?(req["headers"]["authorization"], Transcriber.key_digest)
  end
end
