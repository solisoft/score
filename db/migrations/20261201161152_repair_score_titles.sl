# Migration: repair_score_titles — the titles kept for the library, the
# lists and the versions, read again from each source's \header (#468). The
# title was read from the first `title =` in the header, `subtitle =`
# included: a header the editor wrote with its subtitle first named the
# score after its subtitle ("Scherzo" for "Tonnerre et Éclairs"). Only the
# titles that disagree with their source are written; times and revisions
# are left as they were. Run again, it finds nothing to change.

def up(db)
  Score.repair_titles
end

# Nothing to undo: the wrong titles were never the sources' own, and the
# next save of each score would have set the same title.
def down(db)
  nil
end
