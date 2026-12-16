# Composition

## Creating a score

[Composition::CreateScore](../../app/features/composition/create_score/create_score.sl)
accepts a CreateScoreCommand. The caller supplies the authenticated owner
and the sender used to count engravings. The use case preserves a title
already in the LilyPond header and fills a missing one from the supplied
title. It checks the resulting source and title lengths before engraving.

| Entry point | Empty source | Unfinished notation |
| --- | --- | --- |
| New score in the editor | Start a blank score | Allow a draft |
| MCP `create_score` | Start a blank score | Refuse |
| Section, audio transcription or photo import, including MCP photo results | Refuse | Allow a draft |

All paths enforce engraving and account limits. SoliDbNewScores implements
the NewScores port through Score.start. It returns a CreateScoreResult
with the new ID, title and revision on success. Each caller builds its own
URL or error response. Audio imports also link the transcription to the ID.

## Saving a revision

The editor and MCP both call [Composition::SaveScore](../../app/features/composition/save_score/save_score.sl).
They look up the score, construct an immutable SaveScoreCommand and translate
the ScoreSaveResult into their own protocol. Only the HTTP controller chooses
HTTP status codes.

| Boundary | Responsibility |
| --- | --- |
| Composition | Check write access, apply the requested engraving policy, save one revision and deliver ScoreSaved on success. |
| Notation | ScoreNotationCheck checks the engraving allowance through ScoreSvg for both callers. MCP updates require readable music. An editor may still save a draft with unfinished syntax. |
| History | SoliDbRevisionStore implements RevisionStore. ScoreVersion keeps snapshots and limits the number of conflict copies. |
| Collaboration and notifications | ScoreSaveDelivery sends room updates, follows comment anchors and notifies collaborators. MCP treats room and notification failures as best effort. |

All four ports are bound in [config/adapters.sl](../../config/adapters.sl).
The store keeps a snapshot when due, then updates the score only if the stored
revision still matches. If another writer won, the store reloads the winning
revision and handles the losing draft as a conflict. The snapshot and the
conditional update are separate database operations.

Delivery is synchronous because the editor needs moved threads in its response.
It runs after the conditional write. Delivery failure cannot undo that write.
There is no durable event queue.

The context check in soli.toml covers qualified references to other modules.
Existing top-level models and services remain shared. The slice check keeps
future features from reaching into this one.

## Checks

Run these from the project root with Soli 3.7.3.

```sh
soli lint --architecture
soli lint --duplicates --min-statements 4
soli test app/features/composition tests/controllers/app_scores_spec.sl tests/controllers/mcp_spec.sl
```
