# What the admin section (/admin, #399) shows: the figures of the site's
# accounts, the list of customers and one customer's whole picture. Reads
# only: what an admin may change on an account is the User model's
# (unlock, confirm_email).
#
# An account's sign-up date is SoliDB's own `_created_at` (an ISO string,
# set on every document): accounts made before #399 have it too.
const ADMIN_PAGE_SIZE = 50
const ADMIN_DAY = 86400
const ADMIN_WEEKS = 12
# The lists' filters, each to the condition it adds.
const ADMIN_FILTERS = {"unconfirmed": "doc.confirmed_at == null", "admins": "doc.role == 'admin'"}

class AdminReport
  # --- The dashboard ----------------------------------------------------------

  # The figures at `now` (unix seconds): accounts, confirmed, new in 7 and
  # 30 days, the scores out of the trash. The counts are read together, in
  # one round-trip (#689).
  static def figures(now)
    accounts = 0
    confirmed = 0
    new_week = 0
    new_month = 0
    scores = 0
    grouped(fn() {
      accounts = User.count
      confirmed = User.where("doc.confirmed_at != null").count
      new_week = AdminReport.signed_up_since(now - 7 * ADMIN_DAY).count
      new_month = AdminReport.signed_up_since(now - 30 * ADMIN_DAY).count
      scores = Score.where("doc.trashed_at == null").count
    })
    {
      "accounts": accounts,
      "confirmed": confirmed,
      "new_week": new_week,
      "new_month": new_month,
      "scores": scores
    }
  end

  # The accounts made since `since` (unix seconds).
  static def signed_up_since(since)
    User.where("doc._created_at >= @since", {"since": AdminReport.iso(since)})
  end

  # The sign-ups of the last ADMIN_WEEKS weeks before `now`, the oldest
  # first: [{"from" (unix seconds), "count"}].
  static def weekly_signups(now)
    first = now - ADMIN_WEEKS * 7 * ADMIN_DAY
    stamps = AdminReport.signed_up_since(first).select("_created_at").all.map do |row|
      DateTime.parse(row._created_at.to_s).to_unix
    end
    AdminReport.weeks(stamps, now)
  end

  # `stamps` (unix seconds) counted by week, the ADMIN_WEEKS before `now`.
  static def weeks(stamps, now)
    first = now - ADMIN_WEEKS * 7 * ADMIN_DAY
    (0 ... ADMIN_WEEKS).map do |week|
      week_start = first + week * 7 * ADMIN_DAY
      week_end = week_start + 7 * ADMIN_DAY
      {"from": week_start, "count": stamps.filter do |stamp|
        stamp >= week_start && stamp < week_end
      end.length}
    end
  end

  # The `count` accounts made last.
  static def newest(count)
    AdminReport.listed(User.where("doc._key != null")).order("_created_at", "desc").limit(count).all
  end

  # --- The customers ----------------------------------------------------------

  # Page `page` (from 1) of the accounts matching `query` (in the address
  # or the name) and `filter` (a key of ADMIN_FILTERS, or none), the newest
  # first: {"users", "more"}.
  static def customers(query, filter, page)
    builder = AdminReport.search(query, filter)
    first = (Score.page_number(page) - 1) * ADMIN_PAGE_SIZE
    rows = AdminReport.listed(builder).order("_created_at", "desc").offset(first).limit(ADMIN_PAGE_SIZE + 1).all
    more = rows.length > ADMIN_PAGE_SIZE
    {"users": more ? rows.slice(0, ADMIN_PAGE_SIZE) : rows, "more": more}
  end

  # The query for the accounts matching `query` and `filter`.
  static def search(query, filter)
    needle = query.to_s.trim.downcase
    condition = "doc._key != null"
    binds = {}
    unless needle.blank?
      condition = condition + " AND (CONTAINS(LOWER(doc.email), @needle)"
      condition = condition + " OR (doc.name != null AND CONTAINS(LOWER(doc.name), @needle)))"
      binds["needle"] = needle
    end
    condition = condition + " AND " + ADMIN_FILTERS[filter.to_s] unless ADMIN_FILTERS[filter.to_s].nil?
    User.where(condition, binds)
  end

  # What a list shows of an account, without its secrets.
  static def listed(query)
    query.select("email", "name", "role", "confirmed_at", "_created_at")
  end

  # Each of `users`' keys to how many scores they have out of the trash:
  # counted by the database, a row a person, not a row a score (#689).
  static def score_counts(users)
    keys = users.map do |user|
      user._key
    end
    return {} if keys.length == 0

    counts = {}
    rows = Score.where("doc.user_id IN @keys AND doc.trashed_at == null", {"keys": keys}).group_by("user_id").all
    rows.each do |row|
      counts[row["user_id"]] = row["n"]
    end
    counts
  end

  # One customer's picture: how many scores they have out of the trash
  # (the list itself is `customer_scores`), the bytes of their audio
  # takes.
  static def customer(user)
    kept = Score.where("doc.user_id == @user AND doc.trashed_at == null", {"user": user._key})
    {"score_count": kept.count, "take_bytes": ScoreTake.bytes_of(user)}
  end

  # Page `page` (from 1) of the scores `user` owns, in the trash or not, the
  # latest changed first (#626): each as a list shows it, without its
  # source, with how many people it is shared with and how many versions
  # it keeps — {"scores", "shares", "versions", "more"}, the counts by the
  # score's key. Two round-trips however many there are: the page, then
  # its two counts together.
  static def customer_scores(user, page)
    first = (Score.page_number(page) - 1) * ADMIN_PAGE_SIZE
    rows = Score.where("doc.user_id == @user", {"user": user._key}).select(
      "title",
      "composer",
      "user_id",
      "updated_at",
      "created_at",
      "trashed_at",
      "visibility"
    ).order("updated_at", "desc").offset(first).limit(ADMIN_PAGE_SIZE + 1).all
    more = rows.length > ADMIN_PAGE_SIZE
    scores = more ? rows.slice(0, ADMIN_PAGE_SIZE) : rows
    keys = scores.map(&:_key)
    share_rows = []
    version_rows = []
    if keys.length > 0
      grouped(fn() {
        share_rows = ScoreShare.where("doc.score_id IN @keys", {"keys": keys}).group_by("score_id").all
        version_rows = ScoreVersion.where("doc.score_id IN @keys", {"keys": keys}).group_by("score_id").all
      })
    end
    {
      "scores": scores,
      "shares": AdminReport.counted(share_rows),
      "versions": AdminReport.counted(version_rows),
      "more": more
    }
  end

  # Grouped counts (rows of {"score_id", "n"}) as each score's key to its count.
  static def counted(rows)
    counts = {}
    rows.each do |row|
      counts[row["score_id"]] = row["n"]
    end
    counts
  end

  # --- Dates ------------------------------------------------------------------

  # `unix` seconds as an ISO string, to compare with `_created_at`.
  static def iso(unix)
    DateTime.from_unix(unix).to_iso
  end
end
