# What the app tells the signed-in person (#385): the bell's count, the
# list, each opened (and read) or marked read, all of them at once. Behind
# `require_login`; each person sees and marks only their own.
class AppNotificationsController < AppBaseController
  # GET /app/notifications — the latest, the unread ones marked
  def index
    @notifications = UserNotification.recent(current_user())
    @unread = @notifications.filter do |notification|
      !notification.read?
    end.length
    @title = SiteText.t("app.notifications.title")
    @description = SiteText.t("app.notifications.description")
  end

  # GET /app/notifications/unread — JSON {count, going}, for the bell, and for Imports: how many
  # songs and photos are on their way (#1265)
  def unread
    user = current_user()
    render_json({
      "count": UserNotification.unread_count(user),
      "going": AudioTranscription.going(user) + ScoreReading.going(user)
    })
  end

  # GET /app/notifications/:id/open — read, and off to what it is about: the
  # editor for those who may change the score, its read page for the others,
  # at the thread when there is one
  def visit
    notification = @_notification
    notification.read!
    return redirect(app_transcription_path(notification.transcription_id)) if notification.kind == "transcribed"

    score = Score.find_by("_key", notification.score_id)
    if score.nil? || score.trashed? || score.access_of(current_user()).nil?
      flash("notice", SiteText.t("app.notifications.gone"))
      return redirect(app_notifications_path())
    end

    at = notification.thread_id.blank? ? "" : "#thread-#{notification.thread_id}"
    return redirect(app_score_path(score) + at) if score.writable_by?(current_user())

    redirect(shared_score_path(score.share_token) + at)
  end

  # POST /app/notifications/:id/read
  def mark_read
    @_notification.read!
    redirect(app_notifications_path())
  end

  # POST /app/notifications/read-all — every one read
  def mark_all_read
    UserNotification.read_all(current_user())
    flash("notice", SiteText.t("app.notifications.all_read"))
    redirect(app_notifications_path())
  end

  private

  # The notification of the route, if it is the signed-in person's (404 otherwise).
  def _notification
    notification = UserNotification.of(current_user(), params["id"])
    halt(404, SiteText.t("app.notifications.not_found")) if notification.nil?

    notification
  end
end
