# What an account may keep (#393, #684, #1097): the audio tracks a score
# records on, the room its takes take, the people a score is shared with,
# the scores it keeps. Each limit is a number, or nil for none. The site is
# free (#699): these are everyone's, read here and nowhere else, so a limit
# changes in one place.
#
# The AI is not limited here: it runs on a person's own key only (#396,
# AiClient), and its day (ScoreReading / ScoreSuggestion, 200 each) guards
# against a runaway loop, the provider's bill being theirs.
const LIMITS_MEGABYTE = 1000000

class Limits
  # Every account's limits: every audio track (SCORE_TAKE_TRACKS) and 2 GB
  # of takes, anyone a score is shared with, 10,000 scores — far past any
  # library, so that none fills the database (#684).
  static def today
    {
      "take_tracks": SCORE_TAKE_TRACKS,
      "take_bytes": 2000 * LIMITS_MEGABYTE,
      "people_per_score": nil,
      "scores": 10000
    }
  end

  # `bytes` as "50 MB" or "2 GB".
  static def size_text(bytes)
    return "#{bytes / (1000 * LIMITS_MEGABYTE)} GB" if bytes >= 1000 * LIMITS_MEGABYTE

    "#{bytes / LIMITS_MEGABYTE} MB"
  end
end
