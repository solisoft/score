# Passkeys (#1258), checked against responses signed by OpenSSL
# (tests/fixtures/passkeys/vectors.json, made by generate.py next to it):
# added only when the browser's answer is right and verified, signing in
# only its own account, once per counter, with its person verified; and
# gone with a password reset or the account.

const PASSKEY_SPEC_PASSWORD = "correct horse battery"

def passkey_spec_vectors
  JSON.parse(slurp("tests/fixtures/passkeys/vectors.json"))
end

def passkey_spec_relying(vectors)
  {"rp_id": vectors["rp_id"], "origins": [vectors["origin"]]}
end

# The account the vectors' user handle names: its key is theirs.
def passkey_spec_user(key = nil)
  vectors = passkey_spec_vectors
  wanted = key ?? vectors["user_key"]
  old = User.find_by("_key", wanted)
  Passkey.forget_all(old) unless old.nil?
  old&.delete
  user = User.create(
    {
      "email": "passkey-spec-#{uuid_v4}@example.com",
      "password_digest": Crypto.password_hash(PASSKEY_SPEC_PASSWORD),
      "confirmed_at": DateTime.utc.to_unix
    },
    {"key": wanted}
  )
  User.find(user._key)
end

# The vectors' passkey, added to `user`.
def passkey_spec_added(user)
  vectors = passkey_spec_vectors
  Passkey.add(
    user,
    vectors["registration"],
    vectors["registration_challenge"],
    "Phone",
    passkey_spec_relying(vectors)
  )
end

