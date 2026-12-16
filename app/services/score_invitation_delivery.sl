class ScoreInvitationDelivery implements Collaboration::InvitationDelivery
  def notify(share, score, actor)
    UserNotification.shared(share, score, actor)
  end

  def send_mail(share, score, inviter: String) -> Bool
    MailDelivery.attempt("invitation", fn() { ShareMailer.invited(share, score, inviter) })
  end
end
