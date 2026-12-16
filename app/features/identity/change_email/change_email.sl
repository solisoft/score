module Identity

  struct EmailChangeResult
    state: String
    error: String?
  end

  interface EmailChanges
    def cancel(user, digest) -> Bool
    def finish(user) -> String
  end

  interface EmailDelivery
    def confirmation(user, token: String) -> Bool
    def notice(user) -> Bool
  end

  class ChangeEmail

    # Keep credentials and the confirmation link out of the result.
    static def request_change(user, email: String, password, code, ip) -> EmailChangeResult
      unless RateLimiter("email-change:#{user._key}", EMAIL_CHANGES_PER_HOUR, 3600).allowed()
        wait = SiteText.t("app.account.email_changes_too_many", {"n": EMAIL_CHANGES_PER_HOUR})
        return EmailChangeResult.new("limited", wait)
      end

      address = email.trim.downcase
      error = ChangeEmail.refusal(user, address, password, code)
      return EmailChangeResult.new("invalid", error) unless error.nil?
      unless User.account_email_allowed?(address, ip)
        return EmailChangeResult.new("limited", SiteText.t("app.account.emails_refused"))
      end

      delivery = adapter(EmailDelivery)
      token = user.start_email_change(address)
      digest = Crypto.sha256(token)
      unless user.email_change_digest == digest && delivery.confirmation(user, token)
        adapter(EmailChanges).cancel(user, digest)
        return EmailChangeResult.new("undelivered", SiteText.t("app.account.email_not_sent", {"email": email.trim}))
      end

      delivery.notice(user)
      EmailChangeResult.new("sent")
    end

    static def cancel(user)
      adapter(EmailChanges).cancel(user, user.email_change_digest)
    end

    # A preview never consumes the link. A second visit after confirmation
    # shows the completed state without changing the account again.
    static def lookup(token) -> Hash
      if token.to_s.blank?
        return {"user": nil, "state": "unknown"}
      end

      digest = Crypto.sha256(token.to_s)
      user = User.find_by("email_change_digest", digest)
      unless user.nil?
        sent = user.email_change_sent_at
        expired = sent.nil? || DateTime.utc.to_unix - sent > EMAIL_CHANGE_TTL
        return {"user": user, "state": expired ? "expired" : "ready"}
      end

      done = User.find_by("email_changed_digest", digest)
      {"user": done, "state": done.nil? ? "unknown" : "done"}
    end

    static def confirm(token) -> Hash
      found = ChangeEmail.lookup(token)
      return found unless found["state"] == "ready"

      user = found["user"]
      old = user.email
      address = user.email_change_to
      state = adapter(EmailChanges).finish(user)
      ScoreShare.move_address(old, address, user) if state == "changed"
      {
        "state": state,
        "user": user,
        "address": address
      }
    end

    private

    static def refusal(user, address: String, password, code)
      unless user.confirms_password?(password, !user.two_step?())
        return SiteText.t("app.account.email_wrong_password")
      end

      return SiteText.t("app.account.email_wrong_code") if user.two_step?() && !user.second_step_counted?(code)

      user.passed_confirmation() if user.two_step?()
      return SiteText.t("app.account.email_invalid") unless Regex.matches("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", address)
      return SiteText.t("app.account.email_same") if address == user.email
      return SiteText.t("app.account.email_taken") unless User.find_by("email", address).nil?

      nil
    end
  end
end
