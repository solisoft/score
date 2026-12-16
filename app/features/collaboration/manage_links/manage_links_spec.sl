class LinkAccessRecorder implements Collaboration::RoomAccess
  new()
    @revisions = []
  end

  def refresh_access(score)
    @revisions.push(Score.find(score._key).revision)
  end

  def revisions
    @revisions
  end
end

def link_owner
  user = User.new()
  user.email = "links-#{uuid_v4}@example.com"
  user.set_password("correct horse battery")
  user.save
  user
end

feature("Sharing links") do
  scenario("only successful changes refresh the room, after the write") do
    owner = link_owner()
    writer = link_owner()
    score = Score.start(owner, Score.blank_source("Canon"))
    ScoreShare.invite(score, writer.email, "write")
    original = score.share_token
    revision = score.revision
    room = LinkAccessRecorder.new()
    with_adapter(Collaboration::RoomAccess, room) do
      assert_eq(Collaboration::ManageLinks.change_visibility(score, writer, "public"), "forbidden")
      assert_eq(Collaboration::ManageLinks.rotate(score, writer), "forbidden")
      assert_eq(Collaboration::ManageLinks.change_visibility(score, owner, "everyone"), "invalid")
      assert_eq(room.revisions, [])
      assert_eq(Collaboration::ManageLinks.change_visibility(score, owner, "link"), "updated")
      assert_eq(score.share_token, original)
      assert_eq(Collaboration::ManageLinks.rotate(score, owner), "updated")
      assert_eq(room.revisions, [revision + 1, revision + 2])
    end
    stored = Score.find(score._key)
    assert_ne(stored.share_token, original)
    assert_eq(stored.visibility, "link")
    assert(stored.writable_by?(writer))
  end

  scenario("a link change from a stale page cannot alter a score now in the trash") do
    owner = link_owner()
    stale = Score.start(owner, Score.blank_source("Fugue"))
    current = Score.find(stale._key)
    current.move_to_trash
    room = LinkAccessRecorder.new()
    with_adapter(Collaboration::RoomAccess, room) do
      assert_eq(Collaboration::ManageLinks.change_visibility(stale, owner, "public"), "missing")
      assert_eq(Collaboration::ManageLinks.rotate(stale, owner), "missing")
      assert_eq(room.revisions, [])
    end
    stored = Score.find(current._key)
    assert_eq(stored.visibility, "private")
    assert_eq(stored.share_token, current.share_token)
    assert_eq(stored.revision, current.revision)
  end
end
