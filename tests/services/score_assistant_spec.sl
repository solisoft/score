# The editor's AI assistant: what it asks for each action, how it reads the
# answer, and the suggestions kept per person, on their own AI key (#396).

const MELODY = "\\header { title = \"Tune\" }\n{ c'4 d' e' f' | g'1 }"
const ASSISTANT_HEARD = "tempo found 120, metre found 4/4\nNOTES\n0.00 0.45 C5 80"

# Someone with a key of their own unless `keyless`.
def assistant_user(keyless = false)
  user = User.new()
  user.email = "assistant-#{uuid_v4}@example.com"
  user.set_password("correct horse battery")
  user.confirmed_at = DateTime.utc.to_unix
  user.save
  user.keep_ai_key("openai", "gpt-5", "sk-own-key-5555") unless keyless
  User.find(user._key)
end

describe("ScoreAssistant") do
  describe("the question") do
    test("carries the score, the task of the action, and the request") do
      turns = ScoreAssistant.turns("  #{MELODY}  ", "chords", "jazz, please")
      assert_eq(turns.length, 1)
      text = turns[0]["text"]
      assert_contains(text, "```lilypond\n#{MELODY}\n```")
      assert_contains(text, "Add chord symbols to the melody")
      assert_contains(text, "c'4^\"Am7\" (the editor reads them")
      assert_contains(text, "Do not change any note.")
      assert_contains(text, "The request: jazz, please")
      assert_contains(text, "voices with << { … } \\\\ { … } >>")
      assert_not(text.includes?("{TASK}"), "every placeholder filled")
    end

    test("has a task for each action, and no request line without one") do
      assert_eq(ScoreAssistant.actions, [
        "chords",
        "harmonize",
        "improve",
        "audio",
        "ask"
      ])
      assert_contains(ScoreAssistant.turns(MELODY, "harmonize", "")[0]["text"], "\\new PianoStaff")
      assert_contains(ScoreAssistant.turns(MELODY, "improve", nil)[0]["text"], "bar number")
      assert_not(ScoreAssistant.turns(MELODY, "improve", "  ")[0]["text"].includes?("The request:"))
    end
  end

  describe("an audio import to correct") do
    test("carries what was heard, between the task and the request") do
      text = ScoreAssistant.turns(MELODY, "audio", "in three", ASSISTANT_HEARD)[0]["text"]
      assert_contains(text, "from a recording")
      assert_contains(text, "every \\transposition")
      # Instruments named in the request (#1242): a staff for each.
      assert_contains(text, "unless the request names the instruments: then write a staff for each")
      # A slow song read in eighths, a tune taken from a pad, an empty drum staff (#1244).
      assert_contains(text, "change only every two bars or slower all along, the beat found is an eighth")
      assert_contains(text, "never the notes a pad or a keyboard holds or repeats under it")
      assert_contains(text, "\\new DrumStaff \\drummode staff (bd, sn, hh, hho, cymc) written from the drum strikes")
      assert_contains(text, "Never fill a staff with rests alone")
      # The voice heard apart (#1245): its notes are the tune.
      assert_contains(
        text,
        "marked \"voice\" were heard in the singer's voice, separated from the band: they are the tune"
      )
      assert_contains(text, "doubled attacks included):\n#{ASSISTANT_HEARD}\nThe request: in three\n")
      assert_not(text.includes?("{HEARD}"), "every placeholder filled")
    end

    test("goes without the list when there is none, and no other action carries one") do
      alone = ScoreAssistant.turns(MELODY, "audio", "", "  ")[0]["text"]
      assert_not(alone.includes?("What the machine heard"))
      assert_not(alone.includes?("{HEARD}"))
      assert_not(ScoreAssistant.turns(MELODY, "improve", "", ASSISTANT_HEARD)[0]["text"].includes?("C5 80"))
    end
  end

  describe("the answer") do
    test("is the explanation before the fence, and the score in the last lilypond block") do
      text = "I added a ii–V–I.\n\n```lilypond\n{ c'4 }\n```\nThen:\n```lilypond\n{ d'4 e' }\n```\n"
      parsed = ScoreAssistant.parsed({"text": text})
      assert_eq(parsed["explanation"], "I added a ii–V–I.")
      assert_eq(parsed["source"], "{ d'4 e' }")
      assert_eq(parsed["raw"], text)
      assert_eq(ScoreAssistant.parsed({"text": "Done.\n```ly\n{ f'4 }\n```"})["source"], "{ f'4 }")
    end

    test("being written: the score is what follows its last lilypond fence, nothing before one") do
      assert_eq(ScoreAssistant.draft_of(""), "")
      assert_eq(ScoreAssistant.draft_of("I will write a fugue in C minor."), "")
      half = "A fugue.\n\n```lilypond\n\\relative c' {\n  c4 d e f |"
      assert_eq(ScoreAssistant.draft_of(half), "\\relative c' {\n  c4 d e f |")
      whole = "Two tries.\n```lilypond\n{ c'1 }\n```\nThen:\n```lilypond\n{ d'1 }\n```\nDone."
      assert_eq(ScoreAssistant.draft_of(whole), "{ d'1 }")
    end

    test("names an answer without a score, and passes an error on") do
      no_score = "The AI answered without a score. Try again, or ask differently."
      assert_eq(ScoreAssistant.parsed({"text": "Just words."})["error"], no_score)
      assert_eq(ScoreAssistant.parsed({"text": "```python\nprint(1)\n```"})["error"], no_score)
      assert_eq(ScoreAssistant.parsed({"text": "```lilypond\n   \n```"})["error"], no_score)
      assert_eq(ScoreAssistant.parsed({"error": "busy"}), {"error": "busy"})
    end
  end
