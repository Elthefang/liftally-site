Liftally website administrator import — prepared, NOT DEPLOYED

See DEPLOYMENT.txt for the reviewed release scope, configured cloud settings, manual acceptance,
publication order, rollback and private-retention policy. It supersedes earlier
local-only deployment notes. No App or existing backend service is modified.

Website: /plan-week, shared Insert from Link field.
Admin editor: /admin-wot, authorized through /api/admin-wot/access.
Local preview: http://localhost:8784/plan-week
The local preview uses a separate private file store; cloud expiry does not remove
local files. Existing localhost Firebase Auth configuration is retained.

WOT sharing links import directly. Admin Facebook Reel links read public caption
metadata only; unavailable captions offer pasted-text fallback. No video/audio
processing is claimed. Draft review and explicit confirmation precede publishing
through the existing WOT share service. Raw source is not part of public snapshots.

Every API action validates the Firebase token, revoked-token state and UID allow-list.
Missing weights/sets/reps are never invented. AI evidence must match the source.
A saved draft version is required; stale edits cannot overwrite newer saves.
Known publish IDs resume readback; ambiguous create timeouts are locked to avoid
blind duplicate publication. Human reconciliation is required for uncertain results.

Dependencies are locked for Node 22. The database-types override avoids a transitive
utility release requiring Node 24. No package lifecycle scripts were run to prepare
this lockfile. Existing App/functions dependencies remain untouched.

Manual acceptance belongs to the user. No new automated or browser test result is
claimed for this release preparation. Historical fixtures remain outside production
uploads and are not evidence of the latest real AI/App end-to-end behavior.
