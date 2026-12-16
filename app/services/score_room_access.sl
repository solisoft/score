class ScoreRoomAccess implements Collaboration::RoomAccess
  def refresh_access(score)
    ScoreRoom.show_out(score)
  end
end
