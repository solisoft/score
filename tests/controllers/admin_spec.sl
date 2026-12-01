# The admin section (#399): only an admin reaches it — a guest is sent to
# sign in, a member is answered 404 and changes nothing. An admin sees the
# figures, finds a customer by address, name or filter, opens one, unlocks
# signing in, confirms an address. The paid plan's pages (payments, Pro
# offered) are gone (#1097): 404. An admin signs in in two steps, or is sent
# to turn it on (#544); every change an admin makes is kept as an AdminAction.

const ADMIN_SPEC_PASSWORD = "correct horse battery"
const ADMIN_SPEC_DAY = 86400

# An account; an admin has two-step sign-in on unless `two_step` is false.
def admin_spec_user(role = "member", name = nil, two_step = true)
  user = User.new()
  user.email = "admin-spec-#{uuid_v4}@example.com"
  user.name = name unless name.nil?
  user.role = role
  user.set_password(ADMIN_SPEC_PASSWORD)
  user.confirmed_at = DateTime.utc.to_unix
  user.save
  if role == "admin" && two_step
    secret = User.find(user._key).start_two_step
    User.find(user._key).confirm_two_step(Crypto.totp_generate(secret, DateTime.utc.to_unix, 30))
  end
  User.find(user._key)
end

# Signed in as `user`: the password, then the code when two-step is on.
def admin_spec_sign_in(user)
  clear_cookies()
  response = post(
    "/login",
    {"email": user.email, "password": ADMIN_SPEC_PASSWORD}
  )
  account = User.find(user._key)
  return response unless account.two_step?

  secret = Crypto.decrypt(account.totp_secret, getenv("SOLI_ENCRYPTION_KEY"))
  post("/login/code", {"code": Crypto.totp_generate(secret, DateTime.utc.to_unix + 30, 30)})
end

# An admin with two-step on: [the account, its backup codes]. The sign-in
# takes the app's code of the next step, the last one it would take: a
# code asked again is a backup code.
def admin_spec_with_codes
  admin = admin_spec_user("admin", nil, false)
  secret = User.find(admin._key).start_two_step
  codes = User.find(admin._key).confirm_two_step(Crypto.totp_generate(secret, DateTime.utc.to_unix, 30))
  [User.find(admin._key), codes]
end

# Its sessions' second step said to be passed at `marked_at` (#687: a code
# lasts SECOND_STEP_SECONDS) — the sessions are SoliDB documents.
def admin_spec_mark_at(user, marked_at)
  owner = user._key
  sessions = @sdbql{
    FOR s IN sessions
    FILTER s.data.second_step_user == #{owner}
    RETURN s
  }
  # The session's data written whole: an UPDATE does not merge into it.
  sessions.each do |session|
    data = session["data"]
    data["second_step_at"] = marked_at
    session_key = session["_key"]
    patch = {"data": data}
    @sdbql{
      UPDATE #{session_key} WITH #{patch} IN sessions
    }
  end
  marks = @sdbql{
    FOR s IN sessions
    FILTER s.data.second_step_user == #{owner}
    RETURN s.data.second_step_at
  }
  assert_eq(marks, [marked_at], "the session's mark")
end

