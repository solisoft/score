# Passkeys over HTTP (#1258): signing in with one, adding one to the
# account, and the admin section opened by one — no longer by a code. The
# browser's answers are the OpenSSL-signed vectors of
# tests/fixtures/passkeys/vectors.json: the requests go to localhost:5011
# (their site), and the challenge the options kept in the session is set
# to the one they answer.

const PK_PASSWORD = "correct horse battery"

def pk_vectors
  JSON.parse(slurp("tests/fixtures/passkeys/vectors.json"))
end

# An account, keyed `key` (by default the one the vectors' user handle
# names). An account with two-step sign-in takes a key of its own: the
# codes it spent are counted under its key.
def pk_user(role = "member", key = nil)
  wanted = key ?? pk_vectors["user_key"]
  old = User.find_by("_key", wanted)
  Passkey.forget_all(old) unless old.nil?
  old&.delete
  made = User.create(
    {
      "email": "pk-#{uuid_v4}@example.com",
      "password_digest": Crypto.password_hash(PK_PASSWORD),
      "confirmed_at": DateTime.utc.to_unix,
      "role": role
    },
    {"key": wanted}
  )
  User.find(made._key)
end

# An account with two-step sign-in on: [the account, its secret, its backup codes].
def pk_two_step_user(role, key)
  user = pk_user(role, key)
  secret = User.find(user._key).start_two_step
  codes = User.find(user._key).confirm_two_step(Crypto.totp_generate(secret, DateTime.utc.to_unix, 30))
  [User.find(user._key), secret, codes]
end

# The vectors' passkey on `user`'s account.
def pk_with_passkey(user)
  vectors = pk_vectors
  relying = {"rp_id": vectors["rp_id"], "origins": [vectors["origin"]]}
  Passkey.add(user, vectors["registration"], vectors["registration_challenge"], "Phone", relying)
end

def pk_sign_in(user)
  clear_cookies()
  post(
    "/login",
    {"email": user.email, "password": PK_PASSWORD}
  )
end

# A JSON POST.
def pk_post(path, body)
  set_header("Content-Type", "application/json")
  response = post(path, JSON.stringify(body))
  clear_headers()
  set_header("Host", "localhost:5011")
  response
end

# The options asked at `path`, the challenge the session keeps for them
# then set to `challenge` (the vectors'): the options' answer.
def pk_ask(path, challenge, body = {})
  response = pk_post(path, body)
  given = res_json(response)["challenge"]
  sessions = @sdbql{
    FOR s IN sessions
    FILTER s.data.passkey_challenge.challenge == #{given}
    RETURN s
  }
  assert_eq(sessions.length, 1, "one session waits for this answer")
  data = sessions[0]["data"]
  data["passkey_challenge"]["challenge"] = challenge
  session_key = sessions[0]["_key"]
  patch = {"data": data}
  @sdbql{
    UPDATE #{session_key} WITH #{patch} IN sessions
  }
  response
end

# `credential` sent to sign in, after options whose challenge it answers.
def pk_passkey_sign_in(answer, extra = {})
  pk_ask("/login/passkey/options", answer["challenge"])
  body = {"credential": answer["credential"]}
  for key in extra.keys
    body[key] = extra[key]
  end
  pk_post("/login/passkey", body)
end

def pk_signed_in?
  res_status(get("/app/account")) == 200
end

