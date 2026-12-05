# A passkey (#1258): a WebAuthn credential an account registered, kept by
# its id (`credential_id`) with its public key (COSE, base64url), algorithm,
# counter and transports. It signs in on its own (the person unlocks it with
# their screen lock, PIN or fingerprint: two factors in one), and it is what
# opens the admin section (SecondStep).
#
# The verification is Soli's `WebAuthn` class; this model holds what it
# leaves to the app: the records, the account each belongs to, the user
# verification it requires. The relying party (`relying`: {"rp_id",
# "origins"}) and the challenge are given by the caller
# (PasskeyCeremony), so that a spec can verify a response signed elsewhere.

const PASSKEYS_PER_ACCOUNT = 10
const PASSKEY_NAME_CHARS = 60

class Passkey < Model
  validates("user_id", {"presence": true})
  validates("credential_id", {"presence": true})
  validates("public_key", {"presence": true})
  before_create("stamp")

  # `user`'s passkeys, oldest first.
  static def of(user)
    Passkey.where({"user_id": user._key}).order("created_at", "asc").all
  end

  # Whether `user` (nil: no one) has a passkey.
  static def any_of?(user)
    return false if user.nil?

    Passkey.where({"user_id": user._key}).count > 0
  end

  # What the browser needs to make `user` a new passkey at `relying`: the
  # options, and their challenge. The account's passkeys are excluded, so
  # one authenticator is not added twice; the person is verified.
  static def registration_options(user, relying)
    WebAuthn.registration_options({
      "rp_id": relying["rp_id"],
      "rp_name": "Score",
      "user_id": user._key,
      "user_name": user.email,
      "exclude_credentials": Passkey._described(Passkey.of(user)),
      "user_verification": "required"
    })
  end

  # What the browser needs to sign in at `relying`: no passkey named (it
  # offers every one it holds for the site), or `user`'s only.
  static def sign_in_options(relying, user = nil)
    allowed = user.nil? ? [] : Passkey._described(Passkey.of(user))
    WebAuthn.authentication_options({
      "rp_id": relying["rp_id"],
      "allow_credentials": allowed,
      "user_verification": "required"
    })
  end

  # `credential` (the browser's answer to registration options whose
  # challenge was `challenge`) added to `user`'s passkeys as `name`: the
  # passkey, or a message saying why not.
  static def add(user, credential, challenge, name, relying)
    if Passkey.of(user).length >= PASSKEYS_PER_ACCOUNT
      return SiteText.t("passkeys_1258.too_many", {"n": PASSKEYS_PER_ACCOUNT})
    end

    expected = {
      "challenge": challenge,
      "origins": relying["origins"],
      "rp_id": relying["rp_id"],
      "require_user_verification": true
    }
    record = WebAuthn.verify_registration(credential ?? {}, expected) rescue nil
    return SiteText.t("passkeys_1258.not_verified") if record.nil?
    return SiteText.t("passkeys_1258.already") unless Passkey.find_by("credential_id", record["credential_id"]).nil?

    passkey = Passkey.create({
      "user_id": user._key,
      "credential_id": record["credential_id"],
      "public_key": record["public_key"],
      "algorithm": record["algorithm"],
      "sign_count": record["sign_count"],
      "transports": record["transports"] ?? [],
      "backed_up": record["backed_up"] == true,
      "name": Passkey.name_of(name)
    })
    return SiteText.t("passkeys_1258.already") if (passkey._errors ?? []).length > 0

    passkey
  end

  # Who `credential` signs in, answering sign-in options whose challenge was
  # `challenge` at `relying`: {"user", "passkey"}, or nil — a passkey no
  # account has, a wrong signature, a person not verified, a counter gone
  # back (a copied authenticator), a user handle naming another account.
  # `only`: the account it must be one of (the admin's own page).
  static def signer(credential, challenge, relying, only = nil)
    answer = credential ?? {}
    passkey = Passkey.find_by("credential_id", answer["id"].to_s) rescue nil
    return nil if passkey.nil?
    return nil if !only.nil? && passkey.user_id != only._key

    result = WebAuthn.verify_authentication(answer, passkey.expected(challenge, relying)) rescue nil
    return nil if result.nil? || result["counter_regressed"] == true || result["user_verified"] != true
    # Options that named no passkey: the handle is what says whose it is.
    return nil unless result["user_handle"] == passkey.user_id || (!only.nil? && result["user_handle"].nil?)

    user = User.find_by("_key", passkey.user_id) rescue nil
    return nil if user.nil?

    passkey.used(result["sign_count"])
    {"user": user, "passkey": passkey}
  end

  # A name to show, at most PASSKEY_NAME_CHARS long; a default for none.
  static def name_of(text)
    name = text.to_s.trim
    return SiteText.t("passkeys_1258.default_name") if name.blank?

    name.length > PASSKEY_NAME_CHARS ? name.substring(0, PASSKEY_NAME_CHARS) : name
  end

  # `user`'s passkey `key` removed: false when it is no passkey of theirs.
  static def remove(user, key)
    passkey = Passkey.find_by("_key", key.to_s) rescue nil
    return false if passkey.nil? || passkey.user_id != user._key

    passkey.delete
    true
  end

  # Every passkey of `user` removed (a password reset, the account erased).
  static def forget_all(user)
    Passkey.where({"user_id": user._key}).delete_all
    true
  end

  # The passkeys as the browser is told of them: id and transports.
  static def _described(passkeys)
    passkeys.map { |passkey| {"id": passkey.credential_id, "transports": passkey.transports ?? []} }
  end

  # When it was added (a callback: it must answer true, or nothing is saved).
  def stamp
    @created_at ||= DateTime.utc.to_unix
    @name ||= SiteText.t("passkeys_1258.default_name")
    true
  end

  # What `WebAuthn.verify_authentication` checks this passkey's answer against.
  def expected(challenge, relying)
    {
      "challenge": challenge,
      "origins": relying["origins"],
      "rp_id": relying["rp_id"],
      "public_key": @public_key,
      "sign_count": @sign_count.to_s.to_i,
      "credential_id": @credential_id,
      "require_user_verification": true
    }
  end

  # A sign-in with it: the counter it gave, and when. Written by filter: the
  # whole record saved would put back a passkey removed a moment ago.
  def used(sign_count)
    @sign_count = sign_count
    @last_used_at = DateTime.utc.to_unix
    Passkey.where({"_key": @_key}).update_all({
      "sign_count": @sign_count,
      "last_used_at": @last_used_at
    })
    true
  end
end
