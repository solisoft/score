adapt(Composition::SaveEvents) do
  ScoreSaveDelivery.new()
end

adapt(Composition::NotationCheck) do
  ScoreNotationCheck.new()
end

adapt(Composition::RevisionStore) do
  SoliDbRevisionStore.new()
end

adapt(Composition::NewScores) do
  SoliDbNewScores.new()
end

adapt(Collaboration::InvitationDelivery) do
  ScoreInvitationDelivery.new()
end

adapt(Collaboration::RoomAccess) do
  ScoreRoomAccess.new()
end

adapt(Collaboration::CommentDelivery) do
  ScoreCommentDelivery.new()
end
