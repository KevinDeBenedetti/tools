---
title: GitHub — Project board
---

# Project board

The triage labels (`needs-triage`, `needs-info`, `ready-for-agent`,
`ready-for-human`, `done`, `wontfix`, `urgent`) are defined, with what each one
means, on the
[Issue Workflow](https://github.com/KevinDeBenedetti/dotfiles/blob/main/docs/config/issue-workflow.md#labels)
page of the dotfiles. This page covers the board that shows them and the
Cloudflare Worker, in `.github/project-board/`, that keeps the two in step.

Labels show one filter at a time. A GitHub Project gives the single view: one
board, with one column per triage label, for the issues of every repository.
It is project 1 of the `kevindb-labs` organization: GitHub tells only an
organization when a card moves.

A board groups its cards by a single-select field, not by label, so the
project has a `Stage` field that mirrors the labels:

| `Stage` column    | Issue                                                 |
| ----------------- | ----------------------------------------------------- |
| `Needs triage`    | `needs-triage`, or no triage label yet                |
| `Needs info`      | `needs-info`                                          |
| `Ready for agent` | `ready-for-agent`                                     |
| `Ready for human` | `ready-for-human`                                     |
| `Won't fix`       | `wontfix`, open or closed                             |
| `Done`            | `done` (finished, waiting for your commit), or closed |

A closed issue carries no triage label: closed as completed (a drag to
`Done`, a `Fixes #<number>` commit, the close button) or as a duplicate, it loses them all,
`done` included; closed as not planned, it keeps `wontfix`. Reopened with no
triage label left, it lands in `Needs triage`.

When several triage labels are set, the one that stops the work wins:
`wontfix`, then `needs-info`, `ready-for-human`, `ready-for-agent`.
`urgent` is not a column: filter the board with `label:urgent`.

## Both ways, as it happens

A GitHub App sends its webhooks to a Cloudflare Worker, in
`.github/project-board/`, which keeps the two in step within seconds:

- **Labels to board:** an issue opened, reopened, labelled, unlabelled or
  closed, in any repository the App is installed on, is put on the board in
  the column of its labels.
- **Board to labels:** a card moved to another column updates its issue, in
  one call, as the table below says.

| Card moved to  | Issue                                                                 |
| -------------- | --------------------------------------------------------------------- |
| an open column | its triage label replaces the others (and `done`); reopened if closed |
| `Won't fix`    | `wontfix` replaces the other triage labels; closed as not planned     |
| `Done`         | loses every triage label (and `done`); closed as completed            |

Other labels, such as `urgent`, are kept. Both directions read the issue back
from GitHub instead of trusting the event, and leave alone what is already in
step; the Worker also ignores column changes made by the App itself. That is
how each stops at the other's change. An edit of another field (or one that
names no field, such as a linked pull request), a card cleared to no column,
drafts and pull requests are left alone.

## Hourly reconcile

GitHub does not send a failed delivery again, so one lost webhook would leave
a card in the wrong column. Every hour (the `[triggers]` of `wrangler.toml`),
the Worker reads every card of the board and puts each one whose column is not
the one of its issue's labels and state back there, closed issues included.
Labels win: the reconcile never edits an issue, so a drag whose delivery
failed is undone, not applied.

It leaves alone drafts, pull requests, archived cards, issues of owners
outside `REPOSITORY_OWNERS`, and cards edited in the last 10 minutes (a drag
whose label change is still on its way). It moves 10 cards a run at most,
within a Worker's budget of calls; the rest wait for the next run. Each run
logs, in the Worker's logs, how many cards it read and which it moved.

The App is public, because GitHub installs a private App only on the account
that owns it: anyone may install it. The Worker acts only on repositories of the
owners listed in `REPOSITORY_OWNERS` (`wrangler.toml`).

Each installation of the App sees one account only. The one on the
organization cannot see a private issue of your personal account, and the one
on your account cannot write the organization's board. The Worker reads and
moves the cards of those issues with `BOARD_TOKEN`, a classic token; every
other issue stays with the App.

## Setting it up

Once, for all repositories:

1. In the organization, create a project (Board layout) with a single-select
   field `Stage` holding the six options above (case does not matter), and
   group the board by it.
2. Create a GitHub App (your account's **Developer settings**): webhook URL
   the Worker's `workers.dev` address, a webhook secret (a random string, such
   as the output of `openssl rand -hex 32`), and
   - repository permissions: **Issues** read and write (Metadata read-only
     comes with it);
   - organization permissions: **Projects** read and write;
   - events: **Issues** and **Projects v2 item**;
   - installable on **Any account**.
3. Generate its private key, and convert it to PKCS#8, the format the Worker
   reads:

   ```sh
   openssl pkcs8 -topk8 -nocrypt -in <downloaded>.pem -out app-key.pem
   ```

