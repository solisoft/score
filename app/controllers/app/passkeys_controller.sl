# The account's passkeys (#1258), from its Sign-in and security panel: add
# one, remove one. Adding is two requests from public/js/passkeys.js: the
# options, given once the password (and, with two-step sign-in on, a code)
# says it is the account's owner at the keyboard — a passkey is a lasting
# way in, which a browser left signed in must not add —; then the browser's
# new passkey, checked (Passkey.add) against the challenge they gave.
class AppPasskeysController < AppBaseController
  # POST /app/account/passkeys/options — `password` (and `code`): the options
  # for navigator.credentials.create()
  def options
    user = current_user()
    return render_json({"error": @_tries_spent}, 429) if user.password_tries_spent?

    body = req["json"] ?? {}
    unless user.confirms_with_code?(body["password"].to_s, body["code"].to_s)
      wrong = user.two_step? ? "passkeys_1258.wrong_password_or_code" : "passkeys_1258.wrong_password"
      return render_json({"error": SiteText.t(wrong)}, 422)
    end
    if Passkey.of(user).length >= PASSKEYS_PER_ACCOUNT
      return render_json({"error": SiteText.t("passkeys_1258.too_many", {"n": PASSKEYS_PER_ACCOUNT})}, 422)
    end

    result = Passkey.registration_options(user, @_relying)
    PasskeyCeremony.keep("add", result["challenge"])
    render_json(result["options"])
  end

  # POST /app/account/passkeys — `credential`, the browser's new passkey,
  # and the `name` to show it by
  def create
    challenge = PasskeyCeremony.take("add")
    return render_json({"error": SiteText.t("passkeys_1258.expired")}, 422) if challenge.nil?

    body = req["json"] ?? {}
    added = Passkey.add(current_user(), body["credential"], challenge, body["name"], @_relying)
    return render_json({"error": added}, 422) if type(added) == "string"

    flash("notice", SiteText.t("passkeys_1258.added", {"name": added.name}))
    render_json(
      {
        "name": added.name,
        "redirect": app_account_path() + "#passkeys"
      },
      201
    )
  end

  # POST /app/account/passkeys/:id/remove — one of the account's passkeys
  # removed (another account's answers as one that does not exist)
  def remove
    removed = Passkey.remove(current_user(), params["id"])
    flash("notice", SiteText.t("passkeys_1258.removed")) if removed
    redirect(app_account_path() + "#passkeys")
  end

  private

  def _relying
    PasskeyCeremony.relying_party(req["headers"]["host"].to_s)
  end

  def _tries_spent
    SiteText.t("security_539.tries_spent", {"minutes": ACCOUNT_PASSWORD_WINDOW / 60})
  end
end
