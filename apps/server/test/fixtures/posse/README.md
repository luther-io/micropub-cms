# Cloudflare deployment evidence

## Capture status (2026-12-14)

`workers-build-started.json` and `workers-build-succeeded.json` are sanitized Queue message bodies from one live CMS publication. Identifiers and names are substitutes. Timestamps share a fixed offset. Only the branch and trigger source are retained from `buildTriggerMetadata`.

`history.json` contains field projections from the Workers Builds and Pages deployment **REST APIs**. These are controls for comparing incoming messages, not Queue or webhook fixtures. Pages callbacks and non-success Workers events other than start remain unverified.

### What the live hook produced

- Both events matched the configured Worker and subscription. Match `metadata.accountId` and `source.workerName` against trusted configuration. Accept only the expected subscription and schema. Never release a check from `build.started`.
- The build UUID matched the REST record. **Both messages said `push_event` while REST said `deploy_hook` and included a hook.** Do not filter hook builds using the message's `buildTriggerSource`.
- Success was `type: cf.workersBuilds.worker.build.succeeded`, `status: stopped`, `buildOutcome: success`. The Queue and REST creation and stop times matched. Use `payload.createdAt` for the earliest cutoff: the CMS wait began 297 ms before creation, and the build only entered `running` 20.816 seconds later.
- The start and success had distinct Queue IDs and the same `payload.buildUuid`. Each retained its message ID, build UUID and event timestamp on redelivery. Deduplicate qualifying successes by mapped source and build UUID. Do not consume that key on start. Independent duplicate emissions remain untested.
- A 100% deployment appeared about four seconds before the build stopped. The message contained no deployment ID, version ID or production flag. Deployment and version annotations only contained `workers/triggered_by`. **The success message alone cannot prove production deployment.** Keep this fixture as a negative case for an adapter without independent deployment evidence.

| Observation                                                                                                                                           | Implication                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A deploy hook and a Git push both built `main` successfully. Both builds ended with `status: stopped`.                                                | Check the outcome separately. Neither the branch nor the trigger proves a production deployment. A hook alone does not establish that the CMS called it. |
| Both build windows contained a 100% Worker deployment. Neither deployment nor its version exposed a matching build UUID in the annotations inspected. | Do not associate a deployment by timestamp alone. Verify a build-to-live-version identifier before enabling this source.                                 |
| A Pages preview and a production deployment both ended at `deploy / success`. Production and preview builds also failed.                              | Require the mapped project, production environment and successful deploy stage together.                                                                 |

## Reproduce Workers Builds capture

1. Create an isolated Queue with 24-hour retention and an HTTP pull consumer. Do not attach the CMS. Create an event subscription with `source.type: workersBuilds.worker` and `source.worker_name` set to the website Worker.
2. Subscribe to `build.started`, `build.succeeded`, `build.failed` and `build.canceled`. Cloudflare accepted these short names and rejected the fully qualified message types in the subscription request.
3. Record the time of a normal CMS-triggered website build. Compare the resulting messages with the build history for that Worker. For preview, failed and canceled cases use a controlled test project, never break a production build to produce a sample.
4. Pull a batch. Compare the event source, build UUID, creation time, trigger source and outcome with the build record. Compare the active deployment and version independently. Let one message's visibility timeout elapse, pull again and compare identity across deliveries before acknowledging it. Redelivery tests transport retries, not duplicate upstream notifications.
5. Save only allowlisted fields with consistent substitute IDs and shifted timestamps. Omit raw envelopes, credentials, headers, commands, environment variables, identities, repository details and commit messages. Remove the temporary subscription, consumer and Queue after capture.

## Reproduce Pages capture

On a controlled Pages project, configure project update alerts for both environments and success/failure. Use an isolated HTTPS receiver that validates `cf-webhook-auth` and never logs headers. Send a destination test, then deploy preview and production branches and exercise a failing build on the test project. Compare each callback with the corresponding deployment record. Record missing fields; do not infer deployment identity from human-readable alert text. A test notification must never release a check.

## Admission rule

Only call `deploymentSucceeded` after authenticating the source, matching the configured account and site, and confirming a production deployment. Map `source` from trusted configuration, `id` from a stable deployment identity and `startedAt` from the deployment's build start in epoch milliseconds. Never substitute the receipt time. Reject ambiguous, preview, failed, canceled, future or expired events. Check only stored post permalinks. Keep polling configured until the live evidence supports the mapping.

References: [Workers Builds messages](https://developers.cloudflare.com/workers/ci-cd/builds/event-subscriptions/), [Pages filters](https://developers.cloudflare.com/notifications/notification-available/#pages), [generic webhook fields](https://developers.cloudflare.com/notifications/reference/webhook-payload-schema/).
