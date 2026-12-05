# Whether THIS session passed a second step (#544): the admin section asks
# for it, not merely for an account that could. Since #1258 that step is a
# passkey — unlocked by its owner's screen lock, PIN or fingerprint, and
# bound to this site, so a page that imitates it gets nothing from it. The
# code of an authenticator app no longer opens the admin: typed into a page
# that imitates this one, it opens it for whoever reads it.
#
# The mark is set where a passkey answered, and nowhere else: a sign-in
# with a passkey (PasskeySessionsController#create), and the passkey asked
# again by the admin's own page (AdminPasskeyController#create). It names
# the account, so one account's passkey never opens the admin to the next
# one signed in on the same browser.
#
# It lasts SECOND_STEP_SECONDS (#687): a session left open for days does
# not keep the admin open with a passkey shown once; it is asked again. And
# it holds only while the account still has the passkey that set it.
#
# What an admin may do outside the admin section — take away anyone's
# section or comment, read a hidden section (#444) — asks the same of the
# session (`admin?`, #687): an admin's password alone does not do it.
const SECOND_STEP_SECONDS = 12 * 3600

class SecondStep
  # `user`'s `passkey` answered in this session.
  static def mark(user, passkey)
    session_set("second_step_user", user._key)
    session_set("second_step_at", DateTime.utc.to_unix)
    session_set("second_step_passkey", passkey._key)
  end

  # `user` showed a passkey in this session, less than SECOND_STEP_SECONDS
  # ago, and still has it: removing the passkey closes what it opened.
  static def passed?(user)
    return false if user.nil?

    now = DateTime.utc.to_unix
    return false unless SecondStep.fresh?(session_get("second_step_user"), session_get("second_step_at"), user, now)

    passkey = Passkey.find_by("_key", session_get("second_step_passkey").to_s) rescue nil
    !passkey.nil? && passkey.user_id == user._key
  end

  # The mark (`marked_user`, `marked_at`) is `user`'s and still good at `now`.
  static def fresh?(marked_user, marked_at, user, now)
    return false if marked_at.nil? || marked_user.to_s != user._key

    now - marked_at.to_s.to_i <= SECOND_STEP_SECONDS
  end

  # `user` is an admin acting as one: an admin whose session passed the
  # second step. False for a guest (nil).
  static def admin?(user)
    !user.nil? && user.admin? && SecondStep.passed?(user)
  end
end
