# What a passkey's request needs from the request and the session (#1258):
# the relying party (the site the passkeys are made for), and the challenge
# the options gave, kept in the session until its answer comes back.
#
# A ceremony is two requests: the options (a fresh challenge, kept here for
# its `purpose`: "add", "sign_in" or "admin"), then the browser's answer,
# checked against it. The challenge is taken out before anything is
# checked: one answer per challenge, and a challenge given for one purpose
# answers no other. A sign-in's is also spent in the database
# (PasskeyChallenge): requests sent together each read the session before
# any of them deleted it.

const PASSKEY_CHALLENGE_SECONDS = 300
const PASSKEY_CHALLENGE_KEY = "passkey_challenge"

class PasskeyCeremony
  # The relying party for a request to `host` (its Host header): the site's
  # address (APP_BASE_URL, else APP_URL) when it is set — production's —,
  # else the address asked (development, the specs).
  # {"rp_id": its host, "origins": [scheme, host and port]}.
  static def relying_party(host)
    PasskeyCeremony.relying_party_of(PasskeyCeremony.configured_base, host)
  end

  # The same, from `base` ("" when none is set) and `host`.
  static def relying_party_of(base, host)
    origin = base.blank? ? "http://#{host}" : base.split("/").take(3).join("/")
    rp_id = origin.split("://").last.split(":").first
    {"rp_id": rp_id, "origins": [origin]}
  end

  static def configured_base
    return getenv("APP_BASE_URL").to_s if getenv("APP_BASE_URL").present?

    getenv("APP_URL").to_s
  end

  # `challenge` kept for the answer to come, for `purpose`.
  static def keep(purpose, challenge)
    session_set(
      PASSKEY_CHALLENGE_KEY,
      {
        "challenge": challenge,
        "purpose": purpose,
        "until": DateTime.utc.to_unix + PASSKEY_CHALLENGE_SECONDS
      }
    )
  end

  # The challenge kept for `purpose`, taken out: nil when there is none, it
  # was for another purpose, or its time ran out.
  static def take(purpose)
    kept = session_get(PASSKEY_CHALLENGE_KEY)
    session_delete(PASSKEY_CHALLENGE_KEY)
    return nil if kept.nil? || kept["purpose"] != purpose
    return nil if kept["until"].to_s.to_i < DateTime.utc.to_unix

    kept["challenge"]
  end

  # Whether `challenge` is answered for the first time (PasskeyChallenge).
  static def first_use?(challenge)
    PasskeyChallenge.spend(challenge, DateTime.utc.to_unix + PASSKEY_CHALLENGE_SECONDS + 60)
  end
end
