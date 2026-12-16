# The revision check and the update share one SoliDB statement. Only the
# winning writer updates its in-memory score for the room and notifications.
class SoliDbRevisionStore implements Composition::RevisionStore
  def commit(score, source: String, base_revision: Int, author) -> ScoreSaveResult
    ScoreVersion.keep_if_due(score)
    unless @_write_over(score, source, base_revision, author&._key)
      score.reload
      return this.conflict(score, source, author)
    end

    ScoreSaveResult.new("saved", score.revision, title: score.title, updated_at: score.updated_at)
  end

  # A revision conflict: `source` kept as a "conflict" version by `author`, and the
  # score as it stands in the answer, with who saved it last ("saved_by":
  # nil when it was `author`, from another window, or nobody is known).
  # Not kept past SCORE_CONFLICTS_PER_HOUR of the score's in the last hour
  # (#684): the editor keeps the text in the browser too, and merges it.
  def conflict(score, source: String, author) -> ScoreSaveResult
    unless source.blank? || ScoreVersion.conflicts_full?(score)
      ScoreVersion.keep(score, source, "conflict", author&._key)
    end
    ScoreSaveResult.new(
      "conflict",
      score.revision,
      source: score.source,
      title: score.title,
      saved_by: score.saved_by_name(author)
    )
  end

  private

  # `source` written over `base_revision` by the user whose key is
  # `saved_by`, in one statement, which matches only while the score is
  # still at that revision: false when another save got there first. It
  # sets what `stamp` would, to the same values. The statement answers the
  # key alone, not the score — its whole source — back again (#689).
  def _write_over(score, source, base_revision, saved_by)
    title = Score.title_in(source) ?? score.title ?? SCORE_UNTITLED
    composer = Score.composer_in(source).to_s
    now = DateTime.utc.to_unix
    next_revision = base_revision + 1
    visibility = score.visibility ?? "private"
    share_token = score.share_token ?? Score.new_token
    created_at = score.created_at ?? now
    score_key = score._key
    written = @sdbql{
      FOR s IN scores
      FILTER s._key == #{score_key} AND s.revision == #{base_revision}
      UPDATE s WITH {
        source: #{source},
        title: #{title},
        composer: #{composer},
        saved_by: #{saved_by},
        updated_at: #{now},
        created_at: #{created_at},
        revision: #{next_revision},
        visibility: #{visibility},
        share_token: #{share_token}
      } IN scores
      RETURN NEW._key
    }
    throw "The save could not be written: #{written}" if type(written) == "string"
    return false if written.length == 0

    score.source = source
    score.title = title
    score.composer = composer
    score.saved_by = saved_by
    score.updated_at = now
    score.created_at = created_at
    score.revision = next_revision
    score.visibility = visibility
    score.share_token = share_token
    true
  end
end
