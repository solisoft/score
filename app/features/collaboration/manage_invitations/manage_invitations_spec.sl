class InvitationRecorder implements Collaboration::InvitationDelivery, Collaboration::RoomAccess
  new()
    @calls = []
  end

  def refresh_access(score)
    @calls.push("access")
  end

  def notify(share, score, actor)
    @calls.push("notify")
  end

  def send_mail(share, score, inviter: String) -> Bool
    @calls.push("mail")
    false
  end

  def calls
    @calls
  end
end

def invitation_account
  user = User.new()
  user.email = "invite-#{uuid_v4}@example.com"
  user.set_password("correct horse battery")
  user.save
  user
end

feature("Managing invitations") do
  scenario("delivery failure keeps access and opting out still allows in-app notifications") do
    owner = invitation_account()
    guest = invitation_account()
    score = Score.start(owner, Score.blank_source("Canon"))
    command = Collaboration::InviteCommand.new("  #{guest.email} ", "write")
    recorder = InvitationRecorder.new()
    with_adapter(Collaboration::RoomAccess, recorder) do
      with_adapter(Collaboration::InvitationDelivery, recorder) do
        invited = Collaboration::ManageInvitations.invite(score, owner, command)
        assert_eq(invited.outcome, "invited")
        assert_eq(invited.email, guest.email)
        assert(invited.mail_failed)
        assert(score.writable_by?(guest))
        assert_eq(recorder.calls, [
          "access",
          "notify",
          "mail"
        ])

        guest.keep_mail_prefs([])
        changed = Collaboration::ManageInvitations.invite(score, owner, command.with(role: "read"))
        assert_eq(changed.role, "read")
        assert_not(changed.mail_failed)
        assert_not(score.writable_by?(guest))
        assert_eq(ScoreShare.of(score).length, 1)
        assert_eq(recorder.calls, [
          "access",
          "notify",
          "mail",
          "access",
          "notify"
        ])

        assert(Collaboration::ManageInvitations.leave(score, guest))
        assert_null(score.access_of(guest))
        assert_eq(recorder.calls.length, 6)
      end
    end
  end

  scenario("only the owner can invite or revoke, and only on a live score") do
    owner = invitation_account()
    guest = invitation_account()
    score = Score.start(owner, Score.blank_source("Duet"))
    share = ScoreShare.invite(score, guest.email, "write")
    command = Collaboration::InviteCommand.new("friend@example.com", "read")
    recorder = InvitationRecorder.new()
    with_adapter(Collaboration::RoomAccess, recorder) do
      with_adapter(Collaboration::InvitationDelivery, recorder) do
        assert_eq(Collaboration::ManageInvitations.invite(score, guest, command).outcome, "forbidden")
        assert_eq(Collaboration::ManageInvitations.revoke(score, guest, share._key).outcome, "forbidden")
        assert_eq(Collaboration::ManageInvitations.revoke(score, owner, "missing").outcome, "missing")
        assert_eq(Collaboration::ManageInvitations.invite(score, owner, command.with(role: "bad")).outcome, "invalid")
        score.move_to_trash
        assert_eq(Collaboration::ManageInvitations.invite(score, owner, command).outcome, "forbidden")
        assert_eq(Collaboration::ManageInvitations.revoke(score, owner, share._key).outcome, "forbidden")
        assert_not(Collaboration::ManageInvitations.leave(score, guest))
        assert_eq(ScoreShare.of(score).length, 1)
        assert_eq(ScoreShare.sent_today(User.find(owner._key)), [])
        assert_eq(recorder.calls, [])

        score.restore_from_trash
        revoked = Collaboration::ManageInvitations.revoke(score, owner, share._key)
        assert_eq(revoked.outcome, "revoked")
        assert_eq(revoked.email, guest.email)
        assert_null(score.access_of(guest))
        assert_eq(recorder.calls, ["access"])
      end
    end
  end
end
