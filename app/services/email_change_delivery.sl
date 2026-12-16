class EmailChangeDelivery implements Identity::EmailDelivery
  def confirmation(user, token: String) -> Bool
    MailDelivery.attempt("email change", fn() { AuthMailer.confirm_new_email(user, token) })
  end

  def notice(user) -> Bool
    MailDelivery.attempt("email change notice", fn() { AuthMailer.email_change_requested(user) })
  end
end
