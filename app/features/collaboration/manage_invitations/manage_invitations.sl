module Collaboration

  struct InviteCommand
    email: String
    role: String
  end

  struct InvitationResult
    outcome: String
    email: String?
    role: String?
    error: String?
    mail_failed: Bool = false
  end

  interface InvitationDelivery
    def refresh_access(score)
    def notify(share, score, actor)
    def send_mail(share, score, inviter: String) -> Bool
  end

  class ManageInvitations
    static def invite(score, actor, command: InviteCommand) -> InvitationResult
      return InvitationResult.new("forbidden") unless score.owned_by?(actor) && !score.trashed?

      share = ScoreShare.invite_by(actor, score, command.email, command.role)
      if type(share) == "hash"
        return InvitationResult.new(share["limit"] ? "limited" : "invalid", error: share["error"])
      end

      # A role downgrade takes effect before the invitation is announced.
      delivery = adapter(InvitationDelivery)
      delivery.refresh_access(score)
      delivery.notify(share, score, actor)
      failed = share.mail_wanted? && !delivery.send_mail(share, score, actor.email)
      InvitationResult.new("invited", email: share.email, role: share.role, mail_failed: failed)
    end

    static def revoke(score, actor, share_id: String) -> InvitationResult
      return InvitationResult.new("forbidden") unless score.owned_by?(actor) && !score.trashed?

      share = ScoreShare.find_by("_key", share_id)
      return InvitationResult.new("missing") if share.nil? || share.score_id != score._key

      share.delete
      adapter(InvitationDelivery).refresh_access(score)
      InvitationResult.new("revoked", email: share.email)
    end

    static def leave(score, actor) -> Bool
      return false if actor.nil? || score.trashed? || score.owned_by?(actor)
      return false unless ScoreShare.leave(score, actor)

      adapter(InvitationDelivery).refresh_access(score)
      true
    end
  end
end