describe("Passkey") do
  describe("adding one") do
    test("the browser's right answer is kept, by name, with its key and counter") do
      user = passkey_spec_user()
      vectors = passkey_spec_vectors
      added = passkey_spec_added(user)
      assert_eq(type(added), "Passkey")
      kept = Passkey.of(user)
      assert_eq(kept.length, 1)
      assert_eq(kept[0].name, "Phone")
      assert_eq(kept[0].credential_id, vectors["credential_id"])
      assert(kept[0].public_key.present?)
      assert_eq(kept[0].sign_count, 0)
      assert_eq(kept[0].transports, ["internal", "hybrid"])
      assert(Passkey.any_of?(user))
      assert_eq(user.passkeys.length, 1)
    end

    test("refuses the same passkey twice, an answer to another challenge, from another site") do
      user = passkey_spec_user()
      vectors = passkey_spec_vectors
      relying = passkey_spec_relying(vectors)
      passkey_spec_added(user)
      assert_eq(passkey_spec_added(user), "This passkey is already on your account.")
      other = passkey_spec_user("passkey-spec-other")
      not_verified = "The passkey could not be checked: try again."
      assert_eq(Passkey.add(other, vectors["registration"], "another-challenge", "", relying), not_verified)
      elsewhere = {"rp_id": "localhost", "origins": ["https://evil.example"]}
      assert_eq(
        Passkey.add(other, vectors["registration"], vectors["registration_challenge"], "", elsewhere),
        not_verified
      )
      assert_eq(Passkey.add(other, nil, vectors["registration_challenge"], "", relying), not_verified)
      assert_eq(Passkey.of(other).length, 0, "nothing kept for the refused")
      assert_eq(Passkey.of(user).length, 1)
    end

    test("refuses past PASSKEYS_PER_ACCOUNT, and checks nothing then") do
      user = passkey_spec_user()
      (0 ... PASSKEYS_PER_ACCOUNT).each do |i|
        Passkey.create({
          "user_id": user._key,
          "credential_id": "filler-#{i}",
          "public_key": "x",
          "name": "#{i}"
        })
      end
      assert_eq(passkey_spec_added(user), "An account keeps 10 passkeys at most: remove one first.")
      assert_eq(Passkey.of(user).length, PASSKEYS_PER_ACCOUNT)
    end

    test("a name is trimmed, cut short, and given when none is") do
      assert_eq(Passkey.name_of("  Laptop "), "Laptop")
      assert_eq(Passkey.name_of(nil), "Passkey")
      assert_eq(Passkey.name_of("   "), "Passkey")
      assert_eq(Passkey.name_of("x" * 80).length, PASSKEY_NAME_CHARS)
    end

    test("the options name the account and leave out its passkeys, asking the person verified") do
      user = passkey_spec_user()
      relying = passkey_spec_relying(passkey_spec_vectors)
      fresh = Passkey.registration_options(user, relying)["options"]
      assert_eq(fresh["rp"]["id"], "localhost")
      assert_eq(fresh["user"]["name"], user.email)
      assert_eq(fresh["excludeCredentials"], [])
      assert_eq(fresh["authenticatorSelection"]["userVerification"], "required")
      passkey_spec_added(user)
      again = Passkey.registration_options(user, relying)["options"]
      assert_eq(again["excludeCredentials"].map(&{ |item|
        item["id"]
      }), [passkey_spec_vectors["credential_id"]])
      assert_eq(Passkey.sign_in_options(relying)["options"]["allowCredentials"] ?? [], [])
      only = Passkey.sign_in_options(relying, user)["options"]["allowCredentials"]
      assert_eq(only.map(&{ |item|
        item["id"]
      }), [passkey_spec_vectors["credential_id"]])
    end
  end

  describe("signing in") do
    test("its signature signs its account in, once: the counter moves, and the same answer is refused") do
      user = passkey_spec_user()
      passkey_spec_added(user)
      vectors = passkey_spec_vectors
      relying = passkey_spec_relying(vectors)
      answer = vectors["sign_in"]
      found = Passkey.signer(answer["credential"], answer["challenge"], relying)
      assert_eq(found["user"]._key, user._key)
      kept = Passkey.of(user)[0]
      assert_eq(kept.sign_count, 1)
      assert_not(kept.last_used_at.nil?)
      assert(Passkey.signer(answer["credential"], answer["challenge"], relying).nil?, "the counter did not move")
    end

    test("refuses an unverified person, another account's handle, a wrong challenge, a passkey no one has") do
      user = passkey_spec_user()
      passkey_spec_added(user)
      vectors = passkey_spec_vectors
      relying = passkey_spec_relying(vectors)
      unverified = vectors["unverified"]
      assert(Passkey.signer(unverified["credential"], unverified["challenge"], relying).nil?, "not verified")
      other = vectors["other_user"]
      assert(Passkey.signer(other["credential"], other["challenge"], relying).nil?, "another account's handle")
      answer = vectors["sign_in"]
      assert(Passkey.signer(answer["credential"], "another-challenge", relying).nil?, "another challenge")
      elsewhere = {"rp_id": "localhost", "origins": ["https://evil.example"]}
      assert(Passkey.signer(answer["credential"], answer["challenge"], elsewhere).nil?, "another site")
      assert(Passkey.signer({"id": "nobody"}, answer["challenge"], relying).nil?, "no such passkey")
      assert(Passkey.signer(nil, answer["challenge"], relying).nil?)
      assert_eq(Passkey.of(user)[0].sign_count, 0, "no refusal moved the counter")
    end

    test("on the admin's page, only the admin's own passkey") do
      user = passkey_spec_user()
      passkey_spec_added(user)
      someone = passkey_spec_user("passkey-spec-other")
      vectors = passkey_spec_vectors
      answer = vectors["sign_in"]
      relying = passkey_spec_relying(vectors)
      assert(Passkey.signer(answer["credential"], answer["challenge"], relying, someone).nil?)
      assert_eq(Passkey.signer(answer["credential"], answer["challenge"], relying, user)["user"]._key, user._key)
    end
  end

  describe("removing") do
    test("one's own passkey only; another account's answers as none") do
      user = passkey_spec_user()
      passkey_spec_added(user)
      someone = passkey_spec_user("passkey-spec-other")
      key = Passkey.of(user)[0]._key
      assert_not(Passkey.remove(someone, key))
      assert_not(Passkey.remove(user, "no-such-key"))
      assert_eq(Passkey.of(user).length, 1)
      assert(Passkey.remove(user, key))
      assert_eq(Passkey.of(user).length, 0)
      assert_not(Passkey.any_of?(user))
      assert_not(Passkey.any_of?(nil))
    end

    test("a password reset takes every passkey away; another account's stay") do
      user = passkey_spec_user()
      passkey_spec_added(user)
      someone = passkey_spec_user("passkey-spec-other")
      Passkey.create({
        "user_id": someone._key,
        "credential_id": "theirs",
        "public_key": "x",
        "name": "Theirs"
      })
      user.start_password_reset
      user.finish_password_reset("another long password")
      assert_eq(Passkey.of(user).length, 0)
      assert_eq(Passkey.of(someone).length, 1)
    end

    test("the account erased takes them with it") do
      user = passkey_spec_user()
      passkey_spec_added(user)
      user.erase_account
      assert_eq(Passkey.where({"user_id": user._key}).count, 0)
    end
  end

  describe("the data export") do
    test("lists the passkeys by name and dates, never their keys") do
      user = passkey_spec_user()
      passkey_spec_added(user)
      account = AccountExport.account(user, DateTime.utc.to_unix)
      assert_eq(account["passkeys"].length, 1)
      assert_eq(account["passkeys"][0]["name"], "Phone")
      assert(account["passkeys"][0]["added_at"].present?)
      assert(account["passkeys"][0]["last_used_at"].nil?)
      assert_not(JSON.stringify(account).includes?(Passkey.of(user)[0].public_key))
    end
  end
end

describe("PasskeyChallenge") do
  test("a challenge is answered once") do
    challenge = "spec-#{uuid_v4}"
    later = DateTime.utc.to_unix + 300
    assert(PasskeyChallenge.spend(challenge, later))
    assert_not(PasskeyChallenge.spend(challenge, later))
    assert(PasskeyChallenge.spend("spec-#{uuid_v4}", later))
  end
end

describe("PasskeyCeremony") do
  test("the relying party is the site's address when set, else the address asked") do
    set = PasskeyCeremony.relying_party_of("https://score.example.net/", "evil.example")
    assert_eq(
      set,
      {"rp_id": "score.example.net", "origins": ["https://score.example.net"]}
    )
    asked = PasskeyCeremony.relying_party_of("", "localhost:5011")
    assert_eq(
      asked,
      {"rp_id": "localhost", "origins": ["http://localhost:5011"]}
    )
  end
end
