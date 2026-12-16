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

## Visibility and links

[ManageLinks](../../app/features/collaboration/manage_links/manage_links.sl)
changes visibility or rotates a link. ScorePolicy and both collaboration
use cases use Score.shareable_by? to restrict changes to the owner of a
score outside the trash. SoliDB checks the trash state again in the update.
If another request trashed the score first, the link and revision stay
unchanged and the controller answers 404.

[ScoreRoomAccess](../../app/services/score_room_access.sl) implements the
RoomAccess port shared by invitations and links. After a successful write,
it rechecks active connections against the updated permissions. Rotating a
link invalidates the old address while preserving individual invitations.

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

Saving a [composition](composition.md) uses the score's effective access.

## Comment threads

[ManageComments](../../app/features/collaboration/manage_comments/manage_comments.sl)
handles starting a thread, replying, resolving, reopening, editing and
deleting messages. The controller builds a CommentCommand from the route
and the submitted fields. ScoreThread and ScoreComment persist the changes
through Soli models.

The owner and people with read or write invitations can participate.
A public link alone grants no comment access. Each thread must belong to
the selected score, and each message to that thread and score. Only the
author may change or delete a message.

[ScoreCommentDelivery](../../app/services/score_comment_delivery.sl)
notifies participants about new messages and mentions. Every successful
change also sends the room the same thread snapshot returned to the caller.
Deleting the last message sends the removed thread ID instead. Refused
changes trigger neither notification nor broadcast.

## Checks

```sh
soli test app/features/collaboration tests/controllers/sharing_spec.sl tests/models/concurrent_writes_spec.sl
soli test tests/controllers/comments_spec.sl tests/controllers/notifications_spec.sl
bin/test-browser tests/browser/comments_spec.sl tests/browser/comments_follow_spec.sl
SOLI_TEST_SERVER_DEV=1 soli test tests/mail --no-coverage
```