describe("Passkeys") do
  before_each() do
    as_guest()
    clear_cookies()
    clear_headers()
    set_header("Host", "localhost:5011")
    # The vectors answer the same challenges in every test: spent once each.
    PasskeyChallenge.where({"expires_at": {"gt": 0}}).delete_all
  end

  describe("signing in with one") do
    test("the options name no passkey, ask the person verified, for this site") do
      options = res_json(pk_post("/login/passkey/options", {}))
      assert_eq(options["rpId"], "localhost")
      assert_eq(options["allowCredentials"], [])
      assert_eq(options["userVerification"], "required")
    end

    test("its signature signs the account in, remembered when asked, and opens the admin to an admin") do
      user = pk_user("admin")
      pk_with_passkey(user)
      answer = pk_vectors["sign_in"]
      response = pk_passkey_sign_in(
        answer,
        {"remember_me": true, "return_to": "/app/scores"}
      )
      assert_eq(res_status(response), 200)
      assert_eq(res_json(response)["redirect"], "/app/scores")
      assert_contains(str(res_headers(response)), "remember_token=")
      assert(pk_signed_in?, "signed in")
      assert_eq(res_status(get("/admin")), 200, "the passkey opened the admin")
      assert_eq(Passkey.of(user)[0].sign_count, 1)
    end

    test("goes to the app's first screen, never to another site") do
      user = pk_user()
      pk_with_passkey(user)
      response = pk_passkey_sign_in(pk_vectors["sign_in"], {"return_to": "//evil.example/app"})
      assert_eq(res_json(response)["redirect"], "/app")
    end

    test("refuses an answer with no options asked, the same answer twice, an unverified person") do
      user = pk_user()
      pk_with_passkey(user)
      vectors = pk_vectors
      answer = vectors["sign_in"]
      first = pk_post("/login/passkey", {"credential": answer["credential"]})
      assert_eq(res_status(first), 401, "no options asked")
      failed = "Signing in with a passkey failed: try again, or sign in with your password."
      assert_eq(res_json(first)["error"], failed)
      assert_eq(res_status(pk_passkey_sign_in(vectors["unverified"])), 401, "not verified")
      assert_not(pk_signed_in?, "not signed in")
      assert_eq(res_status(pk_passkey_sign_in(answer)), 200)
      clear_cookies()
      assert_eq(res_status(pk_passkey_sign_in(answer)), 401, "the same answer again")
      assert_not(pk_signed_in?)
    end

    test("refuses an account whose address is not confirmed, and a passkey no account has") do
      user = pk_user()
      pk_with_passkey(user)
      User.where({"_key": user._key}).update_all({"confirmed_at": nil})
      assert_eq(res_status(pk_passkey_sign_in(pk_vectors["sign_in"])), 401)
      assert_not(pk_signed_in?)
      pk_post("/login/passkey/options", {})
      assert_eq(res_status(pk_post("/login/passkey", {"credential": {"id": "nobody"}})), 401)
      assert_eq(res_status(pk_post("/login/passkey", {})), 401, "the challenge was taken out")
    end

    test("the sign-in page offers it, in both languages") do
      clear_headers()
      assert_contains(res_body(get("/login")), "data-passkey-sign-in")
      assert_contains(res_body(get("/fr/login")), "Se connecter avec une passkey")
    end
  end

  describe("adding one to the account") do
    test("the password asks the options; the browser's passkey is kept by name") do
      user = pk_user()
      pk_sign_in(user)
      vectors = pk_vectors
      options = pk_ask("/app/account/passkeys/options", vectors["registration_challenge"], {"password": PK_PASSWORD})
      assert_eq(res_status(options), 200)
      assert_eq(res_json(options)["user"]["name"], user.email)
      assert_eq(res_json(options)["rp"]["id"], "localhost")
      added = pk_post(
        "/app/account/passkeys",
        {"credential": vectors["registration"], "name": "Laptop"}
      )
      assert_eq(res_status(added), 201)
      assert_eq(res_json(added)["redirect"], "/app/account#passkeys")
      assert_eq(Passkey.of(user).map(&:name), ["Laptop"])
      page = res_body(get("/app/account"))
      assert_contains(page, "<strong>Laptop</strong>")
      assert_contains(page, "Passkey “Laptop” added.")
    end

    test("refuses a wrong password, and gives no options") do
      user = pk_user()
      pk_sign_in(user)
      refused = pk_post("/app/account/passkeys/options", {"password": "not it"})
      assert_eq(res_status(refused), 422)
      assert_eq(res_json(refused)["error"], "That is not your password.")
      added = pk_post(
        "/app/account/passkeys",
        {"credential": pk_vectors["registration"], "name": "Laptop"}
      )
      assert_eq(res_status(added), 422, "no challenge to answer")
      assert_eq(res_json(added)["error"], "That took too long: start again.")
      assert_eq(Passkey.of(user).length, 0)
    end

    test("with two-step sign-in on, the code too") do
      made = pk_two_step_user("member", "pk-two-step-member")
      pk_sign_in(made[0])
      post("/login/code", {"code": Crypto.totp_generate(made[1], DateTime.utc.to_unix + 30, 30)})
      refused = pk_post(
        "/app/account/passkeys/options",
        {"password": PK_PASSWORD, "code": "000000"}
      )
      assert_eq(res_status(refused), 422)
      assert_eq(res_json(refused)["error"], "The password or the code is not right.")
      right = pk_post(
        "/app/account/passkeys/options",
        {"password": PK_PASSWORD, "code": made[2][0]}
      )
      assert_eq(res_status(right), 200)
    end

    test("refuses a passkey answering other options, and past ten") do
      user = pk_user()
      pk_sign_in(user)
      pk_post("/app/account/passkeys/options", {"password": PK_PASSWORD})
      refused = pk_post(
        "/app/account/passkeys",
        {"credential": pk_vectors["registration"], "name": "Laptop"}
      )
      assert_eq(res_status(refused), 422)
      assert_eq(res_json(refused)["error"], "The passkey could not be checked: try again.")
      (0 ... PASSKEYS_PER_ACCOUNT).each do |i|
        Passkey.create({
          "user_id": user._key,
          "credential_id": "pk-filler-#{i}",
          "public_key": "x",
          "name": "#{i}"
        })
      end
      full = pk_post("/app/account/passkeys/options", {"password": PK_PASSWORD})
      assert_eq(res_status(full), 422)
      assert_eq(res_json(full)["error"], "An account keeps 10 passkeys at most: remove one first.")
      assert_eq(Passkey.of(user).length, PASSKEYS_PER_ACCOUNT)
    end

    test("a guest adds nothing") do
      assert_eq(res_status(pk_post("/app/account/passkeys/options", {"password": PK_PASSWORD})), 401)
      assert_eq(res_status(pk_post("/app/account/passkeys", {"credential": pk_vectors["registration"]})), 401)
      assert_eq(Passkey.where({"credential_id": pk_vectors["credential_id"]}).count, 0)
    end

    test("one's own passkey is removed; another account's stays") do
      user = pk_user()
      pk_with_passkey(user)
      someone = pk_user("member", "pk-someone")
      Passkey.create({
        "user_id": someone._key,
        "credential_id": "pk-theirs",
        "public_key": "x",
        "name": "Theirs"
      })
      pk_sign_in(user)
      theirs = Passkey.of(someone)[0]._key
      assert_eq(res_location(post("/app/account/passkeys/#{theirs}/remove", {})), "/app/account#passkeys")
      assert_eq(Passkey.of(someone).length, 1, "another account's stays")
      mine = Passkey.of(user)[0]._key
      post("/app/account/passkeys/#{mine}/remove", {})
      assert_eq(Passkey.of(user).length, 0)
      assert_contains(res_body(get("/app/account")), "Passkey removed.")
    end
  end

  describe("the admin section") do
    test("a code no longer opens it: an admin with two-step sign-in is asked a passkey") do
      made = pk_two_step_user("admin", "pk-two-step-admin")
      pk_sign_in(made[0])
      post("/login/code", {"code": Crypto.totp_generate(made[1], DateTime.utc.to_unix + 30, 30)})
      assert(pk_signed_in?, "signed in with the code")
      assert_eq(res_location(get("/admin")), "/admin/passkey")
      page = res_body(get("/admin/passkey"))
      assert_contains(page, "data-add-passkey")
      assert_contains(page, "/app/account#passkeys")
      assert_eq(res_status(pk_post("/admin/passkey/options", {})), 422)
    end

    test("its passkey opens it, for this session") do
      user = pk_user("admin")
      pk_with_passkey(user)
      pk_sign_in(user)
      assert_eq(res_location(get("/admin")), "/admin/passkey")
      assert_contains(res_body(get("/admin/passkey")), "data-passkey-admin")
      vectors = pk_vectors
      answer = vectors["sign_in"]
      options = res_json(pk_ask("/admin/passkey/options", answer["challenge"]))
      assert_eq(options["allowCredentials"].map(&:id), [vectors["credential_id"]])
      opened = pk_post("/admin/passkey", {"credential": answer["credential"]})
      assert_eq(res_status(opened), 200)
      assert_eq(res_json(opened)["redirect"], "/admin")
      assert_eq(res_status(get("/admin")), 200)
      assert_eq(res_location(get("/admin/passkey")), "/admin", "open: nothing asked")
      assert_eq(res_location(get("/admin/two-step")), "/admin/passkey", "the former address")
    end

    test("refuses an answer to no options, and a passkey of another account") do
      admin = pk_user("admin", "pk-admin")
      Passkey.create({
        "user_id": admin._key,
        "credential_id": "cGstYWRtaW5z",
        "public_key": "x",
        "name": "Admin's"
      })
      owner = pk_user()
      pk_with_passkey(owner)
      pk_sign_in(admin)
      answer = pk_vectors["sign_in"]
      failed = pk_post("/admin/passkey", {"credential": answer["credential"]})
      assert_eq(res_status(failed), 401)
      refused = "Your passkey did not open the admin: try again, with a passkey of this account."
      assert_eq(res_json(failed)["error"], refused)
      pk_ask("/admin/passkey/options", answer["challenge"])
      assert_eq(res_status(pk_post("/admin/passkey", {"credential": answer["credential"]})), 401)
      assert_eq(res_location(get("/admin")), "/admin/passkey")
      assert_eq(Passkey.of(owner)[0].sign_count, 0, "the other account's passkey was not used")
    end

    test("its passkey removed, the admin closes again") do
      user = pk_user("admin")
      pk_with_passkey(user)
      pk_passkey_sign_in(pk_vectors["sign_in"])
      assert_eq(res_status(get("/admin")), 200)
      Passkey.forget_all(user)
      assert_eq(res_location(get("/admin")), "/admin/passkey")
    end

    test("a member is answered 404 there, as everywhere in the admin") do
      member = pk_user()
      pk_sign_in(member)
      assert_eq(res_status(get("/admin/passkey")), 404)
      assert_eq(res_status(pk_post("/admin/passkey/options", {})), 404)
      assert_eq(res_status(pk_post("/admin/passkey", {})), 404)
      assert_eq(res_status(get("/admin/two-step")), 404)
    end
  end
end
