# The site is free (#699), and the paid plan is gone from the code (#1097):
# no page of the site or of the app, in either language, offers a plan, a
# price or a way to pay, and no message sends anyone to Pricing. The words
# looked for are those the plans put on the pages (#393); the changelog keeps
# its history and is left out. The old addresses still answer: /pricing a 301
# home, the checkout, the portal and Stripe's webhook a 404 that changes
# nothing. Every account has today's limits (Limits), over HTTP too.

const FREE_PASSWORD = "correct horse battery"
const FREE_WAV = "RIFF....WAVEfmt data of a short take"

# What a page that offers a plan says, in English and in French.
const FREE_OFFERS = [
  "href=\"/pricing\"",
  "href=\"/fr/pricing\"",
  "/app/billing/",
  ">Pricing<",
  ">Tarifs<",
  "Upgrade",
  "Passer à Pro",
  "Compare the plans",
  "Comparer les offres",
  "with Pro",
  "avec Pro",
  "See Pro",
  "Voir Pro",
  "the Free plan",
  "l'offre Gratuit",
  "Manage billing",
  "Gérer la facturation",
  "€"
]

def free_user
  user = User.new()
  user.email = "free-#{uuid_v4}@example.com"
  user.set_password(FREE_PASSWORD)
  user.confirmed_at = DateTime.utc.to_unix
  user.save
  User.find(user._key)
end

def free_sign_in(user)
  clear_cookies()
  post(
    "/login",
    {"email": user.email, "password": FREE_PASSWORD}
  )
end

# `user`'s take on `score`'s `track`, sent as the editor sends one.
def free_upload(score, track)
  boundary = "----soli-free-spec"
  fields = {
    "track": track,
    "name": "Voice",
    "offset": "0",
    "rate": "1",
    "duration": "2"
  }
  payload = ""
  fields.keys.each do |key|
    payload = payload + "--#{boundary}\r\nContent-Disposition: form-data; name=\"#{key}\"\r\n\r\n#{fields[key]}\r\n"
  end
  payload = payload + "--#{boundary}\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"take.wav\"\r\n"
  + "Content-Type: audio/wav\r\n\r\n#{FREE_WAV}\r\n--#{boundary}--\r\n"
  set_header("Content-Type", "multipart/form-data; boundary=#{boundary}")
  answer = post("/app/scores/#{score._key}/takes", payload)
  clear_headers()
  answer
end

# The paid plan's checkout, portal and way back from Stripe answer 404 to
# `who`.
def free_billing_gone(who)
  assert_eq(res_status(post("/app/billing/checkout", {"interval": "monthly"})), 404, who)
  assert_eq(res_status(post("/app/billing/portal", {})), 404, who)
  assert_eq(res_status(get("/app/billing/done?session_id=cs_forged")), 404, who)
end

# The offers `path` answers with: [] when it offers none. A word such as
# "Pro" alone is looked for apart from the others: as a word, not inside
# "Process" or "gemini-2.5-pro".
def free_offers_on(path)
  response = get(path)
  assert_eq(res_status(response), 200, path)
  page = res_body(response)
  found = FREE_OFFERS.filter do |offer|
    page.contains(offer)
  end
  found.push("the word Pro") if Regex.matches("[^A-Za-z0-9_./-]Pro[^A-Za-z0-9_-]", page)
  found.map do |offer|
    "#{path}: #{offer}"
  end
end

