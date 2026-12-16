# Comments on a score (#385), in JSON for the editor's panel and the read
# page: threads anchored to a staff and some bars (ScoreThread), their
# messages (ScoreComment). Behind `require_login`; on every action the score
# must be one the signed-in person may see through their account — its
# owner, or someone it is shared with, to read or to change (ScorePolicy
# show?) — and out of the trash. Each change is told to the score's room
# (ScoreRoom.tell_comments), and to the people it concerns
# (UserNotification).
class AppCommentsController < AppBaseController
  # GET /app/scores/:id/comments — {threads}: open first, the latest first
  def index
    score = @_score
    render_json({"threads": ScoreThread.listing(score)})
  end

  # GET /app/scores/:id/people — {people: [{key, name, email}]}: who an @ may
  # name in this score's comments (#392), its owner and those it is shared
  # with; to those who may see it only
  def people
    score = @_score
    render_json({"people": ScoreShare.mentionable(score)})
  end

  # POST /app/scores/:id/comments — JSON {lane, bars: [first, last], label,
  # body, origin}: a new thread, 201 with it; 422 {error} with nothing written
  def create
    @_change("start")
  end

  # POST /app/scores/:id/comments/:thread_id/replies — JSON {body, origin}
  def reply
    @_change("reply")
  end

  # POST /app/scores/:id/comments/:thread_id/resolve
  def resolve
    @_change("resolve")
  end

  # POST /app/scores/:id/comments/:thread_id/reopen
  def reopen
    @_change("reopen")
  end

  # PUT /app/scores/:id/comments/:thread_id/messages/:comment_id — JSON
  # {body}: its author's only (403 for anyone else)
  def update
    @_change("edit")
  end

  # DELETE /app/scores/:id/comments/:thread_id/messages/:comment_id — its
  # author's only; the thread goes with its last message ({gone})
  def destroy
    @_change("delete")
  end

  private

  # The score of the route, if the signed-in person may see it (403
  # otherwise; 404 for no such score, or one in the trash).
  def _score
    score = authorize(Score.find(params["id"]), "show")
    halt(404, "That score is in the trash.") if score.trashed?

    score
  end

  # The route selects the operation and IDs. Only the message, anchor and
  # originating window come from the request body.
  def _change(action)
    score = Score.find(params["id"])
    body = req["json"] ?? params
    command = Collaboration::CommentCommand.new(
      action,
      thread_id: params["thread_id"].to_s,
      comment_id: params["comment_id"].to_s,
      body: body["body"].to_s,
      origin: body["origin"].to_s,
      anchor: {
        "lane": body["lane"],
        "bars": body["bars"],
        "label": body["label"]
      }
    )
    result = Collaboration::ManageComments.call(score, current_user(), command)
    halt(403, result.error ?? "Forbidden") if result.outcome == "forbidden"
    halt(404, result.error) if result.outcome == "missing"
    return render_json({"error": result.error}, 422) if result.outcome == "invalid"
    return render_json({"gone": result.gone}) if result.outcome == "removed"

    render_json({"thread": result.thread}, result.outcome == "posted" ? 201 : 200)
  end
end
