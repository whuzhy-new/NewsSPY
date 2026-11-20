---
name: newsspy-cloud-ops
description: Inspect, publish, verify, and roll back NewsSPY on Tencent Cloud Lighthouse using tccli TAT. Use for NewsSPY deployment, Caddy or systemd diagnosis, and cloud release verification.
---

Locate the NewsSPY checkout and read `webapp/docs/STATE.md` and `webapp/docs/OPERATIONS.md`. Treat the online snapshot, local build, and rollback backup as separate artifacts. Match the active authorization to the operation. A read-only investigation does not authorize changing DNS, starting collectors, calling models, or replacing production data.

Use an existing Tencent CLI profile from the local credential store. Confirm the destination instance and region against the console/project state. Run the helper from the repository root. If `tccli` is not on PATH, check the existing protected `webapp/.runtime/tccli-venv/bin/tccli` before installing another copy, and pass it with `--cli`.

The default TAT user may not be able to enter `/opt/newsspy/webapp`. For commands that inspect protected application files, run the complete remote block, including `cd`, under `sudo -n`; elevating only a later command is too late. Start with a read-only health probe and check its exit status before continuing.

```sh
python3 webapp/skills/newsspy-cloud-ops/scripts/tat.py \
  --profile newsspy --region ap-singapore run --instance "$NEWSSPY_INSTANCE" /tmp/newsspy-inspect.sh
python3 webapp/skills/newsspy-cloud-ops/scripts/tat.py \
  --profile newsspy --region ap-singapore status "$NEWSSPY_INVOCATION"
```

The command is submitted asynchronously. Poll that same invocation to a terminal state and inspect its output. Record the invocation, successful probe, published entry, and backup location. Avoid commands that print environment variables, cookies or credentials. TAT records scripts and output. Inspect a script before submitting it, including any inputs and substitutions.

There can be two asynchronous layers: the local command runner may yield a session before `tat.py` prints the TAT invocation ID. Keep that local session ID and wait for its output before submitting anything again; then record and poll the returned TAT ID. For chunked transfers, retain the mapping from chunk to invocation. If an ID is lost, first inspect the remote chunk and compare its checksum; do not blindly resubmit a possibly running command or claim its invocation status was checked. Verify every chunk and the reassembled package before publication.

For a web release, first commit and push the intended source to the target GitHub branch and verify the remote contains that commit; stop if the push or verification fails. Compare the deployed files and their direct runtime dependencies with the intended source before packaging; the server and crawler can be on different versions, so verify Python imports and initialization/migration behavior against the installed modules. Reconcile mismatches without replacing data or silently dropping production fixes. Build from the pushed commit or verify every deployed source file matches it, then use the tested build, an allowlisted file manifest, verified checksums and a rollback copy. Record the commit SHA with the release. Publish hashed assets unchanged before the new HTML. Keep prior hashed resources available for open tabs. After starting or restarting the service, poll the loopback health endpoint with a bounded timeout: systemd can report active before the Node listener is ready. Apply the same readiness check after rollback, and only treat it as a failure once the deadline expires or the service exits. Run `webapp/scripts/verify-web-assets.py` against the local and online build. Verify authenticated page loads and specific reported failures. A green health check alone does not prove that lazy CSS or JavaScript arrived.

Use the failure and rollback steps in the operations document when a check fails. Once the service state is safe, incorporate confirmed, reusable lessons from operational pitfalls into the relevant existing instructions in this skill or the referenced runbook. Revise or replace outdated steps rather than appending a changelog or incident diary; mark unresolved causes as unconfirmed. Validate the edit and tell the user what changed. Never include credentials, cookies, temporary tokens, or sensitive data. Use the [Tencent Cloud TAT documentation](https://cloud.tencent.com/document/product/1340) for CLI or API behavior that depends on the installed version.
