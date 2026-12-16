# Start a fresh session only after all required sign-in steps, or renew the
# current browser after a credential change invalidated the old version.
class AccountSession
  static def start(user)
    session_regenerate()
    session_set("user_id", user._key)
    session_set("session_version", user.current_session_version())
    # This cookie identifies a familiar browser during lockout. It grants no access.
    set_cookie("device", user.device_cookie, User.device_cookie_options)
  end
end
