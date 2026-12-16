module Collaboration

  struct CommentCommand
    action: String
    thread_id: String = ""
    comment_id: String = ""
    body: String = ""
    origin: String = ""
    anchor: Hash = {}
  end

  struct CommentResult
    outcome: String
    thread: Hash?
    gone: String?
    error: String?
  end

  interface CommentDelivery
    def notify(thread, comment, score, actor)
    def broadcast(score, result: CommentResult, origin: String)
  end

  class ManageComments
    static def call(score, actor, command: CommentCommand) -> CommentResult

      # Public links alone never grant permission to comment.
      return CommentResult.new("forbidden") if score.access_of(actor).nil?
      return CommentResult.new("missing", error: "That score is in the trash.") if score.trashed?

      if command.action == "start"
        anchor = command.anchor
        started = ScoreThread.start(score, actor, anchor["lane"], anchor["bars"], anchor["label"], command.body)
        return ManageComments.posted(score, actor, started["thread"], started, command.origin)
      end

      thread = ScoreThread.find_by("_key", command.thread_id)
      if thread.nil? || thread.score_id != score._key
        return CommentResult.new("missing", error: "No such thread on this score")
      end

      if command.action == "reply"
        return ManageComments.posted(score, actor, thread, thread.reply(actor, command.body), command.origin)
      end

      if command.action == "resolve"
        thread.resolve(actor)
      elsif command.action == "reopen"
        thread.reopen
      elsif ["edit", "delete"].includes?(command.action)
        return ManageComments.change_message(score, actor, thread, command)
      else
        return CommentResult.new("invalid", error: "Unknown comment action.")
      end

      ManageComments.changed(score, thread, command.origin)
    end

    private

    # Only new messages trigger mentions and reply notifications.
    static def posted(score, actor, thread, posted, origin: String) -> CommentResult
      return CommentResult.new("invalid", error: posted["error"]) unless posted["error"].nil?

      adapter(CommentDelivery).notify(thread, posted["comment"], score, actor)
      ManageComments.changed(score, thread, origin, "posted")
    end

    static def change_message(score, actor, thread, command: CommentCommand) -> CommentResult
      comment = ScoreComment.find_by("_key", command.comment_id)
      if comment.nil? || comment.thread_id != thread._key || comment.score_id != score._key
        return CommentResult.new("missing", error: "No such message in this thread")
      end

      unless comment.written_by?(actor)
        verb = command.action == "edit" ? "change" : "delete"
        return CommentResult.new("forbidden", error: "Only its author may #{verb} a message.")
      end

      if command.action == "edit"
        problem = comment.edit_by(actor, command.body)
        return CommentResult.new("invalid", error: problem) unless problem.nil?

        return ManageComments.changed(score, thread, command.origin)
      end

      comment.remove_by(actor)
      remaining = ScoreThread.find_by("_key", thread._key)
      return ManageComments.changed(score, remaining, command.origin) unless remaining.nil?

      result = CommentResult.new("removed", gone: thread._key)
      adapter(CommentDelivery).broadcast(score, result, command.origin)
      result
    end

    static def changed(score, thread, origin: String, outcome = "updated") -> CommentResult
      result = CommentResult.new(outcome, thread: thread.shown)
      adapter(CommentDelivery).broadcast(score, result, origin)
      result
    end
  end
end
