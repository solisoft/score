# The ports live in app/features/, which `soli db:migrate` and `soli db:seed`
# do not load (Soli 3.11, lang #1409): without this test, the first migration
# to run stops on "Undefined variable 'Composition'". The server and the specs
# load the features first, so there the ports are always bound.
if defined("Composition")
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

  adapt(Identity::EmailDelivery) do
    EmailChangeDelivery.new()
  end

  adapt(Identity::EmailChanges) do
    SoliDbEmailChanges.new()
  end
end
