# Collaboration

[ManageInvitations](../../app/features/collaboration/manage_invitations/manage_invitations.sl)
handles invitations, changes of role, revocation and leaving a score.
The HTTP controller loads the score through its existing policy and maps the
result to the share page, a redirect or an error. The use case also checks
ownership and trash state when called directly.

| Action | Who can do it | Effect |
| --- | --- | --- |
| Invite or change a role | Owner | Grant read or write access, refresh room access, then notify the recipient. |
| Revoke | Owner | Remove the specified invitation only if it belongs to this score. Refresh room access. |
| Leave | Invited person | Remove only their own invitation and refresh room access. |

## Quotas and delivery

ScoreShare handles persistence and the daily allowance. Each invitation,
including a change of role, reserves one slot. A rejected invitation returns
one slot even when several requests arrived in the same second. Revoking a
share or leaving a score keeps the original invitation in the count.

[ScoreInvitationDelivery](../../app/services/score_invitation_delivery.sl)
implements the InvitationDelivery port, bound in [config/adapters.sl](../../config/adapters.sl).
Room access is refreshed before notifications so that a former editor loses
write access immediately. Existing accounts receive an in-app notification.
Email preferences apply independently. If sending fails, access remains
granted and the owner sees a notice asking them to send the link.

Link visibility and link rotation remain separate operations. Saving a
[composition](composition.md) continues to use the score's effective access.

## Checks

```sh
soli test app/features/collaboration tests/controllers/sharing_spec.sl tests/models/concurrent_writes_spec.sl
SOLI_TEST_SERVER_DEV=1 soli test tests/mail --no-coverage
```
