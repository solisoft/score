# A song sent from the editor to be written down as notes (#1259), by
# MuScriptor (Kyutai and Mirelo; weights CC BY-NC 4.0, Score being free and
# non-commercial) on a machine of its own, the transcriber
# (deploy/transcriber/worker.py), never on the site's server.
#
# The editor sends the sound as one WAV (16-bit, stereo, 22,050 Hz) cut in
# `parts` (AudioTranscriptionPart), each below the server's body cap; the
# last one in, it waits its turn ("queued"). The transcriber asks for the
# next one ("claim": "working"), reports the notes it hears as it goes
# (`notes`, each [instrument, pitch, start, end] in seconds of the song),
# then the whole as MIDI ("done"), or that it could not ("failed"). The
# sound is let go once it is written down, or failed.
#
# `effort` says which models hear it (worker.py's EFFORTS): "fast" for
# everyone, "careful" and "finest" for the accounts an admin allowed
# (User#fine_transcription, or an admin).
const AUDIO_TRANSCRIPTION_EFFORTS = [
  "fast",
  "careful",
  "finest"
]
const AUDIO_TRANSCRIPTION_STATES = [
  "sending",
  "queued",
  "working",
  "done",
  "failed"
]
const AUDIO_TRANSCRIPTION_STAGES = [
  "band",
  "split",
  "voice",
  "writing"
]
# The song's longest, and its sound's bytes at most: 10 minutes of 16-bit
# stereo at 22,050 Hz (88,200 bytes a second), and a WAV header.
const AUDIO_TRANSCRIPTION_MAX_SECONDS = 600
const AUDIO_TRANSCRIPTION_MAX_BYTES = 52920100
# A part's bytes at most, well below the request body cap (8 MiB).
const AUDIO_TRANSCRIPTION_PART_BYTES = 6000000
const AUDIO_TRANSCRIPTION_MAX_PARTS = 9
# The song's sound drawn as so many bars at most (`peaks`, from 0 to 100).
const AUDIO_TRANSCRIPTION_PEAKS = 600
# The notes kept of one song at most, and of one report.
const AUDIO_TRANSCRIPTION_MAX_NOTES = 40000
const AUDIO_TRANSCRIPTION_REPORT_NOTES = 4000
# A song "working" with no news for so long lost its transcriber (stopped,
# restarted): failed. One "sending" for so long lost its editor.
const AUDIO_TRANSCRIPTION_SILENT = 900
const AUDIO_TRANSCRIPTION_SENDING = 3600
# How long a song is listed, written down or not.
const AUDIO_TRANSCRIPTION_KEPT_DAYS = 30
const AUDIO_TRANSCRIPTION_TITLE_LENGTH = 120
# What a failure may say, the transcriber's or the site's: kept as a key,
# said in the page's language (shown_error).
const AUDIO_TRANSCRIPTION_ERRORS = [
  "went_wrong",
  "interrupted",
  "not_sent"
]

