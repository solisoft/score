# What an account may keep (Limits, #1097): the same for everyone, the site
# being free (#699) — every audio track and 2 GB of takes, anyone a score is
# shared with, 10,000 scores — each guard held at its boundary. And the AI
# day on one's own key (#396), which is not a limit of Limits but guards the
# same way.

def limits_user
  user = User.new()
  user.email = "limits-#{uuid_v4}@example.com"
  user.set_password("correct horse battery")
  user.confirmed_at = DateTime.utc.to_unix
  user.save
  User.find(user._key)
end

# `count` photo readings of `user`'s, made in the last day.
def limits_readings(user, count)
  rows = (0 ... count).map do |_|
    {
      "user_id": user._key,
      "state": "done",
      "created_at": DateTime.utc.to_unix - 60
    }
  end
  ScoreReading.create_many(rows) if count > 0
end

def limits_suggestions(user, score, count)
  rows = (0 ... count).map do |_|
    {
      "user_id": user._key,
      "score_id": score._key,
      "action": "chords",
      "state": "done",
      "created_at": DateTime.utc.to_unix - 60
    }
  end
  ScoreSuggestion.create_many(rows) if count > 0
end

# A take of `bytes` that `user` recorded on `score`'s `track` (no sound:
# what counts is its size).
def limits_take(score, user, track, bytes)
  ScoreTake.create({
    "score_id": score._key,
    "user_id": user._key,
    "track": track,
    "name": "Audio #{track}",
    "size": bytes,
    "created_at": DateTime.utc.to_unix
  })
end

describe("Limits") do
  test("today's: every audio track and 2 GB of takes, anyone, 10,000 scores; no plan named") do
    assert_eq(
      Limits.today,
      {
        "take_tracks": SCORE_TAKE_TRACKS,
        "take_bytes": 2000 * LIMITS_MEGABYTE,
        "people_per_score": nil,
        "scores": 10000
      }
    )
    assert_eq(SCORE_TAKE_TRACKS, 4)
    ["plan", "upgrade", "own_key_ai"].each do |gone|
      assert_not(Limits.today.keys().includes?(gone), gone)
    end
  end

  test("a size in words: MB below a gigabyte, GB from it") do
    assert_eq(Limits.size_text(50 * LIMITS_MEGABYTE), "50 MB")
    assert_eq(Limits.size_text(999 * LIMITS_MEGABYTE), "999 MB")
    assert_eq(Limits.size_text(1000 * LIMITS_MEGABYTE), "1 GB")
    assert_eq(Limits.size_text(2000 * LIMITS_MEGABYTE), "2 GB")
  end

  describe("audio takes") do
    test("every track records, past the 50 MB a free plan once kept") do
      user = limits_user()
      score = Score.start(user, Score.blank_source("Tracks"))
      limits_take(score, user, 1, 60000000)
      (1 ... SCORE_TAKE_TRACKS + 1).each do |track|
        assert_null(ScoreTake.limit_refusal(score, user, track, 8000000), "track #{track}")
      end
      refused = ScoreTake.limit_refusal(score, user, SCORE_TAKE_TRACKS + 1, 1000)
      assert_eq(refused, {"error": "Choose an audio track from 1 to 4."})
    end

    test("an account keeps 2 GB of takes at most, to the byte, with no way to Pricing (#543)") do
      user = limits_user()
      score = Score.start(user, Score.blank_source("Too much"))
      room = Limits.today["take_bytes"]
      limits_take(score, user, 1, room - 8000000)
      assert_null(ScoreTake.limit_refusal(score, user, 2, 8000000), "up to the limit")
      refused = ScoreTake.limit_refusal(score, user, 2, 8000001)
      assert_eq(refused, {"error": "Your takes would pass the 2 GB an account keeps: delete some first."})
      # The take it replaces does not count.
      assert_null(ScoreTake.limit_refusal(score, user, 1, room))
    end

    test("counts every score of the recorder's, and no one else's takes") do
      user = limits_user()
      first = Score.start(user, Score.blank_source("One"))
      limits_take(first, user, 1, 1500000000)
      second = Score.start(user, Score.blank_source("Two"))
      assert_eq(ScoreTake.bytes_of(user), 1500000000)
      assert_null(ScoreTake.limit_refusal(second, user, 1, 500000000))
      assert_not_null(ScoreTake.limit_refusal(second, user, 1, 500000001))
      other = limits_user()
      assert_eq(ScoreTake.bytes_of(other), 0)
      assert_eq(ScoreTake.replaced_bytes(first, other, 1), 0)
      assert_null(ScoreTake.limit_refusal(first, other, 2, 500000001), "their own room, not the owner's")
    end
  end

  describe("people a score is shared with") do
    test("anyone: a sixth person is invited, nothing refused") do
      owner = limits_user()
      score = Score.start(owner, Score.blank_source("Everyone"))
      (0 ... 6).each do |n|
        assert_not_null(ScoreShare.invite_by(owner, score, "all#{n}-#{uuid_v4}@example.com", "read")._key)
      end
      assert_eq(ScoreShare.of(score).length, 6)
      assert_null(ScoreShare.limit_refusal(score, "seventh@example.com"))
    end
  end

  describe("scores") do
    test("an account far from 10,000 scores has room") do
      user = limits_user()
      Score.start(user, Score.blank_source("One"))
      assert_eq(Score.room_refusal(user._key), true)
      assert_eq(Score.room_refusal("no-such-account"), true)
    end
  end

  describe("the AI day, on one's own key") do
    test("the 200th photo is read, the 201st refused") do
      user = limits_user()
      user.keep_ai_key("mistral", "pixtral-large-latest", "sk-mistral-2222")
      user = User.find(user._key)
      limits_readings(user, SCORE_READINGS_OWN_PER_DAY - 1)
      assert_null(ScoreReading.refusal(user))
      assert_eq(ScoreReading.left_today(user), 1)
      limits_readings(user, 1)
      assert_eq(ScoreReading.refusal(user), "used_up")
      assert_eq(ScoreReading.left_today(user), 0)
    end

    test("the same day for questions to the assistant") do
      user = limits_user()
      user.keep_ai_key("mistral", "mistral-medium-latest", "sk-mistral-3333")
      user = User.find(user._key)
      score = Score.start(user, Score.blank_source("Questions"))
      assert_eq(SCORE_SUGGESTIONS_OWN_PER_DAY, 200)
      limits_suggestions(user, score, SCORE_SUGGESTIONS_OWN_PER_DAY - 1)
      assert_null(ScoreSuggestion.refusal(user))
      limits_suggestions(user, score, 1)
      assert_eq(ScoreSuggestion.refusal(user), "used_up")
      assert_eq(ScoreSuggestion.left_today(user), 0)
    end

    test("without a key of one's own: refused, whatever is left of the day") do
      user = limits_user()
      assert_eq(ScoreReading.refusal(user), "no_key")
      assert_eq(ScoreSuggestion.refusal(user), "no_key")
      assert_eq(ScoreReading.left_today(user), SCORE_READINGS_OWN_PER_DAY)
    end
  end
end
