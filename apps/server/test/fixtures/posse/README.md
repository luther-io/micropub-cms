# Cloudflare deployment evidence

## Capture status (2026-12-14)

`workers-build-started.json` and `workers-build-succeeded.json` are sanitized Queue message bodies from one live CMS publication. Identifiers and names are substitutes. Timestamps share a fixed offset. Only the branch and trigger source are retained from `buildTriggerMetadata`.

`history.json` contains REST controls. `workers-production.json` projects the deployment and version lookup for the captured CMS hook, shown as the first deployment as it would have been when current. `workers-negative.json` and `pages.json` project real Queue messages and authenticated webhooks from disposable projects. Each capture session uses a fixed time offset and substitute identifiers. The same example source represents separate projects in different sessions so rejection tests exercise the outcome, not just a name mismatch.

### What the live hook produced

- Both events matched the configured Worker and subscription. Match `metadata.accountId` and `source.workerName` against trusted configuration. Accept only the expected subscription and schema. Never release a check from `build.started`.
- The build UUID matched the REST record. **Both messages said `push_event` while REST said `deploy_hook` and included a hook.** Do not filter hook builds using the message's `buildTriggerSource`.
- Success was `type: cf.workersBuilds.worker.build.succeeded`, `status: stopped`, `buildOutcome: success`. The Queue and REST creation and stop times matched. Use `payload.createdAt` for the earliest cutoff: the CMS wait began 297 ms before creation, and the build only entered `running` 20.816 seconds later.
- The start and success had distinct Queue IDs and the same `payload.buildUuid`. Each retained its message ID, build UUID and event timestamp on redelivery. Deduplicate qualifying successes by mapped source and build UUID. Do not consume that key on start. Independent duplicate emissions remain untested.
- A 100% deployment appeared about four seconds before the build stopped. The message contained no deployment ID, version ID or production flag. **The success message alone cannot prove production deployment.** The [deployment list](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/methods/list/) returns the active deployment first. Require a single version serving 100%. `GET /accounts/{account}/builds/builds?version_ids={version_id}` returned `result.builds[version_id]` for 20/20 recent website deployments. The captured hook's version mapped to the build history UUID with identical creation, initialization, running and stop times. Require matching UUID, production branch, creation and stop times and `stopped / success`. Reject split traffic, superseded versions and missing mappings.

| Observation                                                                                                                                           | Implication                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A deploy hook and a Git push both built `main` successfully. Both builds ended with `status: stopped`.                                                | Check the outcome separately. Neither the branch nor the trigger proves a production deployment. A hook alone does not establish that the CMS called it. |
| Both build windows contained a 100% Worker deployment. Neither deployment nor its version exposed a matching build UUID in the annotations inspected. | Use the version-to-build API, never the nearest timestamp.                                                                                               |
| A Pages preview and a production deployment both ended at `deploy / success`. Production and preview builds also failed.                              | Require the mapped project, production environment and successful deploy stage together.                                                                 |

## Reproduce Workers Builds capture

1. Create an isolated Queue with 24-hour retention and an HTTP pull consumer. Do not attach the CMS. Create an event subscription with `source.type: workersBuilds.worker` and `source.worker_name` set to the website Worker.
2. Subscribe to `build.started`, `build.succeeded`, `build.failed` and `build.canceled`. Cloudflare accepted these short names and rejected the fully qualified message types in the subscription request.
3. Record the time of a normal CMS-triggered website build. Compare the resulting messages with the build history for that Worker. For preview, failed and canceled cases use a controlled test project, never break a production build to produce a sample.
4. Pull a batch. Compare the event source, build UUID, creation time, trigger source and outcome with the build record. Compare the active deployment and version independently. Let one message's visibility timeout elapse, pull again and compare identity across deliveries before acknowledging it. Redelivery tests transport retries, not duplicate upstream notifications.
5. Save only allowlisted fields with consistent substitute IDs and shifted timestamps. Omit raw envelopes, credentials, headers, commands, environment variables, identities, repository details and commit messages. Remove the temporary subscription, consumer and Queue after capture.

For the negative controls, use a temporary Worker with a manual build trigger, dependency installation skipped and a no-op deploy command. A non-production branch with a no-op build emitted `stopped / success` without changing the active deployment. This is a branch build, not an uploaded Preview URL. Run `false` for `build.failed / fail`. Cancel a running delay for `build.failed / terminated` (REST: `cancelled`). Canceling while queued and a skipped build emitted no matching notification during capture. No distinct `build.canceled` was observed; reject anything except a verified success. Remove the trigger and Worker, leaving the original Git connection and website untouched.

## Reproduce Pages capture

Create a disposable Direct Upload project with production branch `main`. Use an isolated HTTPS receiver that validates `cf-webhook-auth` and never logs headers. Configure `pages_event_alert` filtered by project UUID, `ENVIRONMENT_PRODUCTION` and `ENVIRONMENT_PREVIEW`, and `EVENT_DEPLOYMENT_STARTED`, `EVENT_DEPLOYMENT_SUCCESS`, `EVENT_DEPLOYMENT_FAILED`. Test the destination and the policy separately. Upload a minimal `_worker.js` on each branch, then a module throwing at initialization on each branch. Compare with Pages deployment history, then remove the policy, webhook, project and receiver.

- Destination validation had `name`, `text`, `ts`, `severity` and no `data`. The policy test had a mock start, placeholder IDs and a historical timestamp. Neither qualifies.
- Real events had a 32-character `account_id`, `alert_type` and `data.alert_name` equal to `pages_event_alert`. Match the account and `data.project_id`, not names, URLs or text. Require **both** production and successful deployment in `data.environment` and `data.event`.
- `data.timestamp` matched REST `created_on` to microseconds, not completion or receipt. Start and terminal messages shared `data.deployment_id` and timestamp. One failure arrived before its start. Deduplicate only admitted successes by mapped source and deployment ID. Redelivering a callback in tests exercises replay; an independent duplicate webhook was not observed.

## Admission rule

Only call `deploymentSucceeded` after authenticating the source, matching the configured account and site, and confirming a production deployment. Map `source` from trusted configuration, `id` from a stable deployment identity and `startedAt` from the deployment's build start in epoch milliseconds. Never substitute the receipt time. Reject ambiguous, preview, failed, canceled, future or expired events. Check only stored post permalinks. Keep polling configured until the live evidence supports the mapping.

References: [Workers Builds messages](https://developers.cloudflare.com/workers/ci-cd/builds/event-subscriptions/), [Pages filters](https://developers.cloudflare.com/notifications/notification-available/#pages), [generic webhook fields](https://developers.cloudflare.com/notifications/reference/webhook-payload-schema/).
