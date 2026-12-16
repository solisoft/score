class FailedEmailDelivery implements Identity::EmailDelivery
  new(replacement)
    @replacement = replacement
  end

  def confirmation(user, token: String) -> Bool
    User.find(user._key).start_email_change(@replacement) unless @replacement.nil?
    false
  end

  def notice(user) -> Bool
    throw "No notice expected after a failed delivery"
  end
end

def identity_account
  user = User.new()
  user.email = "identity-#{uuid_v4}@example.com"
  user.set_password("correct horse battery")
  user.confirmed_at = DateTime.utc.to_unix
  user.save
  User.find(user._key)
end

feature("Email changes") do
  scenario("delivery failure clears only the request that failed") do
    for replacement in [nil, "replacement-#{uuid_v4}@example.com"]
      user = identity_account()
      with_adapter(Identity::EmailDelivery, FailedEmailDelivery.new(replacement)) do
        result = Identity::ChangeEmail.request_change(
          user,
          "first-#{uuid_v4}@example.com",
          "correct horse battery",
          "",
          "192.0.2.27"
        )
        assert_eq(result.state, "undelivered")
      end
      assert_eq(User.find(user._key).email_change_to, replacement)
    end
  end

  scenario("a link replaced between lookup and confirmation cannot change the account") do
    user = identity_account()
    first = user.start_email_change("first-#{uuid_v4}@example.com")
    stale = Identity::ChangeEmail.lookup(first)["user"]
    address = "second-#{uuid_v4}@example.com"
    second = User.find(user._key).start_email_change(address)
    assert_eq(adapter(Identity::EmailChanges).finish(stale), "unknown")
    stored = User.find(user._key)
    assert_eq(stored.email, user.email)
    assert_eq(stored.current_session_version(), user.current_session_version())
    assert_eq(stored.email_change_to, address)
    assert_eq(Identity::ChangeEmail.confirm(second)["state"], "changed")
    assert_eq(User.find(user._key).email, address)
  end
end
