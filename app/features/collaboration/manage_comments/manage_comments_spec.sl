class CommentRecorder implements Collaboration::CommentDelivery
  new()
    @notified = []
    @updates = []
  end

  def notify(thread, comment, score, actor)
    @notified.push(comment._key)
  end

  def broadcast(score, result, origin: String)
    @updates.push({"origin": origin, "result": result})
  end

  def notified
    @notified
  end

  def updates
    @updates
  end
end

def discussion_user
  user = User.new()
  user.email = "discussion-#{uuid_v4}@example.com"
  user.set_password("correct horse battery")
  user.save
  user
end

feature("Managing score comments") do
  scenario("only new messages notify, and each change broadcasts the result once") do
    owner = discussion_user()
    score = Score.start(owner, Score.blank_source("Canon"))
    start = Collaboration::CommentCommand.new("start", body: "Slower?", origin: "editor", anchor: {
      "lane": 0,
      "bars": [1, 2]
    })
    delivery = CommentRecorder.new()
    with_adapter(Collaboration::CommentDelivery, delivery) do
      first = Collaboration::ManageComments.call(score, owner, start)
      assert_eq(first.outcome, "posted")
      id = first.thread["id"]
      message = first.thread["messages"][0]["id"]
      assert_eq(delivery.notified, [message])
      assert_eq(delivery.updates[0]["origin"], "editor")
      assert_eq(delivery.updates[0]["result"], first)

      edit = Collaboration::CommentCommand.new("edit", thread_id: id, comment_id: message, body: "Faster!")
      edited = Collaboration::ManageComments.call(score, owner, edit)
      assert_eq(edited.thread["messages"][0]["body"], "Faster!")
      removed = Collaboration::ManageComments.call(score, owner, edit.with(action: "delete"))
      assert_eq(removed.gone, id)
      assert_null(ScoreThread.find_by("_key", id))
      assert_eq(delivery.notified, [message])
      assert_eq(delivery.updates.length, 3)
      assert_eq(delivery.updates[1]["result"], edited)
      assert_eq(delivery.updates[2]["result"], removed)
    end
  end

  scenario("rejected changes leave the discussion and recipients untouched") do
    owner = discussion_user()
    reader = discussion_user()
    score = Score.start(owner, Score.blank_source("Fugue"))
    score.make_visible("public")
    first = ScoreThread.start(score, owner, 0, [0, 0], "", "Original")
    other = ScoreThread.start(score, owner, 0, [1, 1], "", "Other")
    thread = first["thread"]
    reply = Collaboration::CommentCommand.new("reply", thread_id: thread._key, body: "Reply")
    delivery = CommentRecorder.new()
    with_adapter(Collaboration::CommentDelivery, delivery) do
      assert_eq(Collaboration::ManageComments.call(score, reader, reply).outcome, "forbidden")
      ScoreShare.invite(score, reader.email, "read")
      wrong = reply.with(action: "delete", comment_id: other["comment"]._key)
      assert_eq(Collaboration::ManageComments.call(score, owner, wrong).outcome, "missing")
      assert_not_null(ScoreComment.find_by("_key", other["comment"]._key))
      edit = reply.with(action: "edit", comment_id: first["comment"]._key)
      assert_eq(Collaboration::ManageComments.call(score, reader, edit).outcome, "forbidden")
      assert_eq(Collaboration::ManageComments.call(score, reader, reply.with(action: "unknown")).outcome, "invalid")
      thread.resolve(owner)
      assert_eq(Collaboration::ManageComments.call(score, reader, reply).outcome, "invalid")
      assert_eq(thread.messages.length, 1)
      assert_eq(thread.messages[0].body, "Original")
      assert_eq(delivery.notified, [])
      assert_eq(delivery.updates, [])
    end
  end
end
