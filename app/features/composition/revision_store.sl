module Composition

  # Called only after checking source and title lengths. A late conflict
  # must return the winning revision, just like one seen before the write.
  interface RevisionStore
    def commit(score, source: String, base_revision: Int, author) -> ScoreSaveResult
    def conflict(score, source: String, author) -> ScoreSaveResult
  end
end