4. From the repository root, deploy the Worker and store its secrets; the
   App ID is on the App's settings page:

   ```sh
   npx wrangler deploy --config .github/project-board/wrangler.toml --var "VERSION:$(git rev-parse HEAD)"
   npx wrangler secret put WEBHOOK_SECRET --config .github/project-board/wrangler.toml
   npx wrangler secret put GITHUB_APP_ID --config .github/project-board/wrangler.toml
   npx wrangler secret put GITHUB_APP_PRIVATE_KEY --config .github/project-board/wrangler.toml < app-key.pem
   npx wrangler secret put BOARD_TOKEN --config .github/project-board/wrangler.toml
   ```

   `BOARD_TOKEN` is a classic personal access token with the `repo` and
   `project` scopes, for the private issues of your personal account. It can
   read and write all your repositories: give it an expiry, and replace it
   before then.

   Keep `app-key.pem` for step 6, then delete it and the downloaded key.
5. Install the App on the organization and on your account (**All
   repositories**, so new ones are covered).
6. Let CI deploy the Worker from then on: create a Cloudflare API token from
   the **Edit Cloudflare Workers** template (Workers Scripts: Edit), then
   store it and your account ID (Workers & Pages overview, or
   `npx wrangler whoami`) as repository secrets. Leave its client IP filter
   empty: the runners of GitHub Actions have no fixed address, so a token
   limited to yours fails every deploy. The token is shown once; when it
   expires, the deploy fails again until a new one is stored:

   ```sh
   gh secret set CLOUDFLARE_API_TOKEN --repo KevinDeBenedetti/tools
   gh secret set CLOUDFLARE_ACCOUNT_ID --repo KevinDeBenedetti/tools
   ```

   The deploy job also checks, from GitHub, that the App can write the report
   of failed deliveries in `REPORT_REPOSITORY`
   (`.github/project-board/report-check.mjs`): it needs the App's ID and the
   same PKCS#8 key as the Worker, under names GitHub accepts (a secret name
   cannot start with `GITHUB_`):

   ```sh
   gh secret set BOARD_APP_ID --repo KevinDeBenedetti/tools
   gh secret set BOARD_APP_PRIVATE_KEY --repo KevinDeBenedetti/tools < app-key.pem
   ```

   `.github/workflows/project-board.yml` then deploys the Worker once the
   whole `CI / CD` workflow of a push to `main` passed, when
   `.github/project-board/` changed since the commit the running Worker was
   deployed from (`changed.sh`): a change whose own CI failed goes out with
   the next green commit. **Run workflow** on its Actions page deploys `main`
   by hand, whatever changed.
7. Put the issues opened before the App on the board; running it again is
   safe:

   ```sh
   GH_TOKEN="$(gh auth token)" node .github/project-board/backfill.mjs owner/repo...
   ```

   For every repository of an account at once:

   ```sh
   gh repo list <account> --no-archived --limit 1000 --json nameWithOwner --jq '.[].nameWithOwner' \
     | GH_TOKEN="$(gh auth token)" xargs node .github/project-board/backfill.mjs
   ```

Each repository also needs the five triage labels. Copy them from the dotfiles
(it copies every label of that repository, and keeps the target's own):

```sh
gh label clone KevinDeBenedetti/dotfiles --repo owner/repo
```

A failed delivery answers 500, with the reason, in the App's Recent
Deliveries (its **Advanced** settings page), where it can be sent again:
GitHub does not redeliver a failed delivery on its own. The Worker's logs are in the Cloudflare dashboard.

Each hourly run also reads the App's deliveries since its last report: when
some did not get a 2xx answer, it opens one `needs-triage` issue, **Failed
deliveries of the board Worker**, in `REPORT_REPOSITORY` (`wrangler.toml`),
or comments on it while it is open. The issue's body keeps where the report
stopped (a `reported-until` HTML comment), so a run that did not happen
leaves no gap; without a report yet, the run reads the hour before it. That
point moves only when a report is written, so a run reads six hours back at
most: on a quiet board the last report is weeks old, and every clean run since
read those deliveries already. A schedule stopped for longer than six hours
leaves the failures before that unreported. The
deliveries are read page by page (100 a page) back to that point, five pages
at most a run: a report over more of them names the time it started from and
says that the earliest are missing.
A `REPORT_REPOSITORY` the App is not installed on stops the reports with an
error in the Worker's logs only, so the deploy workflow checks it too: its
last step fails, naming the repository, after every push that passed CI.
The last report is looked for in `REPORT_REPOSITORY` only: after the report
issue moves to another repository, point `REPORT_REPOSITORY` there in the
same deploy, or the next run opens a new report that starts an hour back,
and the deliveries since the last one's `reported-until` go unread.
The report lists the time, event, action and status of each failure, never a
repository or an issue: that repository is public. The reason is on the
Recent Deliveries page. Close the issue once the cause is fixed; the next
failure opens a new one.

The Worker answers a `GET` with the commit it was deployed from, so a stale
deploy shows at once. `curl` its `workers.dev` address (the one
`wrangler deploy` prints, and the App's webhook URL), then check that the
answer holds the last change to the Worker; `unknown` means a deploy made
without `--var VERSION`:

```sh
git fetch origin main && git merge-base --is-ancestor "$(git log -1 --format=%H origin/main -- .github/project-board)" <the SHA the Worker answered> && echo 'up to date'
```