end

describe("ScoreSuggestion") do
  test("starts working on a score, counted against the day's questions, in a job") do
    user = assistant_user()
    score = Score.start(user, MELODY)
    assert_eq(ScoreSuggestion.left_today(user), SCORE_SUGGESTIONS_OWN_PER_DAY)
    suggestion = ScoreSuggestion.start(user, score, "chords", "  jazz ", MELODY)
    stored = ScoreSuggestion.find(suggestion._key)
    assert_eq(stored.state, "working")
    assert_eq(stored.request, "jazz")
    assert_eq(stored.original, MELODY)
    assert_eq(stored.score_id, score._key)
    assert(stored.owned_by?(user))
    assert_not(stored.owned_by?(assistant_user()))
    assert_not(stored.owned_by?(nil))
    assert_eq(ScoreSuggestion.left_today(user), SCORE_SUGGESTIONS_OWN_PER_DAY - 1)
    assert_eq(Score.find(score._key).source, MELODY, "the score itself unchanged")
  end

  test("what was heard is kept for an audio import alone, and dropped once there is an answer") do
    user = assistant_user()
    score = Score.start(user, MELODY)
    audio = ScoreSuggestion.start(user, score, "audio", "", MELODY, " 0.00 0.45 C5 80 ")
    assert_eq(ScoreSuggestion.find(audio._key).heard, "0.00 0.45 C5 80")
    other = ScoreSuggestion.start(user, score, "improve", "", MELODY, "0.00 0.45 C5 80")
    assert_null(ScoreSuggestion.find(other._key).heard)
    stopped = ScoreSuggestion.find(audio._key)
    stopped.created_at = DateTime.utc.to_unix - SCORE_AI_STUCK_SECONDS - 10
    stopped.save
    ScoreSuggestion.expire_stuck
    stored = ScoreSuggestion.find(audio._key)
    assert_eq(stored.state, "failed")
    assert_null(stored.heard)
  end

  test("what was heard is dropped when the answer is an error too") do
    user = assistant_user(true)
    suggestion = ScoreSuggestion.create({
      "user_id": user._key,
      "score_id": "s",
      "action": "audio",
      "state": "working",
      "original": "{ c'4 }",
      "heard": "0.00 0.45 C5 80",
      "created_at": DateTime.utc.to_unix
    })
    ScoreSuggestionJob.perform({"suggestion_id": suggestion._key})
    stored = ScoreSuggestion.find(suggestion._key)
    assert_eq(stored.state, "failed")
    assert_null(stored.heard)
  end

  test("one's own key asks, on any account; without one, refused, nothing kept or queued") do
    user = assistant_user()
    score = Score.start(user, MELODY)
    jobs_before = Job.list().length
    assert_not_null(ScoreSuggestion.start(user, score, "chords", "", MELODY)._key)
    keyless = assistant_user(true)
    mine = Score.start(keyless, MELODY)
    assert_eq(ScoreSuggestion.start(keyless, mine, "chords", "", MELODY), "no_key")
    assert_eq(ScoreSuggestion.where({"user_id": keyless._key}).count, 0)
    assert_eq(Job.list().length, jobs_before + 1)
  end

  test("a suggestion queued for someone whose key is gone fails, with no one asked") do
    user = assistant_user(true)
    suggestion = ScoreSuggestion.create({
      "user_id": user._key,
      "score_id": "s",
      "action": "chords",
      "state": "working",
      "original": "{ c'4 }",
      "created_at": DateTime.utc.to_unix
    })
    ScoreSuggestionJob.perform({"suggestion_id": suggestion._key})
    stored = ScoreSuggestion.find(suggestion._key)
    assert_eq(stored.state, "failed")
    assert_eq(stored.error, AI_NO_KEY)
  end

  test("none left once the day's are used, counted per person") do
    other = assistant_user()
    rows = (0 ... SCORE_SUGGESTIONS_OWN_PER_DAY).map do |_|
      {
        "user_id": other._key,
        "score_id": "s",
        "action": "improve",
        "state": "done",
        "created_at": DateTime.utc.to_unix
      }
    end
    ScoreSuggestion.create_many(rows)
    assert_eq(ScoreSuggestion.left_today(other), 0)
    assert_eq(ScoreSuggestion.left_today(assistant_user()), SCORE_SUGGESTIONS_OWN_PER_DAY)
  end

  test("one written for the last slot after the check, by another request: this one is taken back") do
    user = assistant_user()
    score = Score.start(user, MELODY)
    rows = (0 ... SCORE_SUGGESTIONS_OWN_PER_DAY - 1).map do |_|
      {
        "user_id": user._key,
        "score_id": score._key,
        "action": "improve",
        "state": "done",
        "created_at": DateTime.utc.to_unix
      }
    end
    ScoreSuggestion.create_many(rows)
    assert_null(ScoreSuggestion.refusal(user), "the check passes: one left")
    # The other request writes its suggestion in between.
    ScoreSuggestion.create({
      "user_id": user._key,
      "score_id": score._key,
      "action": "chords",
      "state": "working",
      "created_at": DateTime.utc.to_unix
    })
    assert_eq(ScoreSuggestion.start(user, score, "chords", "", MELODY), "used_up")
    assert_eq(ScoreSuggestion.where({"user_id": user._key}).count, SCORE_SUGGESTIONS_OWN_PER_DAY)
    assert_eq(ScoreSuggestion.refusal(user), "used_up")
  end

  test("a suggestion already finished is not asked again") do
    user = assistant_user()
    suggestion = ScoreSuggestion.create({
      "user_id": user._key,
      "score_id": "s",
      "action": "chords",
      "state": "done",
      "source": "{ c4 }",
      "created_at": DateTime.utc.to_unix
    })
    ScoreSuggestionJob.perform({"suggestion_id": suggestion._key})
    assert_eq(ScoreSuggestion.find(suggestion._key).source, "{ c4 }")
  end

  test("ends failed, not stuck, when its work breaks") do
    suggestion = ScoreSuggestion.create({
      "user_id": "no-such-user",
      "score_id": "s",
      "action": "chords",
      "state": "working",
      "original": "{ c'4 }",
      "created_at": DateTime.utc.to_unix
    })
    ScoreSuggestionJob.perform({"suggestion_id": suggestion._key})
    stored = ScoreSuggestion.find(suggestion._key)
    assert_eq(stored.state, "failed")
    assert_eq(stored.error, "Something went wrong while asking the AI. Try again.")
  end

  test("finds the last question asked of a score, that person's only (#975)") do
    user = assistant_user()
    other = assistant_user()
    score = Score.start(user, "{ c'1 }")
    elsewhere = Score.start(user, "{ d'1 }")
    assert_null(ScoreSuggestion.last_of(user, score), "none asked yet")
    assert_null(ScoreSuggestion.last_of(nil, score))
    now = DateTime.utc.to_unix
    older = {
      "user_id": user._key,
      "score_id": score._key,
      "action": "chords",
      "state": "done",
      "created_at": now - 600
    }
    ScoreSuggestion.create(older)
    newest = ScoreSuggestion.create({
      "user_id": user._key,
      "score_id": score._key,
      "action": "ask",
      "request": "write a fugue",
      "state": "done",
      "created_at": now - 60
    })
    ScoreSuggestion.create({
      "user_id": other._key,
      "score_id": score._key,
      "action": "ask",
      "state": "done",
      "created_at": now
    })
    ScoreSuggestion.create({
      "user_id": user._key,
      "score_id": elsewhere._key,
      "action": "ask",
      "state": "done",
      "created_at": now
    })
    assert_eq(
      ScoreSuggestion.last_of(user, score),
      {
        "id": newest._key,
        "action": "ask",
        "request": "write a fugue",
        "asked_at": now - 60
      }
    )
    assert_null(ScoreSuggestion.last_of(assistant_user(), score), "someone else asked nothing here")
  end

  test("refuses an action or a state it does not know") do
    assert_null(ScoreSuggestion.create({
      "user_id": "u",
      "score_id": "s",
      "action": "compose",
      "state": "working"
    })._key)
    assert_null(ScoreSuggestion.create({
      "user_id": "u",
      "score_id": "s",
      "action": "chords",
      "state": "lost"
    })._key)
  end
end
