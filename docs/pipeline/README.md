# Attach two commits to a Jira work item

If your package is in a git repository in abapGit's format, run [drift-gate-attach.mjs](drift-gate-attach.mjs) in your pipeline or on your own server. You need Node 20 or later, git and a local checkout with both commits. No packages to install. Check that everyone who can read the work item may see the **whole repository** at both revisions, including files outside the package.

```sh
node docs/pipeline/drift-gate-attach.mjs --before main --after HEAD --issue TEAM-123 --dry-run
```

Use full or short commit IDs, branches or tags. The two revisions must resolve to different commits. Supply `--repo FOLDER` to work outside the checkout (default is the current folder) and `--name NAME` to replace the repository folder name in the filenames. Use `--help` for usage. A dry run builds both ZIPs in memory and prints their names, sizes and SHA-256 values without a request.

Git reads your user and system settings, including `safe.directory`, to find the checkout and resolve both commits. The step ignores those settings when building the ZIPs.

For an upload, set these three environment variables and repeat the command without `--dry-run`. Each Jira request can take up to five minutes.

- `JIRA_BASE_URL` is your HTTPS site address, for example `https://<site>.atlassian.net`.
- `JIRA_EMAIL` is the e-mail address of an account that can view the work item and add attachments.
- `JIRA_API_TOKEN` is that account's API token. Store it as a secret. The step reads it only from the environment, sends it to your site using HTTP Basic authentication over HTTPS and never prints it or passes it to git. It does not follow redirects.

The step runs `git archive` against the local objects with archive exclusions and file conversions disabled. It refuses either ZIP over 20 MiB before contacting Jira. It lists attachments, reads an attachment that carries the name of one of its files, and adds files; it changes and deletes nothing. If the work item already has an attachment with a file's name, the step compares it with its own file by size and SHA-256: if they are the same it says so and skips the file, which makes a retry after a partial upload possible; if they differ it stops and uploads nothing. Remove the other attachment or use a fresh `--name`, then run the step again. The step prints the SHA-256 of each file it builds, so that you can compare it with the hashes in the acceptance record.

The step starts no run, makes no decision, writes no comment and changes no field. Open the "Drift Gate" panel on the work item, choose the files ending in `-before.zip` and `-after.zip` and start the run. Check the commits yourself. The record shows the hashes of the audited files, but cannot establish that they are the true before and after states.

## Pull request examples

These are samples to adapt. They have not been run on GitHub or Bitbucket. Use only trusted branches and reviewed pipeline code with access to secrets. A pull request that can change the pipeline could expose the token or send code to the wrong work item. Keep the step at `docs/pipeline/drift-gate-attach.mjs` and include the work item key in the source branch name, for example `feature/TEAM-123-orders`. Both examples take the first key and fetch full history.

- Copy [github-actions.yml](github-actions.yml) into `.github/workflows/`. Set the three repository secrets above. The workflow uses the pull request's base and head commits and reads the script from the base commit.
- Adapt [bitbucket-pipelines.yml](bitbucket-pipelines.yml) at the repository root for Bitbucket Cloud. Set all three as secured repository variables. The pipeline uses the merge base with the destination branch and the source commit and reads the script from the destination branch. On Bitbucket a branch can change the pipeline file itself, so these variables are within reach of every branch that may open a pull request; where that is not acceptable, keep them in a deployment environment that only trusted branches may use and name it in the step, or run the step on the destination branch after the merge.

## On a server without Node

For one file, set `commit` and `issue` below and use the same environment variables. Run in the checkout with shell tracing off. Check the ZIP size and contents before uploading. Plain `git archive` honours the repository's export attributes. This manual upload does no duplicate check.

```sh
set -eu
commit=main
issue=TEAM-123
id=$(git rev-parse --verify "$commit^{commit}")
file="package-$(printf '%.7s' "$id")-before.zip"
git archive --format=zip --output="$file" "$id"
test "$(wc -c < "$file")" -le 20971520
auth=$(printf '%s:%s' "$JIRA_EMAIL" "$JIRA_API_TOKEN" | base64 | tr -d '\r\n')
printf 'Authorization: Basic %s\n' "$auth" |
  curl --proto '=https' --fail --silent --show-error --output /dev/null \
    --header @- --header 'X-Atlassian-Token: no-check' --form "file=@$file" \
    "${JIRA_BASE_URL%/}/rest/api/3/issue/$issue/attachments"
unset auth
```

Repeat with the other commit and `-after.zip` in the filename.
