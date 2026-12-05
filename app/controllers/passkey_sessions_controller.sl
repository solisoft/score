# Signing in with a passkey (#1258), from the sign-in page: no address, no
# password, no code. The options name no passkey (the browser offers those
# it holds for this site); the answer says which passkey it is, its stored
# key checks the signature, and its user handle must name its account
# (Passkey.signer). The person is verified by the passkey itself — screen
# lock, PIN or fingerprint —, so the sign-in is two factors in one: it asks
# no code, and it opens the admin section to an admin (SecondStep).
#
# It opens the session as the password does (SessionsController): the same
# per-IP throttle, the confirmed-address gate, a new session, the device
# cookie, remember-me when ticked. Not the password's lockout: that counts
# wrong passwords, which anyone who knows the address can send. Every
# failure answers alike, so nothing says which passkeys exist.

class PasskeySessionsController < SessionsController
  # POST /login/passkey/options — what navigator.credentials.get() needs
  def options
    result = Passkey.sign_in_options(@_relying)
    PasskeyCeremony.keep("sign_in", result["challenge"])
    render_json(result["options"])
  end

  # POST /login/passkey — `credential`, the browser's answer; `remember_me`,
  # `return_to` as the password's form has them
  def create
    limiter = rate_limiter_from_ip(req, AUTH_ATTEMPTS_PER_IP, AUTH_IP_WINDOW_SECONDS)
    return render_json({"error": SiteText.t("auth.too_many_signins")}, 429) unless limiter.allowed()

    body = req["json"] ?? {}
    challenge = PasskeyCeremony.take("sign_in")
    return @_refuse if challenge.nil?

    found = Passkey.signer(body["credential"], challenge, @_relying)
    return @_refuse if found.nil?

    user = found["user"]
    return @_refuse if auth_require_confirmed_email() && !user.confirmed?
    # One answer, one sign-in: copies sent together each read the challenge
    # before any of them took it out.
    return @_refuse unless PasskeyCeremony.first_use?(challenge)

    TwoStepPending.forget()
    user.clear_failed_attempts(client_ip(req))
    @_finish_sign_in(user, body["remember_me"] == true)
    SecondStep.mark(user, found["passkey"])
    back = @_back(body["return_to"])
    render_json({"redirect": back.blank? ? app_home_path() : back})
  end

  private

  def _relying
    PasskeyCeremony.relying_party(req["headers"]["host"].to_s)
  end

  # Where to go after: an app page, as the password's `_return_to` allows.
  def _back(path)
    text = path.to_s
    return "" unless text.starts_with?("/app")
    return "" if text.includes?("//") || text.includes?("\\")

    text
  end

  # The one answer to every failure.
  def _refuse
    render_json({"error": SiteText.t("passkeys_1258.sign_in_failed")}, 401)
  end
end
