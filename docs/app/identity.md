# Identity

[ChangeEmail](../../app/features/identity/change_email/change_email.sl)
checks the account's password, second factor when enabled, rate limits and
requested address. The account controller maps the resulting EmailChangeResult
to an HTTP status or redirect. The confirmation controller handles IP limits
and renews the session only for the browser signed in to the changed account.

[EmailChangeDelivery](../../app/services/email_change_delivery.sl) sends the
confirmation link first and then alerts the current address. If delivery of
the link fails, [SoliDbEmailChanges](../../app/services/soli_db_email_changes.sl)
clears only the request matching that token's digest.

Opening the link previews the request. Confirmation rechecks the digest,
address and expiry in the update that advances the session version. Revoking
access tokens and moving score shares happen after that write. Revisiting
a used link shows the confirmed address and leaves any later request alone.

## Passwords

[ChangePassword](../../app/features/identity/change_password/change_password.sl)
applies the registration password policy and checks confirmation for both
flows. The account page also requires the current password and limits guesses.
The recovery form requires a valid link. User checks the digest and expiry
again in the SoliDB update that sets the password, consumes the link, confirms
the mailbox and advances the session version. Only a successful reset revokes
passkeys. Two-step sign-in still requires its second factor after a reset.