describe("A free site (#699)") do
  before_each() do
    as_guest()
    clear_cookies()
    clear_headers()
  end

  test("no page of the site offers a plan, in English or in French") do
    paths = [
      "/",
      "/fr",
      "/guide",
      "/fr/guide",
      "/syntax",
      "/embed",
      "/limits",
      "/fr/limits",
      "/claude",
      "/examples",
      "/sections",
      "/playground",
      "/login",
      "/signup",
      "/fr/signup"
    ]
    offers = paths.map do |path|
      free_offers_on(path)
    end.flatten()
    assert_eq(offers, [])
  end

  test("no page of the app offers one either: the start page, the editor, sharing, the account") do
    user = free_user()
    score = Score.start(user, Score.blank_source("Free for all"))
    free_sign_in(user)
    paths = ["/app", "/app/account", "/app/scores/#{score._key}", "/app/scores/#{score._key}/share"]
    offers = paths.map do |path|
      free_offers_on(path)
    end.flatten()
    assert_eq(offers, [])
    set_request_cookie("locale", "fr")
    french = ["/app", "/app/account"].map do |path|
      free_offers_on(path)
    end.flatten()
    assert_eq(french, [])
  end

  test("the check finds an offer where there is one") do
    # The account page with its plans back on (as before #699) would be caught.
    old_account = "<a href=\"/pricing\">Compare the plans</a> <button>Upgrade: 6 € a month</button> (Pro)"
    caught = FREE_OFFERS.filter do |offer|
      old_account.contains(offer)
    end
    assert_eq(caught, [
      "href=\"/pricing\"",
      "Upgrade",
      "Compare the plans",
      "€"
    ])
    assert(Regex.matches("[^A-Za-z0-9_./-]Pro[^A-Za-z0-9_-]", old_account))
    assert_not(Regex.matches("[^A-Za-z0-9_./-]Pro[^A-Za-z0-9_-]", "Process google/gemini-2.5-pro ProMIDI"))
  end

  test("the editor is told every track records, and given no way to Pricing") do
    user = free_user()
    score = Score.start(user, Score.blank_source("Tracks"))
    free_sign_in(user)
    listed = res_json(get("/app/scores/#{score._key}/takes"))
    assert_eq(listed["tracks_allowed"], SCORE_TAKE_TRACKS)
    assert_eq(listed["tracks_allowed"], listed["tracks"])
    assert_not(listed.keys().includes?("pricing"))
  end

  describe("the paid plan's old addresses (#1097)") do
    test("GET /pricing answers 301 to the home page, in the page's language") do
      response = get("/pricing")
      assert_eq(res_status(response), 301)
      assert_eq(res_location(response), "/")
      assert_eq(res_body(response), "")
      french = get("/fr/pricing")
      assert_eq(res_status(french), 301)
      assert_eq(res_location(french), "/fr")
    end

    test("Pricing is linked from no page: neither the header, the footer, nor the changelog") do
      guide = res_body(get("/guide"))
      assert_not(guide.contains("href=\"/pricing\""), "the guide links no Pricing")
      assert_not(guide.contains(">Pricing</a>"))
      changelog = res_body(get("/changelog"))
      assert_not(changelog.contains("href=\"/pricing\""), "old entries link the home page instead")
      assert_not(res_body(get("/fr/guide")).contains(">Tarifs</a>"))
    end

    test("checkout, the portal and the way back from Stripe: 404, signed in or not, nothing written") do
      user = free_user()
      free_billing_gone("a guest")
      free_sign_in(user)
      free_billing_gone("signed in")
      stored = User.find(user._key)
      assert_null(stored.stripe_customer_id)
      assert_null(stored.plan)
    end

    test("Stripe's webhook: 404, and a signed event sets no plan") do
      user = free_user()
      event = {
        "id": "evt_forged",
        "type": "customer.subscription.created",
        "data": {"object": {
          "id": "sub_forged",
          "status": "active",
          "metadata": {"user_key": user._key, "plan": "pro"}
        }}
      }
      set_header("Stripe-Signature", "t=1,v1=forged")
      set_header("Content-Type", "application/json")
      response = post("/webhooks/stripe", event.to_json)
      clear_headers()
      assert_eq(res_status(response), 404)
      assert_null(User.find(user._key).plan)
    end
  end

  describe("today's limits, over HTTP") do
    test("every audio track records, past 50 MB of takes") do
      owner = free_user()
      score = Score.start(owner, Score.blank_source("Duet"))
      ScoreTake.create({
        "score_id": score._key,
        "user_id": owner._key,
        "track": 3,
        "size": 60000000,
        "created_at": DateTime.utc.to_unix
      })
      free_sign_in(owner)
      assert_eq(res_json(get("/app/scores/#{score._key}/takes"))["tracks_allowed"], 4)
      assert_eq(res_status(free_upload(score, "2")), 201)
      assert_eq(res_status(free_upload(score, "4")), 201)
      assert_eq(ScoreTake.where({"score_id": score._key}).count, 3)
      # Out of range is refused as it always was, with no way to Pricing.
      refused = free_upload(score, "5")
      assert_eq(res_status(refused), 422)
      assert_eq(res_json(refused), {"error": "Choose an audio track from 1 to 4."})
      assert_eq(ScoreTake.where({"score_id": score._key}).count, 3)
    end

    test("a score is shared with a fourth and a fifth person, and the page offers no plan") do
      owner = free_user()
      score = Score.start(owner, Score.blank_source("Quintet"))
      free_sign_in(owner)
      ["one", "two", "three", "four", "five"].each do |name|
        invited = post(
          "/app/scores/#{score._key}/invitations",
          {"email": "#{name}-#{uuid_v4}@example.com", "role": "read"}
        )
        assert_eq(res_status(invited), 302)
      end
      assert_eq(ScoreShare.of(score).length, 5)
      assert_not(res_body(get("/app/scores/#{score._key}/share")).includes?("data-upgrade"))
    end

    test("an account that had a plan once is deleted like any other") do
      user = free_user()
      user.plan = "pro"
      user.stripe_customer_id = "cus_#{user._key}"
      user.stripe_subscription_id = "sub_#{user._key}"
      user.update()
      free_sign_in(user)
      response = request("DELETE", "/app/account", {"password": FREE_PASSWORD}, {})
      assert_eq(res_status(response), 302)
      assert_null(User.find_by("_key", user._key))
    end

    test("the export names no plan") do
      user = free_user()
      user.plan = "pro"
      user.update()
      shown = AccountExport.account(User.find(user._key), DateTime.utc.to_unix)
      assert_not(shown.keys().includes?("plan"))
      assert_eq(shown["email"], user.email)
    end
  end
end
