module Identity

  struct PasswordResult
    state: String
    error: String?
  end

  class ChangePassword
    static def change(user, current, password, confirmation) -> PasswordResult
      return PasswordResult.new("limited") if user.password_tries_spent?
      unless user.confirms_password?(current)
        return PasswordResult.new("invalid", SiteText.t("app.account.not_current_password"))
      end

      error = ChangePassword.refusal(user, password, confirmation, "app.account.passwords_differ")
      return PasswordResult.new("invalid", error) unless error.nil?

      user.change_password(password.to_s)
      PasswordResult.new("changed")
    end

    static def lookup(token)
      return nil if token.blank?

      user = User.find_by("reset_token_digest", Crypto.sha256(token.to_s))
      return nil if user.nil? || user.reset_token_expired?()

      user
    end

    # The user comes from lookup. The write checks the same link again.
    static def reset(user, token, password, confirmation) -> PasswordResult
      if user.nil? || token.blank? || user.reset_token_digest != Crypto.sha256(token.to_s)
        return PasswordResult.new("expired")
      end

      error = ChangePassword.refusal(user, password, confirmation, "auth.no_match")
      return PasswordResult.new("invalid", error) unless error.nil?
      return PasswordResult.new("expired") unless user.finish_password_reset(password.to_s)

      PasswordResult.new("changed")
    end

    private

    static def refusal(user, password, confirmation, mismatch)
      error = user.password_error(password)
      return error unless error.nil?
      return SiteText.t(mismatch) if password.to_s != confirmation.to_s

      nil
    end
  end
end
