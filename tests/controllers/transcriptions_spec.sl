# Songs written down as notes by Score's transcriber (#1259). The editor
# describes a song, then sends its sound in parts; the last part in, it waits
# its turn. The transcriber, with its key and nothing else, claims the oldest
# waiting, fetches its parts, reports the notes it hears and hands back the
# MIDI, or says it failed; its sound is let go then. The song's page follows
# it and keeps it as a score. A song is only its sender's; "careful" and
# "finest" only for the accounts an admin allowed. Refused things write
# nothing.

const SONG_PASSWORD = "correct horse battery"
# The transcriber's key in the specs: .env.test sets its digest (TRANSCRIBER_KEY_SHA256).
const SONG_KEY = "test-transcriber-key-0123456789abcdef"
const SONG_WAV = "RIFF....WAVEfmt the first part of a song"
# A Standard MIDI File as the transcriber sends it: base64, starting "MThd".
const SONG_MIDI = "TVRoZAAAAAYAAQABAeA="

def song_user(fine = false)
  user = User.new()
  user.email = "song-#{uuid_v4}@example.com"
  user.set_password(SONG_PASSWORD)
  user.confirmed_at = DateTime.utc.to_unix
  user.fine_transcription = true if fine
  user.save
  User.find(user._key)
end

def song_sign_in(user)
  clear_cookies()
  clear_headers()
  post(
    "/login",
    {"email": user.email, "password": SONG_PASSWORD}
  )
end

def song_details(fields = {})
  {
    "title": "Knock.mp3",
    "effort": "fast",
    "duration": 45.5,
    "parts": 2,
    "peaks": [0, 50, 100, 140, -3, "x"]
  }.merge(fields)
end

# A song of `user`'s in its `state`, sent whole when past "sending".
def song_of(user, state = "sending", fields = {})
  song = AudioTranscription.start(user, song_details(fields))["transcription"]
  return song if state == "sending"

  song.state = state
  song.queued_at = DateTime.utc.to_unix
  song.started_at = DateTime.utc.to_unix if state == "working"
  song.progressed_at = DateTime.utc.to_unix if state == "working"
  song.save
  AudioTranscription.find(song._key)
end

# A part as find_uploaded_file gives it: base64 data.
def song_file(text = SONG_WAV)
  {
    "name": "sound",
    "filename": "part.wav",
    "content_type": "audio/wav",
    "size": text.length,
    "data": Base64.encode(text)
  }
end

# A multipart POST of a part of `song`'s sound.
def song_upload(song, index, body = SONG_WAV, content_type = "audio/wav")
  boundary = "----soli-song-spec"
  payload = "--#{boundary}\r\nContent-Disposition: form-data; name=\"index\"\r\n\r\n#{index}\r\n"
  + "--#{boundary}\r\nContent-Disposition: form-data; name=\"sound\"; filename=\"part.wav\"\r\n"
  + "Content-Type: #{content_type}\r\n\r\n#{body}\r\n--#{boundary}--\r\n"
  set_header("Content-Type", "multipart/form-data; boundary=#{boundary}")
  answer = post("/app/transcriptions/#{song._key}/parts", payload)
  clear_headers()
  answer
end

# `song`'s two parts sent by its sender `user`, signed in for it (attach_*
# runs only in the server: over HTTP).
def song_sent(user, song)
  song_sign_in(user)
  song_upload(song, 0)
  song_upload(song, 1, "the samples after")
  clear_cookies()
  AudioTranscription.find(song._key)
end

def song_create(fields = {})
  set_header("Content-Type", "application/json")
  answer = post("/app/transcriptions", song_details(fields).to_json)
  clear_headers()
  answer
end

# The transcriber's request: `key` as its bearer (nil: none), a JSON body.
def song_worker(method, path, body = nil, key = SONG_KEY)
  clear_headers()
  set_header("Content-Type", "application/json")
  set_header("Authorization", "Bearer " + key) unless key.nil?
  answer = method == "get" ? get(path) : post(path, (body ?? {}).to_json)
  clear_headers()
  answer
end

def song_parts(song)
  AudioTranscriptionPart.where({"transcription_id": song._key}).count
end

# No song waiting or working but those of this test: the transcriber's queue is shared.
def song_clear_queue
  AudioTranscription.where(
    "doc.state == @queued OR doc.state == @working",
    {"queued": "queued", "working": "working"}
  ).all.each do |waiting|
    waiting.remove
  end
