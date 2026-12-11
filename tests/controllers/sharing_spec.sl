# Sharing a score: its read page by link, and the people it is shared with.

const SHARE_PASSWORD = "correct horse battery"

def share_user
  user = User.new()
  user.email = "share-#{uuid_v4}@example.com"
  user.set_password(SHARE_PASSWORD)
  # Confirmed: an address must be, to sign in.
  user.confirmed_at = DateTime.utc.to_unix
  user.save
  user
end

# An account confirmed long ago: past the new accounts' lower cap (#687).
def share_settled_user
  user = share_user()
  user.confirmed_at = DateTime.utc.to_unix - 30 * 86400
  user.update()
  User.find(user._key)
end

def share_sign_in(user)
  clear_cookies()
  post(
    "/login",
    {"email": user.email, "password": SHARE_PASSWORD}
  )
end

describe("Sharing") do
  before_each() do
    as_guest()
    clear_cookies()
  end

  describe("the read page") do
    test("Play and the files sit over the score, before its pages (#830)") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Long one"))
      score.make_visible("link")
      clear_cookies()
      body = res_body(get("/s/#{score.share_token}"))
      bar = body.index_of("class=\"score-actions score-actions-top\"")
      assert_gt(bar, 0)
      assert_lt(bar, body.index_of("class=\"score-sheet\""))
      assert_gt(body.index_of("data-score-play "), bar)
      assert_lt(body.index_of("data-score-play "), body.index_of("class=\"score-sheet\""))
    end

    test("Written pitch is offered for a transposing instrument, and ?pitch=written opens in it (#831)") do
      owner = share_user()
      band = "\\new Staff \\with { midiInstrument = \"clarinet\" } { c'1 }"
      score = Score.start(owner, band)
      score.make_visible("link")
      clear_cookies()
      body = res_body(get("/s/#{score.share_token}"))
      assert_eq(assigns()["written"], "offered")
      assert_contains(body, "data-score-written aria-pressed=\"false\">Written pitch</button>")
      assert_not(body.contains("data-start-written"))
      written = res_body(get("/s/#{score.share_token}?pitch=written"))
      assert_eq(assigns()["written"], "on")
      assert_contains(written, "data-score-written aria-pressed=\"false\" data-start-written>")
      res_body(get("/s/#{score.share_token}?pitch=concert"))
      assert_eq(assigns()["written"], "offered", "only written opens in it")
    end

    test("Written pitch is not offered where everything is written as it sounds, even when asked (#831)") do
      owner = share_user()
      score = Score.start(owner, "\\new Staff \\with { midiInstrument = \"flute\" } { c'1 }")
      score.make_visible("link")
      clear_cookies()
      body = res_body(get("/s/#{score.share_token}?pitch=written"))
      assert_null(assigns()["written"])
      assert_not(body.contains("data-score-written"))
    end

    test("a private score's link opens for nobody but its owner") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Secret"))
      assert_eq(score.visibility, "private")
      assert_eq(res_status(get("/s/#{score.share_token}")), 404)
      assert_eq(res_status(get("/s/#{score.share_token}/source.ly")), 404)
      assert_eq(res_status(get("/s/#{score.share_token}/score.pdf")), 404)
      share_sign_in(share_user())
      assert_eq(res_status(get("/s/#{score.share_token}")), 404)
      share_sign_in(owner)
      assert_eq(res_status(get("/s/#{score.share_token}")), 200)
    end

    test("the embed code offered names the element <score-sheet>, and none for a private score (#834)") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Embedded"))
      share_sign_in(owner)
      assert_not(res_body(get("/app/scores/#{score._key}/share")).contains("id=\"embed-code\""), "private: no code")
      post("/app/scores/#{score._key}/share", {"visibility": "link"})
      body = res_body(get("/app/scores/#{score._key}/share"))
      assert_contains(body, "&lt;score-sheet src=&quot;")
      assert_contains(body, "/s/#{score.share_token}/source.ly&quot;&gt;&lt;/score-sheet&gt;")
      assert_not(body.contains("&lt;eui-score"), "the former name is not offered any more")
    end

    test("by link: anyone reads, plays and prints it, and search engines are asked to stay out") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Open air"))
      share_sign_in(owner)
      post("/app/scores/#{score._key}/share", {"visibility": "link"})
      clear_cookies()
      page = get("/s/#{score.share_token}")
      assert_eq(res_status(page), 200)
      assert_contains(res_body(page), "Open air")
      assert_contains(res_body(page), "<meta name=\"robots\" content=\"noindex\">")
      assert_not(res_body(page).contains("Open in the editor"))
      source = get("/s/#{score.share_token}/source.ly")
      assert_contains(res_body(source), "Open air")
      assert_eq(res_status(get("/s/#{score.share_token}/score.pdf")), 200)
    end

    test("a part's own layout (#1018) is saved with the score, and the read page's source carries it") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Parts apart"))
      share_sign_in(owner)
      post("/app/scores/#{score._key}/share", {"visibility": "link"})
      layout = "%% eui-score {\"parts\":{\"0\":{\"breaks\":{\"1\":\"line\"},\"staffSize\":16}}}"
      music = "\\header { title = \"Parts apart\" }\n{ c'1 | d'1 | e'1 | f'1 }\n"
      saved = put(
        "/app/scores/#{score._key}",
        {
          "source": music + layout + "\n",
          "revision": Score.find(score._key).revision
        }
      )
      assert_eq(res_status(saved), 200)
      assert_contains(Score.find(score._key).source, layout)
      clear_cookies()
      source = get("/s/#{score.share_token}/source.ly")
      assert_eq(res_status(source), 200)
      assert_contains(res_body(source), layout)
      # The score itself is engraved as before: its page still opens, and offers the parts.
      page = get("/s/#{score.share_token}")
      assert_eq(res_status(page), 200)
      assert_contains(res_body(page), "data-read-parts")
      # A guest saves nothing: the layout stays the owner's.
      refused = put(
        "/app/scores/#{score._key}",
        {"source": music, "revision": Score.find(score._key).revision}
      )
      assert_ne(res_status(refused), 200)
      assert_contains(Score.find(score._key).source, layout)
    end

    test("the words' font a score names (#1028) is the one its PDF carries; one the engraver has not got is Schola") do
      owner = share_user()
      music = "\\header { title = \"Romance\" }\n{ c'4 d' e' f' }"
      pagella = Score.start(owner, "\\paper { property-defaults.fonts.serif = \"TeX Gyre Pagella\" }\n#{music}")
      unknown = Score.start(owner, "\\paper { property-defaults.fonts.serif = \"Comic Sans MS\" }\n#{music}")
      pagella.make_visible("link")
      unknown.make_visible("link")
      clear_cookies()
      chosen = get("/s/#{pagella.share_token}/score.pdf")
      assert_eq(res_status(chosen), 200)
      assert_contains(res_body(chosen), "+EUIPagella-Bold ")
      assert_contains(res_body(chosen), "+EUIPagella-Regular ")
      assert_not(res_body(chosen).contains("EUISchola"))
      # Refused by the engraver as a font, not as a score: the PDF is made, in Schola.
      fallback = get("/s/#{unknown.share_token}/score.pdf")
      assert_eq(res_status(fallback), 200)
      assert_contains(res_body(fallback), "+EUISchola-Regular ")
      assert_not(res_body(fallback).contains("Comic"))
    end

    test("a guest takes the score away: PDF under its title, MIDI, MusicXML, LilyPond, parts; nothing edits") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Für Elise / op. 59"))
      score.make_visible("link")
      clear_cookies()
      page = get("/s/#{score.share_token}")
      assert_eq(res_status(page), 200)
      body = res_body(page)
      assert_eq(assigns()["file_name"], "für-elise-op-59")
      # MIDI as Play plays it, under the title.
      assert_contains(body, "data-score-midi href=\"data:audio/midi;base64,")
      assert_contains(body, "download=\"für-elise-op-59.mid\"")
      # The PDF on its paper, under the title.
      assert_contains(
        body,
        "data-score-pdf href=\"/s/#{score.share_token}/score.pdf\" download=\"für-elise-op-59.pdf\""
      )
      assert_contains(body, ">A4 PDF</a>")
      # The files written in the browser, from the readable source alone.
      assert_contains(body, "data-read-exports data-source-url=\"/s/#{score.share_token}/source.ly\"")
      assert_contains(body, "data-read-musicxml>MusicXML</button>")
      assert_contains(body, "data-read-parts>A part…</button>")
      assert_contains(body, "data-read-part-pdf>Part as PDF</button>")
      assert_contains(body, "data-read-part-ly>Part as LilyPond</button>")
      assert_contains(body, "download=\"für-elise-op-59.ly\"")
      # Nothing that changes the score: no editor, no save, no form.
      assert_not(body.contains("Open in the editor"))
      assert_not(body.contains("/app/scores/#{score._key}"))
      assert_not(body.contains("<form"))
      assert_not(body.contains("<textarea"), "no source box to type into")

      pdf = get("/s/#{score.share_token}/score.pdf")
      assert_eq(res_status(pdf), 200)
      assert_eq(
        res_header(pdf, "Content-Disposition"),
        "inline; filename=\"f-r-elise-op-59.pdf\"; filename*=UTF-8''f%C3%BCr-elise-op-59.pdf"
      )
      assert(res_body(pdf).starts_with?("%PDF"))
    end

    test("the PDF of a Letter score is offered as Letter; a score the engraver refuses offers no files") do
      owner = share_user()
      letter = Score.start(
        owner,
        "\\header { title = \"Letter\" }\n\\paper { #(set-paper-size \"letter\") }\n{ c'4 d' e' f' }"
      )
      letter.make_visible("link")
      refused = Score.start(owner, "\\header { title = \"Broken\" }\n{ c'4 \\foo }")
      refused.make_visible("link")
      clear_cookies()
      body = res_body(get("/s/#{letter.share_token}"))
      assert_contains(body, ">Letter PDF</a>")
      assert_not(body.contains("A4 PDF"))
      broken = get("/s/#{refused.share_token}")
      assert_eq(res_status(broken), 200)
      assert_contains(res_body(broken), "score-sheet-refused")
      assert_not(res_body(broken).contains("data-read-exports"))
      assert_not(res_body(broken).contains("data-score-pdf"))
    end

    test("the PDF is kept under its revision: asked again with its ETag, a 304; once changed, a new one") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Kept"))
      score.make_visible("link")
      clear_cookies()
      clear_headers()
      path = "/s/#{score.share_token}/score.pdf"
      first = get(path)
      assert_eq(res_status(first), 200)
      etag = res_header(first, "ETag")
      kept = Score.find(score._key)
      assert_eq(etag, "\"pdf-#{score._key}-#{kept.revision}-#{ENGRAVING_FORMAT}\"")
      assert_eq(res_header(first, "Cache-Control"), "public, max-age=60, must-revalidate")
      set_header("If-None-Match", "\"other\", #{etag}")
      again = get(path)
      clear_headers()
      assert_eq(res_status(again), 304)
      assert_eq(res_body(again), "")
      assert_eq(res_header(again, "ETag"), etag)
      set_header("If-None-Match", "\"stale\"")
      assert_eq(res_status(get(path)), 200)
      clear_headers()
      # Changed: a new revision, a new PDF.
      kept.rename("Kept anew")
      set_header("If-None-Match", etag)
      changed = get(path)
      clear_headers()
      assert_eq(res_status(changed), 200)
      assert_ne(res_header(changed, "ETag"), etag)
      assert(res_body(changed).starts_with?("%PDF"))
    end

    test("a private score's PDF: kept by its reader's browser only, and no 304 to anyone else") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Mine"))
      share_sign_in(owner)
      path = "/s/#{score.share_token}/score.pdf"
      mine = get(path)
      assert_eq(res_status(mine), 200)
      assert_eq(res_header(mine, "Cache-Control"), "private, no-cache")
      etag = res_header(mine, "ETag")
      clear_cookies()
      set_header("If-None-Match", etag)
      guest = get(path)
      clear_headers()
      assert_eq(res_status(guest), 404)
      assert_null(res_header(guest, "ETag"))
    end

    test("a private score's files are refused to a guest, the PDF included, and say nothing of its title") do
      score = Score.start(share_user(), Score.blank_source("Hidden title"))
      clear_cookies()
      pdf = get("/s/#{score.share_token}/score.pdf")
      assert_eq(res_status(pdf), 404)
      assert_null(res_header(pdf, "Content-Disposition"))
      assert_not(res_body(pdf).contains("Hidden"))
    end

    test("public: open, and indexable") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Anthem"))
      share_sign_in(owner)
      post("/app/scores/#{score._key}/share", {"visibility": "public"})
      clear_cookies()
      body = res_body(get("/s/#{score.share_token}"))
      assert_contains(body, "Anthem")
      assert_not(body.contains("noindex"))
    end

    test("a new link closes the old one") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Moved"))
      share_sign_in(owner)
      post("/app/scores/#{score._key}/share", {"visibility": "link"})
      post("/app/scores/#{score._key}/share/link", {})
      fresh = Score.find(score._key)
      assert_ne(fresh.share_token, score.share_token)
      clear_cookies()
      assert_eq(res_status(get("/s/#{score.share_token}")), 404)
      assert_eq(res_status(get("/s/#{fresh.share_token}")), 200)
    end

    test("a trashed score's link, and a made-up one, open nothing") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Binned"))
      score.make_visible("link")
      Score.find(score._key).move_to_trash
      assert_eq(res_status(get("/s/#{score.share_token}")), 404)
      assert_eq(res_status(get("/s/not-a-token")), 404)
    end

    test("refuses a visibility that does not exist") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Odd"))
      share_sign_in(owner)
      assert_eq(res_status(post("/app/scores/#{score._key}/share", {"visibility": "everyone"})), 422)
      assert_eq(Score.find(score._key).visibility, "private")
    end
  end

  describe("people") do
    test("invited to read: the score is in their library, opens on its read page, and cannot be changed") do
      owner = share_user()
      reader = share_user()
      score = Score.start(owner, Score.blank_source("Chorale"))
      share_sign_in(owner)
      post(
        "/app/scores/#{score._key}/invitations",
        {"email": reader.email.upcase, "role": "read"}
      )
      share_page = res_body(get("/app/scores/#{score._key}/share"))
      assert_contains(share_page, reader.email)
      # The invitation left: the notice says nothing of a failed email.
      assert_contains(share_page, "#{reader.email} may now open “Chorale”.")
      assert_not(share_page.contains("could not be sent"))
      share_sign_in(reader)
      get("/app/scores")
      assert_eq(assigns()["shared"].map(&{ |entry|
        entry["score"].title
      }), ["Chorale"])
      assert_eq(res_location(get("/app/scores/#{score._key}")), "/s/#{score.share_token}")
      assert_eq(res_status(get("/s/#{score.share_token}")), 200)
      assert_eq(res_status(put(
        "/app/scores/#{score._key}",
        {"source": "{ c'1 }", "revision": score.revision}
      )), 403)
      assert_contains(Score.find(score._key).source, "r1")
    end

    test("invited to write: they edit and save, but neither trash nor share it") do
      owner = share_user()
      writer = share_user()
      score = Score.start(owner, Score.blank_source("Duet"))
      share_sign_in(owner)
      post(
        "/app/scores/#{score._key}/invitations",
        {"email": writer.email, "role": "write"}
      )
      share_sign_in(writer)
      editor = get("/app/scores/#{score._key}")
      assert_eq(res_status(editor), 200)
      assert_not(res_body(editor).contains("/share\">Share"))
      assert_contains(res_body(editor), "\"share\":null")
      # File's link item copies the score's address in the app, which opens for them.
      assert_contains(res_body(editor), "\"score\":\"/app/scores/#{score._key}\"")
      assert_contains(res_body(editor), "Copy a link to this score <kbd>for those it is shared with</kbd>")
      assert_not(res_body(editor).contains("data-act=\"share\">Share…"))
      saved = put(
        "/app/scores/#{score._key}",
        {"source": "\\header { title = \"Duet\" }\n{ c'1 }", "revision": score.revision}
      )
      assert_eq(res_status(saved), 200)
      assert_eq(res_status(post("/app/scores/#{score._key}/trash", {})), 403)
      assert_eq(res_status(get("/app/scores/#{score._key}/share")), 403)
      assert_eq(res_status(post(
        "/app/scores/#{score._key}/invitations",
        {"email": "x@example.com", "role": "write"}
      )), 403)
      assert_not(Score.find(score._key).trashed?)
    end

    test("the live room's ticket: for those who may edit, and no one else") do
      owner = share_user()
      writer = share_user()
      reader = share_user()
      stranger = share_user()
      score = Score.start(owner, Score.blank_source("Room"))
      assert_eq(res_status(get("/app/scores/#{score._key}/room_ticket")), 302)
      share_sign_in(stranger)
      refused = get("/app/scores/#{score._key}/room_ticket")
      assert_eq(res_status(refused), 403)
      assert_not(res_body(refused).contains("ticket"))
      assert_eq(res_status(get("/app/scores/no-such-score/room_ticket")), 404)
      ScoreShare.invite(score, reader.email, "read")
      share_sign_in(reader)
      assert_eq(res_status(get("/app/scores/#{score._key}/room_ticket")), 403)
      share = ScoreShare.invite(score, writer.email, "write")
      share_sign_in(writer)
      answer = get("/app/scores/#{score._key}/room_ticket")
      assert_eq(res_status(answer), 200)
      admitted = ScoreRoom.admit(res_json(answer)["ticket"], DateTime.utc.to_unix)
      assert_eq(admitted["score"], score._key)
      assert_eq(admitted["user"], writer._key)
      share.delete
      assert_eq(res_status(get("/app/scores/#{score._key}/room_ticket")), 403)
      share_sign_in(owner)
      assert_eq(res_status(get("/app/scores/#{score._key}/room_ticket")), 200)
      score.move_to_trash
      assert_eq(res_status(get("/app/scores/#{score._key}/room_ticket")), 404)
    end

    test("a copy made by someone it is shared with goes to their own library") do
      owner = share_user()
      reader = share_user()
      score = Score.start(owner, Score.blank_source("Theme"))
      ScoreShare.invite(score, reader.email, "read")
      share_sign_in(reader)
      post("/app/scores/#{score._key}/duplicate", {})
      assert_eq(Score.library(reader, "", "title").map(&{ |copy|
        copy.title
      }), ["Theme (copy)"])
      assert_eq(Score.library(owner, "", "title").length, 1)
    end

    test("inviting again changes the role; removing takes the score away") do
      owner = share_user()
      guest = share_user()
      score = Score.start(owner, Score.blank_source("Rondeau"))
      share_sign_in(owner)
      post(
        "/app/scores/#{score._key}/invitations",
        {"email": guest.email, "role": "read"}
      )
      post(
        "/app/scores/#{score._key}/invitations",
        {"email": guest.email, "role": "write"}
      )
      shares = ScoreShare.of(score)
      assert_eq(shares.length, 1)
      assert_eq(shares[0].role, "write")
      assert_contains(
        res_body(get("/app/scores/#{score._key}/share")),
        "action=\"/app/scores/#{score._key}/invitations/#{shares[0]._key}\""
      )
      request("DELETE", "/app/scores/#{score._key}/invitations/#{shares[0]._key}", {}, {})
      assert_eq(ScoreShare.of(score).length, 0)
      share_sign_in(guest)
      assert_eq(res_status(get("/app/scores/#{score._key}")), 403)
    end

    test("refuses the owner's own address, a wrong address, a wrong role, and writes nothing") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Solo"))
      share_sign_in(owner)
      own = post(
        "/app/scores/#{score._key}/invitations",
        {"email": owner.email, "role": "read"}
      )
      assert_eq(res_status(own), 422)
      assert_contains(res_body(own), "your own address")
      assert_eq(res_status(post(
        "/app/scores/#{score._key}/invitations",
        {"email": "not-an-address", "role": "read"}
      )), 422)
      assert_eq(res_status(post(
        "/app/scores/#{score._key}/invitations",
        {"email": "a@example.com", "role": "admin"}
      )), 422)
      assert_eq(ScoreShare.of(score).length, 0)
    end

    test("a share of another score is not removed through this one") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("A"))
      other = Score.start(owner, Score.blank_source("B"))
      share = ScoreShare.invite(other, "friend@example.com", "read")
      share_sign_in(owner)
      assert_eq(res_status(request("DELETE", "/app/scores/#{score._key}/invitations/#{share._key}", {}, {})), 404)
      assert_eq(ScoreShare.of(other).length, 1)
    end

    test("someone else cannot change who reads a score") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Mine alone"))
      share_sign_in(share_user())
      assert_eq(res_status(post("/app/scores/#{score._key}/share", {"visibility": "public"})), 403)
      assert_eq(res_status(post("/app/scores/#{score._key}/share/link", {})), 403)
      assert_eq(Score.find(score._key).visibility, "private")
      assert_eq(Score.find(score._key).share_token, score.share_token)
    end

    test("leaving goes with the account: what they shared and what was shared with them") do
      owner = share_user()
      friend = share_user()
      score = Score.start(owner, Score.blank_source("Farewell"))
      ScoreShare.invite(score, friend.email, "read")
      theirs = Score.start(friend, Score.blank_source("Theirs"))
      ScoreShare.invite(theirs, owner.email, "write")
      Score.delete_all_of(owner)
      assert_eq(ScoreShare.where({"owner_id": owner._key}).all.length, 0)
      assert_eq(ScoreShare.where({"email": owner.email}).all.length, 0)
    end

    test("Shared with you says who shared each score, and offers to remove it from the list") do
      owner = share_user()
      friend = share_user()
      score = Score.start(owner, Score.blank_source("Gift"))
      ScoreShare.invite(score, friend.email, "read")
      share_sign_in(friend)
      response = get("/app/scores")
      assert_no_n_plus_one(response)
      body = res_body(response)
      assert_contains(body, "Shared by #{owner.email}")
      assert_contains(body, "action=\"/app/scores/#{score._key}/leave\"")
      assert_contains(body, "Remove “Gift” from your list?")
      assert_eq(assigns()["shared"][0]["owner"], owner.email)
    end

    test("removing a shared score from one's list leaves the share, and the owner's score untouched") do
      owner = share_user()
      friend = share_user()
      other = share_user()
      score = Score.start(owner, Score.blank_source("Lent"))
      ScoreShare.invite(score, friend.email, "write")
      ScoreShare.invite(score, other.email, "read")
      before = Score.find(score._key)
      share_sign_in(friend)
      response = post("/app/scores/#{score._key}/leave", {})
      assert_eq(res_location(response), "/app/scores")
      assert_eq(ScoreShare.where({
        "score_id": score._key,
        "email": friend.email
      }).count, 0)
      assert_eq(ScoreShare.where({
        "score_id": score._key,
        "email": other.email
      }).count, 1)
      after = Score.find(score._key)
      assert_eq(after.source, before.source)
      assert_eq(after.revision, before.revision)
      assert_eq(after.user_id, owner._key)
      assert_not(after.trashed?)
      assert_eq(ScoreShare.shared_with(friend).length, 0)
      # Gone from their list, and no longer theirs to open.
      get("/app/scores")
      assert_eq(assigns()["shared"].length, 0)
      assert_eq(res_status(get("/app/scores/#{score._key}")), 403)
      assert_eq(res_status(post("/app/scores/#{score._key}/leave", {})), 403)
    end

    test("the owner cannot leave their own score, nor a stranger someone else's; nothing changes") do
      owner = share_user()
      friend = share_user()
      score = Score.start(owner, Score.blank_source("Mine"))
      ScoreShare.invite(score, friend.email, "read")
      share_sign_in(owner)
      refused = post("/app/scores/#{score._key}/leave", {})
      assert_eq(res_status(refused), 422)
      share_sign_in(share_user())
      assert_eq(res_status(post("/app/scores/#{score._key}/leave", {})), 403)
      assert_eq(ScoreShare.where({"score_id": score._key}).count, 1)
      assert_not(Score.find(score._key).trashed?)
      assert_eq(res_status(post("/app/scores/no-such-score/leave", {})), 404)
    end
  end

  describe("the day's invitations") do
    test("the 50th goes, the 51st is refused with nothing written; taking one back gives none back") do
      owner = share_settled_user()
      score = Score.start(owner, Score.blank_source("Chorus"))
      assert_eq(SCORE_INVITATIONS_PER_DAY, 50)
      now = DateTime.utc.to_unix
      sent = (0 ... SCORE_INVITATIONS_PER_DAY - 1).map do |_|
        now - 60
      end
      # One sent more than a day ago no longer counts.
      owner.invitations_sent = sent + [now - 86400 - 60]
      owner.update()
      assert_eq(ScoreShare.invitations_left(User.find(owner._key)), 1)
      share_sign_in(owner)
      last = post(
        "/app/scores/#{score._key}/invitations",
        {"email": "fiftieth@example.com", "role": "read"}
      )
      assert_eq(res_status(last), 302)
      assert_eq(ScoreShare.of(score).length, 1)
      assert_eq(User.find(owner._key).invitations_sent.length, SCORE_INVITATIONS_PER_DAY)
      # Taking it back does not give the invitation back.
      delete("/app/scores/#{score._key}/invitations/#{ScoreShare.of(score)[0]._key}")
      assert_eq(ScoreShare.of(score).length, 0)
      refused = post(
        "/app/scores/#{score._key}/invitations",
        {"email": "fifty-first@example.com", "role": "write"}
      )
      assert_eq(res_status(refused), 429)
      assert_contains(res_body(refused), "You have sent the 50 invitations a day allows: try again tomorrow.")
      assert_eq(ScoreShare.of(score).length, 0)
      assert_eq(ScoreShare.where({"email": "fifty-first@example.com"}).count, 0)
      assert_eq(User.find(owner._key).invitations_sent.length, SCORE_INVITATIONS_PER_DAY)
    end

    test("a refused invitation is not counted, and another person's day is their own") do
      owner = share_settled_user()
      score = Score.start(owner, Score.blank_source("Canon"))
      share_sign_in(owner)
      bad = post(
        "/app/scores/#{score._key}/invitations",
        {"email": "not an address", "role": "read"}
      )
      assert_eq(res_status(bad), 422)
      assert_eq(ScoreShare.invitations_left(User.find(owner._key)), SCORE_INVITATIONS_PER_DAY)
      assert_eq(ScoreShare.invitations_left(share_settled_user()), SCORE_INVITATIONS_PER_DAY)
    end

    test("a new account sends 10 a day (#687): the 11th is refused with nothing written or mailed") do
      assert_eq(SCORE_INVITATIONS_NEW_ACCOUNT_PER_DAY, 10)
      owner = share_user()
      assert_eq(ScoreShare.invitations_per_day(owner), SCORE_INVITATIONS_NEW_ACCOUNT_PER_DAY)
      # Confirmed six days ago: still new. Seven: settled. Never: new.
      owner.confirmed_at = DateTime.utc.to_unix - 6 * 86400
      assert_eq(ScoreShare.invitations_per_day(owner), SCORE_INVITATIONS_NEW_ACCOUNT_PER_DAY)
      owner.confirmed_at = DateTime.utc.to_unix - 7 * 86400
      assert_eq(ScoreShare.invitations_per_day(owner), SCORE_INVITATIONS_PER_DAY)
      owner.confirmed_at = nil
      assert_eq(ScoreShare.invitations_per_day(owner), SCORE_INVITATIONS_NEW_ACCOUNT_PER_DAY)

      owner = share_user()
      score = Score.start(owner, Score.blank_source("Spam chorus"))
      now = DateTime.utc.to_unix
      owner.invitations_sent = (0 ... SCORE_INVITATIONS_NEW_ACCOUNT_PER_DAY - 1).map do |_|
        now - 60
      end
      owner.update()
      assert_eq(ScoreShare.invitations_left(User.find(owner._key)), 1)
      share_sign_in(owner)
      tenth = post(
        "/app/scores/#{score._key}/invitations",
        {"email": "tenth-#{uuid_v4}@example.com", "role": "read"}
      )
      assert_eq(res_status(tenth), 302)
      stranger = "eleventh-#{uuid_v4}@example.com"
      refused = post(
        "/app/scores/#{score._key}/invitations",
        {"email": stranger, "role": "read"}
      )
      assert_eq(res_status(refused), 429)
      assert_contains(res_body(refused), "You have sent the 10 invitations a day allows: try again tomorrow.")
      assert_eq(ScoreShare.where({"email": stranger}).count, 0)
      assert_eq(User.find(owner._key).invitations_sent.length, SCORE_INVITATIONS_NEW_ACCOUNT_PER_DAY)
    end
  end

  describe("a new link, live (#542)") do
    test("the old link's room ticket opens nothing once the owner asks for a new one") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Moved on"))
      score.make_visible("link")
      old_token = score.share_token
      answer = get("/s/#{old_token}/room_ticket")
      assert_eq(res_status(answer), 200)
      old_ticket = res_json(answer)["ticket"]
      now = DateTime.utc.to_unix
      connect = {"type": "connect", "query": {"ticket": old_ticket}}
      assert_eq(ScoreRoom.on_event(connect, now)["join"], "score:#{score._key}:lobby")
      share_sign_in(owner)
      assert_eq(res_status(post("/app/scores/#{score._key}/share/link", {})), 302)
      fresh = Score.find(score._key)
      assert_ne(fresh.share_token, old_token)
      assert_contains(ScoreRoom.on_event(connect, now)["send"], "refused")
      clear_cookies()
      assert_eq(res_status(get("/s/#{old_token}/room_ticket")), 404)
      new_ticket = res_json(get("/s/#{fresh.share_token}/room_ticket"))["ticket"]
      joined = ScoreRoom.on_event(
        {"type": "connect", "query": {"ticket": new_ticket}},
        now
      )
      assert_eq(joined["join"], "score:#{score._key}:lobby")
    end

    test("made private, the link's tickets open nothing; its people still listen in the room") do
      owner = share_user()
      reader = share_user()
      score = Score.start(owner, Score.blank_source("Closed door"))
      score.make_visible("link")
      ScoreShare.invite(score, reader.email, "read")
      guest_ticket = res_json(get("/s/#{score.share_token}/room_ticket"))["ticket"]
      share_sign_in(reader)
      reader_ticket = res_json(get("/s/#{score.share_token}/room_ticket"))["ticket"]
      share_sign_in(owner)
      post("/app/scores/#{score._key}/share", {"visibility": "private"})
      assert_eq(Score.find(score._key).visibility, "private")
      now = DateTime.utc.to_unix
      assert_contains(ScoreRoom.on_event(
        {"type": "connect", "query": {"ticket": guest_ticket}},
        now
      )["send"], "refused")
      inside = ScoreRoom.on_event(
        {"type": "connect", "query": {"ticket": reader_ticket}},
        now
      )
      assert_eq(inside["join"], "score:#{score._key}")
    end
  end

  describe("a score in the trash (#542)") do
    test("those it is shared with neither save, keep, ask the AI, read its versions nor copy it") do
      owner = share_user()
      writer = share_user()
      score = Score.start(owner, Score.blank_source("Binned"))
      ScoreShare.invite(score, writer.email, "write")
      version = ScoreVersion.keep(score, score.source, "manual", owner._key)
      score.move_to_trash
      versions_before = ScoreVersion.history(score).length
      share_sign_in(writer)
      saved = put(
        "/app/scores/#{score._key}",
        {"source": "\\header { title = \"Binned\" }\n{ c'1 }", "revision": score.revision}
      )
      assert_eq(res_status(saved), 403)
      assert_eq(res_json(saved)["error"], "you may no longer change this score")
      stored = Score.find(score._key)
      assert_contains(stored.source, "r1")
      assert_eq(stored.revision, score.revision)
      assert_eq(res_status(post("/app/scores/#{score._key}/versions", {})), 403)
      assert_eq(ScoreVersion.history(score).length, versions_before)
      asked = post("/app/scores/#{score._key}/suggestions", {"action": "chords"})
      assert_eq(res_status(asked), 403)
      assert_eq(ScoreSuggestion.where({"score_id": score._key}).count, 0)
      assert_eq(res_status(get("/app/scores/#{score._key}/versions")), 404)
      assert_eq(res_status(get("/app/scores/#{score._key}/versions/#{version._key}")), 404)
      assert_eq(res_status(post("/app/scores/#{score._key}/versions/#{version._key}/restore", {})), 404)
      assert_eq(res_status(post("/app/scores/#{score._key}/versions/#{version._key}/copy", {})), 404)
      assert_eq(res_status(post("/app/scores/#{score._key}/duplicate", {})), 404)
      assert_eq(res_status(post("/app/scores/#{score._key}/rename", {"title": "Mine now"})), 404)
      assert_eq(res_status(get("/app/scores/#{score._key}/preview.svg")), 404)
      assert_eq(Score.library(writer, "", "title").length, 0, "no copy made")
      assert_eq(Score.find(score._key).title, "Binned")
      assert_eq(Score.find(score._key).source, stored.source)
    end

    test("its owner neither renames, restores a version nor shares it; they restore it, then all works again") do
      owner = share_user()
      score = Score.start(owner, Score.blank_source("Paused"))
      version = ScoreVersion.keep(score, "\\header { title = \"Older\" }\n{ d'1 }", "manual", owner._key)
      score.move_to_trash
      share_sign_in(owner)
      assert_eq(res_status(post("/app/scores/#{score._key}/rename", {"title": "Renamed"})), 404)
      assert_eq(res_status(post("/app/scores/#{score._key}/versions/#{version._key}/restore", {})), 404)
      assert_eq(res_status(put(
        "/app/scores/#{score._key}",
        {"source": "{ e'1 }", "revision": score.revision}
      )), 403)
      assert_eq(res_status(post("/app/scores/#{score._key}/share/link", {})), 404)
      assert_eq(res_status(post("/app/scores/#{score._key}/share", {"visibility": "public"})), 404)
      stored = Score.find(score._key)
      assert_eq(stored.title, "Paused")
      assert_contains(stored.source, "r1")
      assert_eq(stored.visibility, "private")
      assert_eq(stored.share_token, score.share_token)
      # Still theirs to look at in the trash, and to bring back.
      assert_eq(res_status(get("/app/scores/#{score._key}/preview.svg")), 200)
      assert_eq(res_location(get("/app/scores/#{score._key}")), "/app/trash")
      assert_eq(res_status(post("/app/scores/#{score._key}/restore", {})), 302)
      assert_not(Score.find(score._key).trashed?)
      assert_eq(res_status(post("/app/scores/#{score._key}/rename", {"title": "Renamed"})), 302)
      assert_eq(Score.find(score._key).title, "Renamed")
    end
  end
end