describe("The admin section") do
  before_each() do
    as_guest()
    clear_cookies()
    clear_headers()
  end

  describe("who reaches it") do
    test("a guest is sent to sign in") do
      response = get("/admin")
      assert_eq(res_status(response), 302)
      assert_contains(res_location(response), "/login")
    end

    test("a member is answered 404 everywhere, and the nav has no Admin link") do
      member = admin_spec_user()
      admin_spec_sign_in(member)
      ["/admin", "/admin/customers", "/admin/customers/#{member._key}"].each do |path|
        assert_eq(res_status(get(path)), 404)
      end
      assert_not(res_body(get("/app/account")).contains("data-admin-link"))
    end

    test("a member's POST unlocks nothing") do
      member = admin_spec_user()
      target = admin_spec_user()
      target.locked_at = DateTime.utc.to_unix
      target.failed_attempts = 10
      target.update()
      admin_spec_sign_in(member)
      assert_eq(res_status(post("/admin/customers/#{target._key}/unlock", {})), 404)
      assert_not(User.find(target._key).locked_at.nil?)
      assert_eq(AdminAction.about(target._key).length, 0)
    end

    test("an admin without two-step is sent to turn it on, and changes nothing") do
      admin = admin_spec_user("admin", nil, false)
      target = admin_spec_user()
      admin_spec_sign_in(admin)
      pages = ["/admin", "/admin/customers", "/admin/customers/#{target._key}", "/admin/reports", "/admin/actions"]
      pages.each do |path|
        response = get(path)
        assert_eq(res_status(response), 302, path)
        assert_eq(res_location(response), "/admin/two-step", path)
      end
      unlock = post("/admin/customers/#{target._key}/unlock", {})
      assert_eq(res_location(unlock), "/admin/two-step")
      assert_eq(AdminAction.about(target._key).length, 0)

      page = get("/admin/two-step")
      assert_eq(res_status(page), 200)
      assert_contains(res_body(page), "Turn on two-step sign-in in your account to use the admin.")
      assert_contains(res_body(page), "href=\"/app/account#two-step\" data-turn-on-two-step")
      # Not locked out: the rest of the app still opens.
      assert_eq(res_status(get("/app/account")), 200)
    end

    test("the two-step page: 404 for a member, the section for an admin with two-step, sign-in for a guest") do
      assert_contains(res_location(get("/admin/two-step")), "/login")
      admin_spec_sign_in(admin_spec_user())
      assert_eq(res_status(get("/admin/two-step")), 404)
      admin_spec_sign_in(admin_spec_user("admin"))
      assert_eq(res_location(get("/admin/two-step")), "/admin")
      assert_eq(res_status(get("/admin")), 200)
    end

    test("a session that passed no second step is refused, even once the account has two-step on") do
      admin = admin_spec_user("admin", nil, false)
      target = admin_spec_user()
      # Signed in with the password alone, then two-step turned on behind
      # this session's back (by whoever holds the password, say): turning it
      # on signs that session out (#538), so it reaches no admin page.
      admin_spec_sign_in(admin)
      secret = User.find(admin._key).start_two_step
      codes = User.find(admin._key).confirm_two_step(Crypto.totp_generate(secret, DateTime.utc.to_unix, 30))
      assert(User.find(admin._key).two_step?)
      assert_contains(res_location(get("/admin")), "/login")
      # A session opened by a remembered browser gave no code either: the
      # sign-in that remembered it did, this session did not.
      clear_cookies()
      post(
        "/login",
        {
          "email": admin.email,
          "password": ADMIN_SPEC_PASSWORD,
          "remember_me": "1"
        }
      )
      headers = str(res_headers(post("/login/code", {"code": codes[0]})))
      remembered = headers.split("remember_token=")[1].to_s.split(";")[0]
      assert(remembered.present?, "a remembered browser")
      clear_cookies()
      set_request_cookie("remember_token", remembered)
      ["/admin", "/admin/customers", "/admin/actions"].each do |path|
        response = get(path)
        assert_eq(res_status(response), 302, path)
        assert_eq(res_location(response), "/admin/two-step", path)
      end
      unlock = post("/admin/customers/#{target._key}/unlock", {})
      assert_eq(res_location(unlock), "/admin/two-step")
      assert_eq(AdminAction.about(target._key).length, 0)
      page = get("/admin/two-step")
      assert_eq(res_status(page), 200)
      assert_contains(res_body(page), "type the code of your authenticator app to use the admin")
      assert_contains(res_body(page), "data-admin-code")
      assert_contains(res_body(page), "data-sign-in-again")
      assert_not(res_body(page).contains("data-turn-on-two-step"))

      # The same account, signed in again with its code: the section opens.
      admin_spec_sign_in(User.find(admin._key))
      assert_eq(res_status(get("/admin")), 200)
      assert_eq(res_location(get("/admin/two-step")), "/admin")
    end

    test("a code sign-in opens it for that account only, not for the next one signed in on the browser") do
      admin = admin_spec_user("admin")
      admin_spec_sign_in(admin)
      assert_eq(res_status(get("/admin")), 200)
      # Another admin signs in on the same browser with the password alone:
      # the first one's code does not carry over.
      other = admin_spec_user("admin", nil, false)
      post(
        "/login",
        {"email": other.email, "password": ADMIN_SPEC_PASSWORD}
      )
      assert_eq(res_location(get("/admin")), "/admin/two-step")
      # Two-step then turned on outside this session: the session is signed
      # out (#538), the first admin's code still not carried over.
      secret = User.find(other._key).start_two_step
      User.find(other._key).confirm_two_step(Crypto.totp_generate(secret, DateTime.utc.to_unix, 30))
      assert_contains(res_location(get("/admin")), "/login")
    end

    test("turning two-step on in this session, with a first code, opens it") do
      admin = admin_spec_user("admin", nil, false)
      admin_spec_sign_in(admin)
      assert_eq(res_location(get("/admin")), "/admin/two-step")
      post("/app/account/two-step", {"password": ADMIN_SPEC_PASSWORD})
      secret = User.find(admin._key).pending_two_step
      assert_not_null(secret)
      # A wrong first code turns nothing on, and opens nothing.
      post("/app/account/two-step/confirm", {"code": "000000"})
      assert_eq(res_location(get("/admin")), "/admin/two-step")
      confirmed = post("/app/account/two-step/confirm", {"code": Crypto.totp_generate(
        secret,
        DateTime.utc.to_unix,
        30
      )})
      assert_eq(res_status(confirmed), 200)
      assert(User.find(admin._key).two_step?)
      assert_eq(res_status(get("/admin")), 200)
    end

    test("a code lasts 12 hours (#687): then the admin is closed until the code is typed again, counted") do
      made = admin_spec_with_codes()
      admin = made[0]
      target = admin_spec_user()
      admin_spec_sign_in(admin)
      assert_eq(res_status(get("/admin")), 200, "open: the code just given")
      # The code given 12 hours and a second ago.
      admin_spec_mark_at(admin, DateTime.utc.to_unix - SECOND_STEP_SECONDS - 1)
      assert_eq(res_location(get("/admin")), "/admin/two-step")
      unlock = post("/admin/customers/#{target._key}/unlock", {})
      assert_eq(res_location(unlock), "/admin/two-step")
      assert_eq(AdminAction.about(target._key).length, 0)
      page = get("/admin/two-step")
      assert_eq(res_status(page), 200)
      assert_contains(res_body(page), "data-admin-code")
      # A wrong code: refused, counted, the admin still closed.
      wrong = post("/admin/two-step", {"code": "000000"})
      assert_eq(res_status(wrong), 422)
      assert_contains(res_body(wrong), "That code is not right, or it was already used.")
      assert_eq(TwoStepGuard.find_by("user_id", admin._key).wrong, 1)
      assert_eq(res_location(get("/admin")), "/admin/two-step")
      # The step its enrolment used is spent: refused too.
      secret = Crypto.decrypt(User.find(admin._key).totp_secret, getenv("SOLI_ENCRYPTION_KEY"))
      reused = post("/admin/two-step", {"code": Crypto.totp_generate(secret, DateTime.utc.to_unix, 30)})
      assert_eq(res_status(reused), 422)
      # The right one opens it again, and the count starts again.
      right = post("/admin/two-step", {"code": made[1][0]})
      assert_eq(res_location(right), "/admin")
      assert_eq(res_status(get("/admin")), 200)
      assert_eq(TwoStepGuard.find_by("user_id", admin._key).wrong, 0)
      assert_eq(res_location(get("/admin/two-step")), "/admin")
      assert_eq(res_location(post("/admin/two-step", {"code": "000000"})), "/admin", "open: no code asked")
      # Given 11 hours ago: still open.
      admin_spec_mark_at(admin, DateTime.utc.to_unix - 11 * 3600)
      assert_eq(res_status(get("/admin")), 200)
    end

    test("the code asked again: paused after too many wrong ones; a member gets a 404, a plain admin none of it") do
      made = admin_spec_with_codes()
      admin = made[0]
      admin_spec_sign_in(admin)
      admin_spec_mark_at(admin, DateTime.utc.to_unix - SECOND_STEP_SECONDS - 1)
      guard = TwoStepGuard.of(admin)
      guard.locked_at = DateTime.utc.to_unix
      guard.save
      paused = post("/admin/two-step", {"code": made[1][0]})
      assert_eq(res_status(paused), 429)
      assert_contains(res_body(paused), "Too many wrong codes for this account")
      assert_eq(res_location(get("/admin")), "/admin/two-step", "paused: the right code opened nothing")

      member = admin_spec_user()
      admin_spec_sign_in(member)
      assert_eq(res_status(post("/admin/two-step", {"code": "000000"})), 404)
      assert_eq(TwoStepGuard.find_by("user_id", member._key), nil, "nothing counted for a member")

      plain = admin_spec_user("admin", nil, false)
      admin_spec_sign_in(plain)
      assert_eq(res_location(post("/admin/two-step", {"code": "000000"})), "/admin/two-step")
      assert_eq(res_location(get("/admin")), "/admin/two-step")
      clear_cookies()
      assert_eq(res_status(post("/admin/two-step", {"code": "000000"})), 401, "a guest")
    end

    test("SecondStep.fresh?: the account's own mark, SECOND_STEP_SECONDS long") do
      admin = admin_spec_user("admin")
      now = DateTime.utc.to_unix
      assert_eq(SECOND_STEP_SECONDS, 12 * 3600)
      assert(SecondStep.fresh?(admin._key, now, admin, now))
      assert(SecondStep.fresh?(admin._key, now - SECOND_STEP_SECONDS, admin, now), "to the second")
      assert_not(SecondStep.fresh?(admin._key, now - SECOND_STEP_SECONDS - 1, admin, now), "past it")
      assert_not(SecondStep.fresh?("someone-else", now, admin, now), "another account's")
      assert_not(SecondStep.fresh?(admin._key, nil, admin, now), "no mark")
      assert_not(SecondStep.admin?(nil), "a guest")
      assert_not(SecondStep.admin?(admin_spec_user()), "a member")
    end

    test("an admin sees the overview, and an Admin link in the nav") do
      admin = admin_spec_user("admin")
      admin_spec_sign_in(admin)
      response = get("/admin")
      assert_eq(res_status(response), 200)
      page = res_body(response)
      assert_contains(page, "data-admin=\"dashboard\"")
      assert_contains(page, "data-admin-link")
      assert_contains(page, "data-figure=\"accounts\"")
      # No paid plan left (#1097): no revenue, no Pro, no payments, no Stripe.
      gone_words = [
        "data-site-free",
        "data-figure=\"pro\"",
        "data-figure=\"mrr\"",
        "Stripe",
        "Payments",
        "/admin/payments"
      ]
      gone_words.each do |gone|
        assert_not(page.includes?(gone), gone)
      end
    end
  end

  describe("the overview") do
    test("counts the accounts, the confirmed ones, the new ones and the scores; nothing of a plan") do
      admin = admin_spec_user("admin")
      admin_spec_user()
      unconfirmed = admin_spec_user()
      unconfirmed.confirmed_at = nil
      unconfirmed.update()
      Score.start(admin, Score.blank_source("Counted"))
      now = DateTime.utc.to_unix
      figures = AdminReport.figures(now)
      assert(figures["accounts"] >= 3)
      assert_eq(figures["accounts"] - figures["confirmed"], User.where("doc.confirmed_at == null").count)
      assert(figures["new_week"] >= 3)
      assert(figures["new_month"] >= figures["new_week"])
      assert(figures["scores"] >= 1)
      assert_eq(figures.keys().sort(), [
        "accounts",
        "confirmed",
        "new_month",
        "new_week",
        "scores"
      ])
      assert(AdminReport.signed_up_since(now - 60).count >= 3)
      assert_eq(AdminReport.signed_up_since(now + 60).count, 0)
      admin_spec_sign_in(admin)
      assert_eq(res_status(get("/admin")), 200)
    end

    test("reads its counts together: the overview's queries do not grow with its figures (#689)") do
      admin = admin_spec_user("admin")
      admin_spec_sign_in(admin)
      response = get("/admin")
      assert_eq(res_status(response), 200)
      assert_eq(assigns()["figures"]["accounts"], User.count)
      assert_eq(assigns()["figures"]["scores"], Score.where("doc.trashed_at == null").count)
      # The five counts in one round-trip, then the weeks and the newest.
      assert_max_queries(response, 5)
    end

    test("puts each sign-up in its week, the oldest first") do
      now = 100 * 7 * ADMIN_SPEC_DAY
      weeks = AdminReport.weeks([
        now - 1,
        now - 2,
        now - 8 * ADMIN_SPEC_DAY,
        now - 400 * ADMIN_SPEC_DAY
      ], now)
      assert_eq(weeks.length, 12)
      assert_eq(weeks[11]["count"], 2)
      assert_eq(weeks[10]["count"], 1)
      assert_eq(weeks.map(&:count).sum, 3)
      assert(AdminReport.weekly_signups(DateTime.utc.to_unix).length == 12)
    end
  end

  describe("GET /admin/customers") do
    test("finds an account by address or name, and filters the admins and the unconfirmed") do
      admin = admin_spec_user("admin")
      named = admin_spec_user("member", "Clara Wieck-#{uuid_v4}")
      other = admin_spec_user()
      other.confirmed_at = nil
      other.update()
      admin_spec_sign_in(admin)

      by_name = res_body(get("/admin/customers?q=#{url_encode(named.name.downcase)}"))
      assert_contains(by_name, "data-customer=\"#{named._key}\"")
      assert_not(by_name.contains("data-customer=\"#{other._key}\""))

      by_address = res_body(get("/admin/customers?q=#{url_encode(other.email)}"))
      assert_contains(by_address, "data-customer=\"#{other._key}\"")

      admins = res_body(get("/admin/customers?filter=admins"))
      assert_contains(admins, "data-customer=\"#{admin._key}\"")
      assert_not(admins.contains("data-customer=\"#{named._key}\""))

      unconfirmed = res_body(get("/admin/customers?filter=unconfirmed&q=#{url_encode(other.email)}"))
      assert_contains(unconfirmed, "data-customer=\"#{other._key}\"")
      assert_not(res_body(get("/admin/customers?filter=unconfirmed")).contains("data-customer=\"#{named._key}\""))

      nobody = res_body(get("/admin/customers?q=no-such-account-#{uuid_v4}"))
      assert_contains(nobody, "data-no-customer")
    end

    test("counts each customer's scores out of the trash, a row a customer (#689)") do
      admin = admin_spec_user("admin")
      composer = admin_spec_user("member", "Fanny Mendelssohn-#{uuid_v4}")
      Score.start(composer, Score.blank_source("One"))
      Score.start(composer, Score.blank_source("Two"))
      Score.start(composer, Score.blank_source("Binned")).move_to_trash
      quiet = admin_spec_user("member", "Quiet-#{uuid_v4}")
      assert_eq(AdminReport.score_counts([
        composer,
        quiet,
        admin
      ]), {composer._key: 2})
      assert_eq(AdminReport.score_counts([]), {})
      admin_spec_sign_in(admin)
      response = get("/admin/customers?q=#{url_encode(composer.name.downcase)}")
      assert_eq(assigns()["scores"][composer._key], 2)
      assert_no_n_plus_one(response)
    end

    test("an unknown filter shows everyone, the paid plan's old ones too (#1097)") do
      admin = admin_spec_user("admin")
      admin_spec_sign_in(admin)
      ["nonsense", "pro", "gift", "past_due", "cancelling"].each do |filter|
        page = res_body(get("/admin/customers?filter=#{filter}"))
        assert_eq(assigns()["filter"], "", filter)
        assert_contains(page, "data-customer=\"#{admin._key}\"")
      end
      assert_eq(assigns()["filters"].map(&{ |choice|
        choice[0]
      }), ["unconfirmed", "admins"])
    end
  end

  describe("GET /admin/customers/:id") do
    test("shows the account, with no plan, no Stripe customer and no invoices (#1097)") do
      admin = admin_spec_user("admin")
      customer = admin_spec_user()
      # An account that had a plan once keeps its fields, read by nothing.
      customer.plan = "pro"
      customer.stripe_customer_id = "cus_#{customer._key}"
      customer.update()
      admin_spec_sign_in(admin)
      response = get("/admin/customers/#{customer._key}")
      assert_eq(res_status(response), 200)
      page = res_body(response)
      assert_contains(page, customer.email)
      ["data-plan-badge", "data-gift", "Stripe", "Invoices", "cus_#{customer._key}", "Offer Pro"].each do |gone|
        assert_not(page.contains(gone), gone)
      end
      assert_null(assigns()["invoices"])
    end

    test("answers 404 for an account that does not exist") do
      admin = admin_spec_user("admin")
      admin_spec_sign_in(admin)
      assert_eq(res_status(get("/admin/customers/no-such-key")), 404)
    end
  end

  describe("what an admin changes") do
    test("offers no Pro any more: the old routes answer 404 and keep nothing (#1097)") do
      admin = admin_spec_user("admin")
      customer = admin_spec_user()
      admin_spec_sign_in(admin)
      assert_eq(res_status(post("/admin/customers/#{customer._key}/gift", {"days": "30"})), 404)
      assert_eq(res_status(post("/admin/customers/#{customer._key}/gift/stop", {})), 404)
      assert_eq(res_status(get("/admin/payments")), 404)
      stored = User.find(customer._key)
      assert_null(stored.plan)
      assert_null(stored.plan_gift)
      assert_eq(AdminAction.about(customer._key).length, 0)
      # The lines kept from when Pro was offered still read.
      offered = AdminAction.record(admin, "gift", "user", customer._key, {"days": 30})
      assert_eq(offered.summary, "Offered 30 days of Pro")
      assert_eq(AdminAction.record(admin, "stop_gift", "user", customer._key, {}).summary, "Ended the offer of Pro")
    end

    test("a refused change is not kept as done") do
      customer = admin_spec_user()
      admin_spec_sign_in(admin_spec_user("admin"))
      post("/admin/customers/#{customer._key}/confirm", {})
      assert_eq(AdminAction.about(customer._key).length, 0, "already confirmed")
    end

    test("the account's page and the Activity tab show what the admins did") do
      admin = admin_spec_user("admin")
      customer = admin_spec_user()
      customer.locked_at = DateTime.utc.to_unix
      customer.update()
      admin_spec_sign_in(admin)
      assert_contains(res_body(get("/admin/customers/#{customer._key}")), "Nothing done by an admin yet.")
      post("/admin/customers/#{customer._key}/unlock", {})
      page = res_body(get("/admin/customers/#{customer._key}"))
      assert_contains(page, "data-admin-action=\"unlock\"")
      assert_contains(page, "Unlocked signing in")
      assert_contains(page, admin.email)
      activity = get("/admin/actions")
      assert_eq(res_status(activity), 200)
      assert_contains(res_body(activity), "data-admin-action=\"unlock\"")
      assert_contains(res_body(activity), "/admin/customers/#{customer._key}")
      assert(assigns()["actions"].length >= 1)
      # A member still learns nothing of it.
      admin_spec_sign_in(admin_spec_user())
      assert_eq(res_status(get("/admin/actions")), 404)
    end

    test("an action of an unknown kind is not kept") do
      admin = admin_spec_user("admin")
      refused = AdminAction.record(admin, "delete_everything", "user", admin._key, {})
      assert_eq(refused._errors[0]["field"], "action")
      assert_eq(AdminAction.about(admin._key).length, 0)
      kept = AdminAction.record(admin, "unlock", "user", admin._key)
      assert_null(kept._errors)
      assert_eq(AdminAction.about(admin._key).length, 1)
    end

    test("unlocks signing in and confirms an address") do
      admin = admin_spec_user("admin")
      customer = admin_spec_user()
      customer.locked_at = DateTime.utc.to_unix
      customer.failed_attempts = 10
      customer.confirmed_at = nil
      customer.update()
      admin_spec_sign_in(admin)
      page = res_body(get("/admin/customers/#{customer._key}"))
      assert_contains(page, "data-locked=\"true\"")
      assert_contains(page, "data-confirmed=\"false\"")

      post("/admin/customers/#{customer._key}/unlock", {})
      post("/admin/customers/#{customer._key}/confirm", {})
      again = User.find(customer._key)
      assert(again.locked_at.nil?)
      assert_eq(again.failed_attempts, 0)
      assert(again.confirmed?)
      kept = AdminAction.about(customer._key)
      assert_eq(kept.map(&:action), ["confirm", "unlock"])
      assert_eq(kept[0].details["email"], customer.email)
      assert_eq(kept[0].summary, "Confirmed the address")

      response = post("/admin/customers/#{customer._key}/confirm", {})
      assert_contains(res_body(get(res_location(response))), "confirmed already")
    end

    test("says which lock holds signing in: some networks', or the account's (#539)") do
      admin = admin_spec_user("admin")
      customer = admin_spec_user()
      admin_spec_sign_in(admin)
      assert_contains(res_body(get("/admin/customers/#{customer._key}")), "data-locked=\"false\">Open")
      (0 .. AUTH_MAX_FAILED_ATTEMPTS).each do |_|
        User.find(customer._key).register_failed_attempt("192.0.2.50")
      end
      one = res_body(get("/admin/customers/#{customer._key}"))
      assert_contains(one, "Locked from 1 network: too many wrong passwords from it")
      (0 .. AUTH_MAX_FAILED_ATTEMPTS).each do |_|
        User.find(customer._key).register_failed_attempt("192.0.2.51")
      end
      assert_contains(res_body(get("/admin/customers/#{customer._key}")), "Locked from 2 networks")
      wide = User.find(customer._key)
      wide.account_locked_at = DateTime.utc.to_unix
      wide.update()
      account = res_body(get("/admin/customers/#{customer._key}"))
      assert_contains(account, "Locked for every browser that never signed in to it")
      post("/admin/customers/#{customer._key}/unlock", {})
      assert_not(User.find(customer._key).locked?)
    end
  end

  describe("the words") do
    test("dates") do
      assert_eq(admin_day(nil), "")
      assert_eq(admin_day(1767225600), "Jan 1, 2026")
      assert_eq(admin_day("2026-01-01T10:00:00+00:00"), "Jan 1, 2026")
    end
  end
end