end

describe("Songs written down by the transcriber") do
  before_each() do
    as_guest()
    clear_cookies()
    clear_headers()
  end

  describe("what a song is told and kept") do
    test("efforts: fast for everyone, all three for an allowed account or an admin, fast for no one signed in") do
      assert_eq(AudioTranscription.efforts_for(nil), ["fast"])
      assert_eq(AudioTranscription.efforts_for(song_user()), ["fast"])
      assert_eq(AudioTranscription.efforts_for(song_user(true)), [
        "fast",
        "careful",
        "finest"
      ])
      admin = song_user()
      admin.role = "admin"
      assert_eq(AudioTranscription.efforts_for(admin), [
        "fast",
        "careful",
        "finest"
      ])
    end

    test("a song's details refused: an effort not allowed, a length out of range, too many parts; nothing written") do
      user = song_user()
      before = AudioTranscription.where({"user_id": user._key}).count
      assert_eq(AudioTranscription.start(user, song_details({"effort": "careful"}))["error"], "effort")
      assert_eq(AudioTranscription.start(user, song_details({"effort": "loud"}))["error"], "effort")
      assert_eq(AudioTranscription.start(user, song_details({"duration": 0}))["error"], "duration")
      assert_eq(AudioTranscription.start(user, song_details({"duration": 600.5}))["error"], "duration")
      assert_eq(AudioTranscription.start(user, song_details({"parts": 0}))["error"], "parts")
      assert_eq(AudioTranscription.start(user, song_details({"parts": 10}))["error"], "parts")
      assert_eq(AudioTranscription.where({"user_id": user._key}).count, before)
      # The edges are fine; an allowed account asks for the finest.
      assert_null(AudioTranscription.details_error(user, song_details({
        "duration": 600,
        "parts": 9
      })))
      assert_null(AudioTranscription.details_error(song_user(true), song_details({"effort": "finest"})))
    end

    test("a song kept: its title from the file's name, its loudness cleaned, waiting for its sound") do
      user = song_user()
      song = AudioTranscription.start(user, song_details())["transcription"]
      assert_eq(song.title, "Knock")
      assert_eq(song.peaks, [
        0,
        50,
        100,
        100,
        0,
        0
      ])
      assert_eq(song.state, "sending")
      assert_eq(song.parts, 2)
      assert_eq(AudioTranscription.title_for("  "), "Song")
      assert_eq(AudioTranscription.title_for(".hidden"), ".hidden")
      assert_eq(AudioTranscription.title_for("a.b.wav"), "a.b")
      assert_eq(AudioTranscription.title_for("x" * 200).length, AUDIO_TRANSCRIPTION_TITLE_LENGTH)
      assert_eq(AudioTranscription.peaks_of("loud"), [])
      assert_eq(AudioTranscription.peaks_of((1 ... 701).map(&{ |_|
        50
      })).length, AUDIO_TRANSCRIPTION_PEAKS)
    end

    test("its sound in parts: a part out of range, missing, too large or not a WAV is refused; the last queues it") do
      song = song_of(song_user())
      assert_eq(song.receive(2, song_file()), "part")
      assert_eq(song.receive(-1, song_file()), "part")
      assert_eq(song.receive(0, nil), "no_sound")
      assert_eq(song.receive(0, song_file("ID3 an mp3")), "not_wav")
      too_large = song_file()
      too_large["size"] = AUDIO_TRANSCRIPTION_PART_BYTES + 1
      assert_eq(song.receive(0, too_large), "too_large")
      assert_eq(song_parts(song), 0)
      user = User.find(song.user_id)
      song_sign_in(user)
      assert_eq(res_status(song_upload(song, 0)), 201)
      # Sent again, a part replaces the one it had.
      assert_eq(res_status(song_upload(song, 0)), 201)
      assert_eq(song_parts(song), 1)
      assert_eq(AudioTranscription.find(song._key).state, "sending")
      # The parts after the first are the WAV's middle: no header asked.
      assert_eq(res_status(song_upload(song, 1, "the rest of the samples")), 201)
      stored = AudioTranscription.find(song._key)
      assert_eq(stored.state, "queued")
      assert_not_null(stored.queued_at)
      assert_eq(stored.receive(0, song_file()), "not_sending")
    end

    test("the notes heard: kept in lanes, out-of-range values clamped, bad ones dropped; only while working") do
      song = song_of(song_user(), "queued")
      assert_eq(song.progressed("band", 0.1, []), "not_working")
      song = song_of(song_user(), "working")
      assert_eq(song.progressed("dancing", 0.1, []), "stage")
      heard = [
        ["acoustic_guitar", 60, 0.5, 1.0],
        ["voice", 300, -2, 1000],
        ["Bad Name", 60, 1, 2],
        ["electric_bass", 40, 2],
        "a note",
        ["acoustic_guitar", 64, 1.0, 1.5]
      ]
      assert_null(song.progressed("band", 0.4, heard))
      stored = AudioTranscription.find(song._key)
      assert_eq(stored.lanes, ["acoustic_guitar", "voice"])
      assert_eq(stored.notes, [
        [0, 60, 0.5, 1.0],
        [1, 127, 0.0, 50.5],
        [0, 64, 1.0, 1.5]
      ])
      assert_eq(stored.stage, "band")
      assert_eq(stored.progress, 0.4)
      assert_null(stored.progressed("voice", 7, [[
        "voice",
        62,
        3,
        4
      ]]))
      again = AudioTranscription.find(song._key)
      assert_eq(again.progress, 1.0)
      news = again.news(3)
      assert_eq(news["from"], 3)
      assert_eq(news["notes"], [[
        1,
        62,
        3.0,
        4.0
      ]])
      assert_eq(again.news(99)["notes"], [])
      assert_eq(again.news(-4)["notes"].length, 4)
    end

    test("written down: its MIDI and key kept, its sound let go, its sender told; a MIDI that is not one refused") do
      user = song_user()
      song = song_sent(user, song_of(user))
      song.state = "working"
      song.save
      assert_eq(song.finish("", "F"), "no_midi")
      assert_eq(song.finish("bm90IG1pZGk=", "F"), "no_midi")
      assert_eq(song_parts(song), 2)
      assert_null(song.finish(SONG_MIDI, "F major and more"))
      stored = AudioTranscription.find(song._key)
      assert_eq(stored.state, "done")
      assert_eq(stored.midi, SONG_MIDI)
      assert_eq(stored.key, "F ma")
      assert_eq(song_parts(song), 0)
      told = UserNotification.where({
        "user_id": user._key,
        "kind": "transcribed"
      }).all
      assert_eq(told.length, 1)
      assert_eq(told[0].transcription_id, song._key)
      assert_contains(told[0].sentence, "Knock")
      assert_eq(stored.finish(SONG_MIDI, "C"), "not_working")
    end

    test("failed: why, from a known list; its sound let go; nothing after") do
      user = song_user()
      song = song_sent(user, song_of(user))
      assert_null(song.fail("the dog ate it"))
      stored = AudioTranscription.find(song._key)
      assert_eq(stored.state, "failed")
      assert_eq(stored.error, "went_wrong")
      assert_eq(stored.shown_error, "The transcriber could not write this song down.")
      assert_eq(song_parts(song), 0)
      assert_eq(stored.fail("interrupted"), "not_working")
      other = song_of(song_user(), "working")
      assert_null(other.fail("interrupted"))
      assert_contains(AudioTranscription.find(other._key).news()["error"], "send it again")
    end

    test("silent too long: working, it lost its transcriber; sending, its editor; old ones let go") do
      user = song_user()
      working = song_of(user, "working")
      working.progressed_at = DateTime.utc.to_unix - AUDIO_TRANSCRIPTION_SILENT - 5
      working.save
      sending = song_of(user)
      sending.created_at = DateTime.utc.to_unix - AUDIO_TRANSCRIPTION_SENDING - 5
      sending.save
      fresh = song_of(user, "working")
      old = song_of(user, "done")
      old.created_at = DateTime.utc.to_unix - AUDIO_TRANSCRIPTION_KEPT_DAYS * 86400 - 5
      old.save
      assert_not(AudioTranscription.find(fresh._key).expire_if_silent)
      assert(AudioTranscription.let_go >= 1)
      assert_eq(AudioTranscription.find(working._key).error, "interrupted")
      assert_eq(AudioTranscription.find(sending._key).error, "not_sent")
      assert_eq(AudioTranscription.find(fresh._key).state, "working")
      assert_null(AudioTranscription.find_by("_key", old._key))
      listed = AudioTranscription.of(user)
      assert_eq(listed.length, 3)
      assert_null(listed[0].notes)
    end

    test("songs wait in turn: the transcriber claims the oldest; its place in the queue is said") do
      song_clear_queue()
      first = song_of(song_user(), "queued")
      second = song_of(song_user(), "queued")
      second.queued_at = first.queued_at + 10
      second.save
      assert_eq(AudioTranscription.find(second._key).ahead, 1)
      claimed = AudioTranscription.claim
      assert_eq(claimed._key, first._key)
      assert_eq(claimed.state, "working")
      assert_eq(claimed.stage, "band")
      # The one working counts ahead too.
      assert_eq(AudioTranscription.find(second._key).ahead, 1)
      assert_eq(AudioTranscription.claim._key, second._key)
      assert_null(AudioTranscription.claim)
      assert_eq(AudioTranscription.find(first._key).ahead, 0)
    end

    test("an account erased takes its songs and their sound with it") do
      user = song_user()
      song = song_sent(user, song_of(user))
      song_of(user, "done")
      assert_eq(song_parts(song), 2)
      assert(AudioTranscription.delete_all_of(user))
      assert_eq(AudioTranscription.where({"user_id": user._key}).count, 0)
      assert_eq(song_parts(song), 0)
    end
  end

  describe("from the editor") do
    test("sends a song: described, its sound in parts, then queued, and its page shows it") do
      user = song_user()
      song_sign_in(user)
      created = song_create()
      assert_eq(res_status(created), 201)
      shown = res_json(created)
      song = AudioTranscription.find(shown["id"])
      assert_eq(shown["url"], "/app/transcriptions/#{song._key}")
      assert_eq(song.user_id, user._key)
      assert_eq(res_status(song_upload(song, 0)), 201)
      last = song_upload(song, 1, "the samples after")
      assert_eq(res_status(last), 201)
      assert_eq(res_json(last)["state"], "queued")
      page = get(shown["url"])
      assert_eq(res_status(page), 200)
      assert_eq(assigns()["transcription"]._key, song._key)
      assert_eq(assigns()["title"], "Knock")
      body = res_body(page)
      assert_contains(body, "data-song-page=\"#{song._key}\"")
      assert_contains(body, "id=\"song-data\"")
      assert_contains(body, "/js/transcription.js")
      assert_contains(body, "class=\"breadcrumb\"")
      assert_contains(body, "One instrument, {notes} notes")
      assert_contains(body, "played swung ({amount} %)")
      assert_contains(body, "Heard in triplets")
      # The same page, bare, in the editor's dialog: no header, no way out but the dialog's.
      framed = get("#{shown["url"]}?frame=1")
      assert_eq(res_status(framed), 200)
      assert_eq(assigns()["framed"], true)
      framed_body = res_body(framed)
      assert_contains(framed_body, "class=\"app-body frame-body\"")
      assert_contains(framed_body, "data-song-page=\"#{song._key}\"")
      assert_contains(framed_body, "id=\"song-data\"")
      assert_contains(framed_body, "noindex")
      assert_not(framed_body.contains("app-header"))
      assert_not(framed_body.contains("class=\"breadcrumb\""))
      news = res_json(get("/app/transcriptions/#{song._key}/news?from=0"))
      assert_eq(news["state"], "queued")
      assert_null(news["midi"])
      # Listed among the imports, with where it is.
      imports = res_body(get("/app/imports"))
      assert_contains(imports, "data-song=\"#{song._key}\"")
      assert_contains(imports, "Waiting")
      assert_eq(assigns()["songs"].length, 1)
    end

    test("on their way: counted for the header's Imports, told on Start, listed first in Imports; nobody else's") do
      user = song_user()
      song_sign_in(user)
      # Nothing sent: no count, no banner, the link there all the same.
      start = get("/app")
      assert_eq(assigns()["songs_going"], 0)
      assert_not(res_body(start).contains("data-songs-going"))
      assert_contains(res_body(start), "data-imports-link")
      assert_eq(res_json(get("/app/notifications/unread"))["going"], 0)
      sending = song_of(user)
      song_of(user, "queued")
      working = song_of(user, "working", {"title": "Working song"})
      song_of(user, "done")
      song_of(user, "failed")
      # Another's song counts for them, not here.
      song_of(song_user(), "working")
      assert_eq(AudioTranscription.going(user), 3)
      assert_eq(res_json(get("/app/notifications/unread"))["going"], 3)
      start = res_body(get("/app"))
      assert_eq(assigns()["songs_going"], 3)
      assert_contains(start, "3 songs are being written down.")
      assert_contains(start, "Follow it in Imports")
      imports = res_body(get("/app/imports"))
      assert_contains(imports, "<h1>Imports</h1>")
      assert_contains(imports, "Being written down")
      # The songs before the photos.
      assert_lt(imports.index_of("data-songs"), imports.index_of("data-no-import"))
      assert_contains(imports, "<h2>Photos</h2>")
      assert_contains(imports, "aria-current=\"page\">Imports")
      # One left on its way: said in the singular.
      sending.delete
      working.delete
      assert_contains(res_body(get("/app")), "A song is being written down.")
      assert_eq(res_json(get("/app/notifications/unread"))["going"], 1)
    end

    test("the editor offers only the efforts the account may use, and the dialog a sent song opens in") do
      user = song_user()
      song_sign_in(user)
      score = Score.start(user, Score.blank_source("Essai"))
      page = res_body(get("/app/scores/#{score._key}"))
      assert_contains(page, "data-audio-engine")
      assert_contains(page, "name=\"engine\" value=\"fast\" checked")
      assert_contains(page, "name=\"engine\" value=\"browser\"")
      assert_not(page.contains("value=\"finest\""))
      assert_contains(page, "data-song-dialog")
      assert_contains(page, "data-song-dialog-frame")
      # Allowed by an admin: careful and finest too.
      fine = song_user(true)
      song_sign_in(fine)
      fine_score = Score.start(fine, Score.blank_source("Essai fin"))
      fine_page = res_body(get("/app/scores/#{fine_score._key}"))
      assert_contains(fine_page, "name=\"engine\" value=\"careful\"")
      assert_contains(fine_page, "name=\"engine\" value=\"finest\"")
    end

    test("refused with the reason in words: an effort not allowed, a part not a WAV; nothing written") do
      user = song_user()
      song_sign_in(user)
      before = AudioTranscription.where({"user_id": user._key}).count
      refused = song_create({"effort": "finest"})
      assert_eq(res_status(refused), 422)
      assert_eq(res_json(refused)["error"], "That transcription is not open to your account.")
      assert_eq(AudioTranscription.where({"user_id": user._key}).count, before)
      song = song_of(user)
      not_wav = song_upload(song, 0, "ID3 an mp3", "audio/mpeg")
      assert_eq(res_status(not_wav), 422)
      assert_eq(song_parts(song), 0)
    end

    test("another's song, or none: 404 everywhere; a guest is sent to sign in") do
      song = song_of(song_user(), "done")
      paths = ["/app/transcriptions/#{song._key}", "/app/transcriptions/#{song._key}/news"]
      paths.each do |path|
        assert_contains(res_location(get(path)), "/login", path)
      end
      song_sign_in(song_user())
      paths.each do |path|
        assert_eq(res_status(get(path)), 404, path)
      end
      assert_eq(res_status(song_upload(song, 0)), 404)
      assert_eq(res_status(post("/app/transcriptions/#{song._key}/score", {"source": "{ c'1 }"})), 404)
      assert_eq(res_status(get("/app/transcriptions/no-such-song")), 404)
    end

    test("kept as a score once written down: the page's source, a new score of the sender's") do
      user = song_user()
      song = song_of(user, "working")
      song_sign_in(user)
      source = "\\header { title = \"Knock\" }\n{ c'4 d' e' f' }\n"
      early = post("/app/transcriptions/#{song._key}/score", {"source": source})
      assert_eq(res_status(early), 422)
      song.finish(SONG_MIDI, "F")
      news = res_json(get("/app/transcriptions/#{song._key}/news"))
      assert_eq(news["state"], "done")
      assert_eq(news["midi"], SONG_MIDI)
      assert_eq(news["key"], "F")
      assert_eq(res_status(post("/app/transcriptions/#{song._key}/score", {"source": ""})), 422)
      kept = post("/app/transcriptions/#{song._key}/score", {"source": source})
      assert_eq(res_status(kept), 201)
      stored = AudioTranscription.find(song._key)
      score = Score.find(stored.score_id)
      assert_eq(score.user_id, user._key)
      assert_contains(score.source, "c'4 d' e' f'")
      assert_eq(res_json(kept)["url"], "/app/scores/#{score._key}")
    end

    test("its notification opens its page") do
      user = song_user()
      song = song_of(user, "working")
      song.finish(SONG_MIDI, "C")
      told = UserNotification.where({
        "user_id": user._key,
        "kind": "transcribed"
      }).first
      song_sign_in(user)
      opened = get("/app/notifications/#{told._key}/open")
      assert_eq(res_location(opened), "/app/transcriptions/#{song._key}")
      assert_not_null(UserNotification.find(told._key).read_at)
    end
  end

  describe("the transcriber") do
    test("without its key, or with another, nothing: 401") do
      song = song_of(song_user(), "working")
      assert_eq(res_status(song_worker("post", "/transcriber/claim", {}, nil)), 401)
      assert_eq(res_status(song_worker("post", "/transcriber/claim", {}, "another-key-0123456789abcdef-xyz")), 401)
      assert_eq(res_status(song_worker("post", "/transcriber/claim", {}, "short")), 401)
      refused = song_worker("post", "/transcriber/jobs/#{song._key}/done", {"midi": SONG_MIDI}, nil)
      assert_eq(res_status(refused), 401)
      assert_eq(AudioTranscription.find(song._key).state, "working")
      # A signed-in person is not the transcriber either.
      song_sign_in(song_user())
      assert_eq(res_status(post("/transcriber/claim", {})), 401)
    end

    test("claims a song, fetches its parts, reports, and hands back the MIDI") do
      song_clear_queue()
      assert_eq(res_status(song_worker("post", "/transcriber/claim")), 204)
      user = song_user()
      song = song_sent(user, song_of(user))
      assert_eq(song.state, "queued")
      claimed = song_worker("post", "/transcriber/claim")
      assert_eq(res_status(claimed), 200)
      job = res_json(claimed)
      assert_eq(job["id"], song._key)
      assert_eq(job["effort"], "fast")
      assert_eq(job["parts"], 2)
      part = song_worker("get", "/transcriber/jobs/#{song._key}/parts/0")
      assert_eq(res_status(part), 200)
      assert_contains(res_body(part), "WAVE")
      assert_eq(res_status(song_worker("get", "/transcriber/jobs/#{song._key}/parts/5")), 404)
      reported = song_worker("post", "/transcriber/jobs/#{song._key}/progress", {
        "stage": "band",
        "progress": 0.5,
        "notes": [["voice", 64, 1, 2]]
      })
      assert_eq(res_status(reported), 200)
      assert_eq(AudioTranscription.find(song._key).notes, [[
        0,
        64,
        1.0,
        2.0
      ]])
      bad_stage = song_worker("post", "/transcriber/jobs/#{song._key}/progress", {"stage": "nap"})
      assert_eq(res_status(bad_stage), 409)
      bad_midi = song_worker("post", "/transcriber/jobs/#{song._key}/done", {"midi": "nope"})
      assert_eq(res_status(bad_midi), 409)
      done = song_worker("post", "/transcriber/jobs/#{song._key}/done", {
        "midi": SONG_MIDI,
        "key": "Dm"
      })
      assert_eq(res_status(done), 200)
      assert_eq(AudioTranscription.find(song._key).state, "done")
      # Done: its sound is gone, and nothing more is taken.
      assert_eq(res_status(song_worker("get", "/transcriber/jobs/#{song._key}/parts/0")), 409)
      assert_eq(
        res_status(song_worker("post", "/transcriber/jobs/#{song._key}/failed", {"error": "went_wrong"})),
        409
      )
    end

    test("says a song failed: kept as failed, its page says why") do
      user = song_user()
      song = song_of(user, "working")
      failed = song_worker("post", "/transcriber/jobs/#{song._key}/failed", {"error": "went_wrong"})
      assert_eq(res_status(failed), 200)
      song_sign_in(user)
      page = res_body(get("/app/transcriptions/#{song._key}"))
      assert_contains(page, "The transcriber could not write this song down.")
      assert_eq(res_status(song_worker("post", "/transcriber/jobs/no-such/failed", {})), 404)
    end
  end
end
