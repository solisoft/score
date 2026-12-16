class ScoreSaveDelivery implements Composition::SaveEvents
  def deliver(event, score, author, anchors, best_effort) -> Array

    # MCP still reports a committed revision when either delivery fails.
    if best_effort
      ScoreRoom.tell_saved(score, event.origin) rescue nil
    else
      ScoreRoom.tell_saved(score, event.origin)
    end

    moved = ScoreThread.moved_views(score, ScoreThread.follow(score, anchors))
    ScoreRoom.tell_comments(score, ScoreRoom.moved_news(moved, event.origin)) if moved.length > 0
    if best_effort
      UserNotification.changed(score, author) rescue nil
    else
      UserNotification.changed(score, author)
    end
    moved
  end
end
