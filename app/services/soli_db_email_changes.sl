class SoliDbEmailChanges implements Identity::EmailChanges
  # Only cancel the request we saw. A failing mail delivery can finish
  # after another request has already replaced its link.
  def cancel(user, digest) -> Bool
    return false if digest.blank?

    key = user._key
    written = @sdbql{
      FOR u IN users
      FILTER u._key == #{key} AND u.email_change_digest == #{digest}
      UPDATE u WITH {email_change_to: null, email_change_digest: null, email_change_sent_at: null} IN users
      RETURN NEW._key
    }
    throw "SoliDbEmailChanges#cancel: #{written}" if type(written) == "string"

    user.reload
    written.length > 0
  end

  # Verify that this exact request is still pending when advancing the
  # session version. A cancelled or superseded link cannot change the user.
  def finish(user) -> String
    digest = user.email_change_digest
    address = user.email_change_to
    return "unknown" if digest.blank? || address.blank?
    return this.cancel(user, digest) ? "taken" : "unknown" unless User.find_by("email", address).nil?

    key = user._key
    now = DateTime.utc.to_unix
    since = now - EMAIL_CHANGE_TTL
    written = @sdbql{
      FOR u IN users
      FILTER u._key == #{key} AND u.email_change_digest == #{digest} AND u.email_change_to == #{address}
      FILTER u.email_change_sent_at != null AND u.email_change_sent_at >= #{since}
      UPDATE u WITH {
        email: #{address}, confirmed_at: #{now}, email_changed_digest: #{digest},
        email_change_to: null, email_change_digest: null, email_change_sent_at: null,
        reset_token_digest: null, reset_sent_at: null, remember_token_digest: null,
        session_version: (u.session_version == null ? 0 : u.session_version) + 1
      } IN users
      RETURN NEW._key
    }
    throw "SoliDbEmailChanges#finish: #{written}" if type(written) == "string"
    return "unknown" if written.length == 0

    user.reload
    user.revoke_access
    "changed"
  end
end