class AudioTranscription < Model
  validates("user_id", {"presence": true})
  validates("effort", {"inclusion": AUDIO_TRANSCRIPTION_EFFORTS})
  validates("state", {"inclusion": AUDIO_TRANSCRIPTION_STATES})

  # The efforts `user` may ask for: "fast", and the slower ones when an
  # admin allowed them (or for an admin).
  static def efforts_for(user)
    return ["fast"] if user.nil?
    return AUDIO_TRANSCRIPTION_EFFORTS if user.admin? || user.fine_transcription == true

    ["fast"]
  end

  # What is wrong with a song as the editor describes it (`fields`: title,
  # effort, duration, parts, peaks) for `user`, or nil.
  static def details_error(user, fields)
    effort = fields["effort"].to_s
    return "effort" unless AudioTranscription.efforts_for(user).includes?(effort)

    duration = fields["duration"].to_s.to_f
    return "duration" if duration <= 0.0 || duration > AUDIO_TRANSCRIPTION_MAX_SECONDS

    parts = fields["parts"].to_s.to_i
    return "parts" if parts < 1 || parts > AUDIO_TRANSCRIPTION_MAX_PARTS

    nil
  end

  # A song of `user`'s, waiting for its sound: {"transcription"}, or
  # {"error"} (a key of app.transcriptions) with nothing written.
  static def start(user, fields)
    problem = AudioTranscription.details_error(user, fields)
    return {"error": problem} unless problem.nil?

    transcription = AudioTranscription.create({
      "user_id": user._key,
      "title": AudioTranscription.title_for(fields["title"]),
      "effort": fields["effort"].to_s,
      "duration": fields["duration"].to_s.to_f,
      "parts": fields["parts"].to_s.to_i,
      "received": [],
      "peaks": AudioTranscription.peaks_of(fields["peaks"]),
      "state": "sending",
      "progress": 0.0,
      "lanes": [],
      "notes": [],
      "created_at": DateTime.utc.to_unix
    })
    {"transcription": transcription}
  end

  # The file's name, without its extension, trimmed and cut short; "Song"
  # when there is none.
  static def title_for(name)
    text = name.to_s.trim
    pieces = text.split(".")
    text = pieces.slice(0, pieces.length - 1).join(".") if pieces.length > 1 && !pieces[0].blank?
    return "Song" if text.blank?

    text.substring(0, AUDIO_TRANSCRIPTION_TITLE_LENGTH)
  end

  # The song's loudness as the editor measured it: integers from 0 to 100,
  # AUDIO_TRANSCRIPTION_PEAKS of them at most; anything else dropped.
  static def peaks_of(list)
    return [] unless list.is_a?("array")

    list.slice(0, AUDIO_TRANSCRIPTION_PEAKS).map do |peak|
      [[peak.to_s.to_i, 0].max(), 100].min()
    end
  end

  # Part `index` of its sound, `file` as find_uploaded_file gives it:
  # nil once kept, else what is wrong (a key of app.transcriptions). The
  # last one in queues the song.
  def receive(index, file)
    return "not_sending" unless @state == "sending"
    return "part" if index < 0 || index >= @parts.to_s.to_i
    return "no_sound" if file.nil?

    size = file["size"].to_s.to_i
    return "too_large" if size <= 0 || size > AUDIO_TRANSCRIPTION_PART_BYTES
    return "not_wav" if index == 0 && !file["data"].to_s.starts_with?("UklGR")

    AudioTranscriptionPart.where({
      "transcription_id": @_key,
      "index": index
    }).all.each do |old|
      old.remove
    end
    part = AudioTranscriptionPart.create({
      "transcription_id": @_key,
      "index": index,
      "size": size,
      "created_at": DateTime.utc.to_unix
    })
    unless part.attach_sound(file)
      part.delete
      return "not_kept"
    end

    @_queue_if_whole
    nil
  end

  # "queued" once every part is in.
  def _queue_if_whole
    have = AudioTranscriptionPart.where({"transcription_id": @_key}).count
    return false if have < @parts.to_s.to_i

    @state = "queued"
    @queued_at = DateTime.utc.to_unix
    @save
    @_tell({"state": "queued"}, "state")
    true
  end

  # The next song waiting, the oldest first, now "working": the
  # transcriber's (claim). nil when none waits.
  static def claim
    waiting = AudioTranscription.where({"state": "queued"}).order("queued_at", "asc").first
    return nil if waiting.nil?

    waiting.state = "working"
    waiting.stage = "band"
    waiting.started_at = DateTime.utc.to_unix
    waiting.progressed_at = DateTime.utc.to_unix
    waiting.save
    waiting._tell(
      {
        "state": "working",
        "stage": "band",
        "progress": 0.0
      },
      "state"
    )
    waiting
  end

  # What the transcriber is told of the song it claimed.
  def claimed
    {
      "id": @_key,
      "effort": @effort,
      "duration": @duration,
      "parts": @parts
    }
  end

  # The transcriber's news: its `stage`, how far it is (0 to 1), and the
  # notes it heard since its last news ([instrument, pitch, start, end]).
  # Answers what is wrong (a key), or nil.
  def progressed(stage, progress, notes)
    return "not_working" unless @state == "working"
    return "stage" unless AUDIO_TRANSCRIPTION_STAGES.includes?(stage.to_s)

    heard = AudioTranscription.notes_of(notes, @duration.to_s.to_f)
    lanes = @lanes ?? []
    rows = heard.map do |note|
      lane = lanes.index_of(note[0])
      if lane < 0
        lanes = lanes + [note[0]]
        lane = lanes.length - 1
      end
      [lane, note[1], note[2], note[3]]
    end
    kept = (@notes ?? []).length
    rows = rows.slice(0, [AUDIO_TRANSCRIPTION_MAX_NOTES - kept, 0].max())
    @stage = stage.to_s
    @progress = [[progress.to_s.to_f, 0.0].max(), 1.0].min()
    @lanes = lanes
    @notes = (@notes ?? []) + rows
    @progressed_at = DateTime.utc.to_unix
    @save
    @_tell(
      {
        "stage": @stage,
        "progress": @progress,
        "lanes": lanes,
        "from": kept,
        "notes": rows
      },
      "progress"
    )
    nil
  end

  # The notes of a report kept: [instrument, pitch, start, end] with an
  # instrument named in letters and underscores, a pitch from 0 to 127 and
  # times within the song; at most AUDIO_TRANSCRIPTION_REPORT_NOTES.
  static def notes_of(list, duration)
    return [] unless list.is_a?("array")

    limit = duration + 5.0
    kept = list.slice(0, AUDIO_TRANSCRIPTION_REPORT_NOTES).filter do |note|
      note.is_a?("array") && note.length == 4 && AudioTranscription.lane_name?(note[0])
    end
    kept.map do |note|
      [
        note[0].to_s,
        [[note[1].to_s.to_i, 0].max(), 127].min(),
        [[note[2].to_s.to_f, 0.0].max(), limit].min(),
        [[note[3].to_s.to_f, 0.0].max(), limit].min()
      ]
    end
  end

  # Whether `name` may name an instrument: a few letters and underscores.
  static def lane_name?(name)
    return false unless name.is_a?("string")
    return false if name.length < 2 || name.length > 40

    Regex.matches("^[a-z_]+$", name)
  end

  # The song written down: its MIDI (base64) and the key it sounds in kept,
  # its sound let go, its person told.
  def finish(midi, key)
    return "not_working" unless @state == "working"
    return "no_midi" if midi.blank? || !midi.to_s.starts_with?("TVRoZ")

    @state = "done"
    @stage = "writing"
    @progress = 1.0
    @midi = midi.to_s
    @key = key.to_s.blank? ? nil : key.to_s.substring(0, 4)
    @finished_at = DateTime.utc.to_unix
    @save
    @_let_sound_go
    @_tell({"state": "done"}, "done")
    UserNotification.transcribed(this)
    nil
  end

  # It could not be written down: why (one of AUDIO_TRANSCRIPTION_ERRORS),
  # its sound let go.
  def fail(error)
    unless ["working", "queued", "sending"].includes?(@state)
      return "not_working"
    end

    @state = "failed"
    @error = AUDIO_TRANSCRIPTION_ERRORS.includes?(error.to_s) ? error.to_s : "went_wrong"
    @finished_at = DateTime.utc.to_unix
    @save
    @_let_sound_go
    @_tell({"state": "failed"}, "done")
    nil
  end

  # Its sound's parts taken away.
  def _let_sound_go
    AudioTranscriptionPart.where({"transcription_id": @_key}).all.each do |part|
      part.remove
    end
    true
  end

  # Told at once to the pages following it (`events`).
  def _tell(news, kind)
    sse_broadcast(AudioTranscription.topic(@_key), JSON.stringify(news), kind)
  end

  # Part `index` of its sound, for the transcriber; nil when it has none.
  def part(index)
    AudioTranscriptionPart.where({
      "transcription_id": @_key,
      "index": index
    }).first
  end

  # How many songs wait before it.
  def ahead
    return 0 unless @state == "queued"

    AudioTranscription.where(
      "doc.state == @working OR (doc.state == @queued AND doc.queued_at < @at)",
      {
        "working": "working",
        "queued": "queued",
        "at": @queued_at
      }
    ).count
  end

  # What a page following it is told of it, the notes from `from` on.
  def news(from = 0)
    notes = @notes ?? []
    start = [[from, 0].max(), notes.length].min()
    {
      "state": @state,
      "stage": @stage,
      "progress": @progress ?? 0.0,
      "ahead": @ahead,
      "lanes": @lanes ?? [],
      "from": start,
      "notes": notes.slice(start, notes.length),
      "error": @state == "failed" ? @shown_error : nil,
      "seconds": DateTime.utc.to_unix - (@started_at ?? @created_at).to_s.to_i
    }
  end

  # Why it failed, in the page's language.
  def shown_error
    SiteText.t("app.transcriptions.error_#{@error ?? "went_wrong"}")
  end

  # Failed, when it lost its transcriber (AUDIO_TRANSCRIPTION_SILENT) or its
  # editor (AUDIO_TRANSCRIPTION_SENDING); answers whether it was.
  def expire_if_silent
    now = DateTime.utc.to_unix
    if @state == "working" && now - (@progressed_at ?? @started_at).to_s.to_i > AUDIO_TRANSCRIPTION_SILENT
      @fail("interrupted")
      return true
    end
    if @state == "sending" && now - @created_at.to_s.to_i > AUDIO_TRANSCRIPTION_SENDING
      @fail("not_sent")
      return true
    end

    false
  end

  # Those of every person stuck (expire_if_silent), and those past
  # AUDIO_TRANSCRIPTION_KEPT_DAYS taken away: the nightly clean-up's.
  static def let_go
    now = DateTime.utc.to_unix
    AudioTranscription.where(
      "doc.state == @working OR doc.state == @sending",
      {"working": "working", "sending": "sending"}
    ).all.each do |transcription|
      transcription.expire_if_silent
    end
    since = now - AUDIO_TRANSCRIPTION_KEPT_DAYS * 86400
    old = AudioTranscription.where("doc.created_at < @since", {"since": since}).all
    old.each do |transcription|
      transcription.remove
    end
    old.length
  end

  # `user`'s songs, the latest first, without their notes.
  # How many of `user`'s songs are on their way: arriving, waiting or being written down (#1265).
  static def going(user)
    AudioTranscription.where(
      "doc.user_id == @user AND doc.state IN @going",
      {"user": user._key, "going": [
        "sending",
        "queued",
        "working"
      ]}
    ).count
  end

  static def of(user, count = 30)
    AudioTranscription.where({"user_id": user._key}).select(
      "title",
      "effort",
      "state",
      "duration",
      "error",
      "score_id",
      "created_at",
      "finished_at"
    ).order("created_at", "desc").limit(count).all
  end

  # Every song of `user`, sounds with them: their account is going.
  static def delete_all_of(user)
    AudioTranscription.where({"user_id": user._key}).all.each do |transcription|
      transcription.remove
    end
    true
  end

  # It gone, its sound with it.
  def remove
    @_let_sound_go
    @delete
  end

  # The topic the pages following song `key` listen to.
  static def topic(key)
    "transcription:#{key}"
  end

  def owned_by?(user)
    !user.nil? && @user_id == user._key
  end
end
