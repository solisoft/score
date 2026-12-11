# The editor's keys of one's own (#1030), kept on the account: PUT as JSON,
# kept whole or refused whole, sent back to the editor's page, in the data
# export; nobody else's, and not without signing in.

const SHORTCUTS_SPEC_PASSWORD = "correct horse battery"

def shortcuts_spec_user
  user = User.new()
  user.email = "shortcuts-#{uuid_v4}@example.com"
  user.set_password(SHORTCUTS_SPEC_PASSWORD)
  user.confirmed_at = DateTime.utc.to_unix
  user.save
  User.find(user._key)
end

def shortcuts_spec_sign_in(user)
  clear_cookies()
  post(
    "/login",
    {"email": user.email, "password": SHORTCUTS_SPEC_PASSWORD}
  )
end

describe("The editor's keys of one's own") do
  test("are kept on the account, and replaced whole") do
    user = shortcuts_spec_user()
    shortcuts_spec_sign_in(user)
    kept = put("/app/account/shortcuts", {"shortcuts": {
      "tie": "Y",
      "undo": "Ctrl+Alt+Shift+Z",
      "add-bar": "]"
    }})
    assert_eq(res_status(kept), 200)
    assert_eq(res_json(kept)["shortcuts"]["tie"], "Y")
    assert_eq(
      EditorShortcuts.of(User.find(user._key)),
      {
        "tie": "Y",
        "undo": "Ctrl+Alt+Shift+Z",
        "add-bar": "]"
      }
    )
    put("/app/account/shortcuts", {"shortcuts": {"play": "F2"}})
    assert_eq(EditorShortcuts.of(User.find(user._key)), {"play": "F2"})
    cleared = put("/app/account/shortcuts", {"shortcuts": {}})
    assert_eq(res_status(cleared), 200)
    assert_eq(EditorShortcuts.of(User.find(user._key)), {})
  end

  test("are refused whole when one is not a key or not an action, and nothing is kept") do
    user = shortcuts_spec_user()
    shortcuts_spec_sign_in(user)
    put("/app/account/shortcuts", {"shortcuts": {"tie": "Y"}})
    refused = [
      {"tie": "Y", "slur": "Ctrl+"},
      {"tie": "two words"},
      {"Tie": "Y"},
      {"tie": 5},
      {"tie": "Shift+Ctrl+Y"},
      {"<script>": "Y"},
      "tie=Y",
      nil
    ]
    refused.each do |wanted|
      response = put("/app/account/shortcuts", {"shortcuts": wanted})
      assert_eq(res_status(response), 422, wanted.to_s)
      assert(res_json(response)["error"].length > 0)
    end
    many = {}
    (0 ... EDITOR_SHORTCUTS_MAX + 1).each do |i|
      many["act-#{"a" * (i % 20 + 1)}#{i}".replace("0", "z").replace("1", "o")] = "F2"
    end
    assert_eq(res_status(put("/app/account/shortcuts", {"shortcuts": many})), 422)
    assert_eq(EditorShortcuts.of(User.find(user._key)), {"tie": "Y"}, "the keys kept before stay")
  end

  test("are each person's own, and are not kept without signing in") do
    owner = shortcuts_spec_user()
    other = shortcuts_spec_user()
    shortcuts_spec_sign_in(owner)
    put("/app/account/shortcuts", {"shortcuts": {"tie": "Y"}})
    shortcuts_spec_sign_in(other)
    assert_eq(EditorShortcuts.of(User.find(other._key)), {})
    clear_cookies()
    response = put("/app/account/shortcuts", {"shortcuts": {"tie": "U"}})
    assert(res_status(response) != 200)
    assert_eq(EditorShortcuts.of(User.find(owner._key)), {"tie": "Y"})
  end

  test("reach the editor's page, and nobody else's keys do") do
    user = shortcuts_spec_user()
    shortcuts_spec_sign_in(user)
    put("/app/account/shortcuts", {"shortcuts": {"tie": "Y"}})
    score = Score.start(user, Score.blank_source("Keys"))
    response = get("/app/scores/#{score._key}")
    assert_eq(res_status(response), 200)
    page = res_body(response)
    assert_contains(page, "\"shortcuts\":{\"tie\":\"Y\"}")
    assert_contains(page, "/app/account/shortcuts")
    assert_contains(page, "data-keys-rebind")
    fresh = shortcuts_spec_user()
    shortcuts_spec_sign_in(fresh)
    mine = Score.start(fresh, Score.blank_source("Mine"))
    assert_contains(res_body(get("/app/scores/#{mine._key}")), "\"shortcuts\":{}")
  end

  test("go with the data export") do
    user = shortcuts_spec_user()
    assert_null(user.keep_shortcuts({"tie": "Y"}))
    assert_eq(AccountExport.account(User.find(user._key), DateTime.utc.to_unix)["editor_shortcuts"], {"tie": "Y"})
    assert_eq(EditorShortcuts.of(nil), {})
  end
end
