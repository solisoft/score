class ScoreCommentDelivery implements Collaboration::CommentDelivery
  def notify(thread, comment, score, actor)
    UserNotification.commented(thread, comment, score, actor)
  end

  def broadcast(score, result: Collaboration::CommentResult, origin: String)
    ScoreRoom.tell_comments(score, ScoreRoom.comments_news(result.thread, result.gone, origin))
  end
end
