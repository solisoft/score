# A saved revision, conflict snapshot, refusal or rate limit.
struct ScoreSaveResult
  outcome: String
  revision: Int
  title: String?
  updated_at: Int?
  error: String?
  source: String?
  saved_by: String?
  threads: Array = []
end
