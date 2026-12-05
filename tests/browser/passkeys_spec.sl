# Passkeys in a real browser (#1258), with Chrome's virtual authenticator (a
# platform passkey that verifies the person without asking): one added from
# the account page, then signing in with it from the sign-in page, then the
# admin opened with it. A passkey is made for a site's name, never an IP:
# the pages are opened at localhost, not at the address the runner uses.

const PASSKEY_BROWSER_PASSWORD = "correct horse battery"

def passkey_browser_user(role)
  user = User.new()
  user.email = "passkey-browser-#{uuid_v4}@example.com"
  user.role = role
  user.set_password(PASSKEY_BROWSER_PASSWORD)
  user.confirmed_at = DateTime.utc.to_unix
  user.save
  User.find_by("email", user.email)
end

# The site at localhost, on the runner's port.
def passkey_browser_origin
  visit("/limits")
  "http://localhost:#{evaluate("location.port")}"
end

# Waits, ten seconds at most, for the page's path to be `path`.
def passkey_browser_at(path)
  tries = 0
  while tries < 100 && evaluate("location.pathname") != path
    sleep(0.1)
    tries = tries + 1
  end
  assert_eq(evaluate("location.pathname"), path)
end

# Signed in at `origin` with the password, through the sign-in form.
def passkey_browser_password(origin, user)
  visit("#{origin}/login")
  fill_in("#email", user.email)
  fill_in("#password", PASSKEY_BROWSER_PASSWORD)
  evaluate("document.querySelector('form.auth-form button[type=\"submit\"]').click()")
  passkey_browser_at("/app")
end

def passkey_browser_sign_out(origin)
  visit("#{origin}/app/account")
  evaluate("document.querySelector('form[action=\"/logout\"] button').click()")
  passkey_browser_at("/login")
end

describe("Passkeys, in a browser") do
  before_each() do
    logout()
  end

  test("added from the account page, it signs in with no password, and opens the admin") do
    user = passkey_browser_user("admin")
    origin = passkey_browser_origin
    authenticator = virtual_authenticator()
    passkey_browser_password(origin, user)

    visit("#{origin}/app/account#passkeys")
    wait_for("[data-passkeys-ready] [data-passkey-add]")
    evaluate("document.querySelector('#passkeys details').open = true")
    fill_in("#passkeys input[name=\"name\"]", "Test laptop")
    fill_in("#passkey_password", PASSKEY_BROWSER_PASSWORD)
    evaluate("document.querySelector('[data-passkey-add] button[type=\"submit\"]').click()")
    wait_for("[data-passkey-list]")
    assert_contains(evaluate("document.body.innerText"), "Passkey “Test laptop” added.")
    assert_eq(Passkey.of(user).map(&:name), ["Test laptop"])
    assert_eq(virtual_credentials(authenticator).length, 1, "the browser keeps the passkey")

    # Signed in with the password alone, the admin asks the passkey.
    visit("#{origin}/admin")
    passkey_browser_at("/admin/passkey")
    wait_for("[data-passkeys-ready] [data-passkey-admin]")
    click("[data-passkey-admin]")
    passkey_browser_at("/admin")
    wait_for("[data-admin=\"dashboard\"]")

    # Signed out, the passkey alone signs in, and the admin opens at once.
    passkey_browser_sign_out(origin)
    wait_for("[data-passkeys-ready] [data-passkey-sign-in]")
    click("[data-passkey-sign-in]")
    passkey_browser_at("/app")
    visit("#{origin}/admin")
    wait_for("[data-admin=\"dashboard\"]")
    assert_eq(Passkey.of(user)[0].sign_count > 0, true, "the passkey was used")
    assert_no_page_errors()
  end

  test("a wrong password adds nothing, and says so") do
    user = passkey_browser_user("member")
    origin = passkey_browser_origin
    authenticator = virtual_authenticator()
    passkey_browser_password(origin, user)
    visit("#{origin}/app/account#passkeys")
    wait_for("[data-passkeys-ready] [data-passkey-add]")
    evaluate("document.querySelector('#passkeys details').open = true")
    fill_in("#passkey_password", "not my password")
    evaluate("document.querySelector('[data-passkey-add] button[type=\"submit\"]').click()")
    wait_for("[data-passkey-error]:not([hidden])")
    assert_eq(evaluate("document.querySelector('[data-passkey-error]').textContent"), "That is not your password.")
    assert_eq(Passkey.of(user).length, 0)
    assert_eq(virtual_credentials(authenticator).length, 0, "no passkey made")
  end

  test("a passkey the site does not know signs nobody in") do
    origin = passkey_browser_origin
    virtual_authenticator()
    visit("#{origin}/login")
    wait_for("[data-passkeys-ready] [data-passkey-sign-in]")
    click("[data-passkey-sign-in]")
    # The authenticator holds no passkey for the site: the browser's refusal
    # is the person's own, nothing to say; the page stays.
    sleep(1)
    assert_eq(evaluate("location.pathname"), "/login")
    assert_eq(evaluate("document.querySelector('[data-passkey-sign-in]').disabled"), false)
  end
end
