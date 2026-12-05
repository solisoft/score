# Where `require_admin` sends an admin whose session showed no passkey
# (SecondStep, #1258), or showed it more than SECOND_STEP_SECONDS ago
# (#687): the passkey asked here, the account's own only (options naming
# them, the answer one of them: Passkey.signer). Without a passkey, the
# account page is where one is added. Anyone but an admin is answered 404,
# as everywhere in /admin; a session that showed one goes straight in.
class AdminPasskeyController < Controller
  static {
    this.layout = "app"
  }

  # GET /admin/passkey
  def show
    user = @_admin
    return redirect(admin_path()) if SecondStep.passed?(user)

    @has_passkey = Passkey.any_of?(user)
    @account_passkeys = app_account_path() + "#passkeys"
    @title = SiteText.t("passkeys_1258.admin_title")
    @description = SiteText.t("passkeys_1258.admin_description")
  end

  # GET /admin/two-step — the page's former address (#544)
  def former
    @_admin
    redirect(admin_passkey_path())
  end

  # POST /admin/passkey/options — what navigator.credentials.get() needs
  def options
    user = @_admin
    return render_json({"error": SiteText.t("passkeys_1258.admin_none")}, 422) unless Passkey.any_of?(user)

    result = Passkey.sign_in_options(@_relying, user)
    PasskeyCeremony.keep("admin", result["challenge"])
    render_json(result["options"])
  end

  # POST /admin/passkey — `credential`, the browser's answer: the section
  # open for SECOND_STEP_SECONDS
  def create
    user = @_admin
    challenge = PasskeyCeremony.take("admin")
    found = challenge.nil? ? nil : Passkey.signer((req["json"] ?? {})["credential"], challenge, @_relying, user)
    return render_json({"error": SiteText.t("passkeys_1258.admin_failed")}, 401) if found.nil?

    SecondStep.mark(user, found["passkey"])
    render_json({"redirect": admin_path()})
  end

  private

  # The admin signed in; anyone else is answered 404.
  def _admin
    user = current_user()
    halt(404, "Not found") unless user.admin?

    user
  end

  def _relying
    PasskeyCeremony.relying_party(req["headers"]["host"].to_s)
  end
end
