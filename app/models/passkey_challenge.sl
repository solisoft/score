# Collection: passkey_challenges (#1258, Passkey).
# A sign-in challenge answered, kept until it expires: a session's challenge
# is single use, and requests sent together each read it before any deleted
# it. The challenge's digest is the row's key: of any number of uses, one
# creates the row.
class PasskeyChallenge < Model
  # True for the first use of `challenge` (until `expires_at`), false after.
  static def spend(challenge, expires_at)
    now = DateTime.utc.to_unix
    PasskeyChallenge.where({"expires_at": {"lt": now}}).delete_all
    spent = PasskeyChallenge.create({"expires_at": expires_at}, {"key": Crypto.sha256(challenge.to_s)}) rescue nil
    !spent.nil? && (spent._errors ?? []).length == 0
  end
end
