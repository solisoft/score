# Migration: create_passkeys (#1258) — the passkeys an account registered
# (Passkey: a WebAuthn credential, its public key and counter), one row each,
# found by the credential's id at sign-in; and the sign-in challenges already
# answered (PasskeyChallenge), so that one browser response signs in once.

def up(db)
  db.create_collection("passkeys")
  db.create_index("passkeys", "idx_passkeys_credential", ["credential_id"], {"unique": true})
  db.create_index("passkeys", "idx_passkeys_user", ["user_id"], {})
  db.create_collection("passkey_challenges")
  db.create_index("passkey_challenges", "idx_passkey_challenges_expires", ["expires_at"], {})
end

def down(db)
  db.drop_collection("passkey_challenges")
  db.drop_collection("passkeys")
end
