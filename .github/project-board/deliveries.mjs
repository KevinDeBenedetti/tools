// The report of the webhook deliveries the Worker failed
// (docs/github/project-board.md): GitHub does not send them
// again, and shows them only on the App's Recent Deliveries page.
//
// Run by the hourly schedule: the deliveries that did not get a 2xx answer
// since the last report open one issue in REPORT_REPOSITORY, or are added to
// it while it is open. That repository is public: the report names the time,
// event, action and status of each delivery, never its repository or issue.
//
// The time a report stops at is kept in its issue, as an HTML comment: the
// next one starts there, six hours back at most, so a run that did not happen
// leaves no gap and a failure is never listed twice.
import { appLogin, appPages, installationClient } from "./github.mjs";

export const REPORT_TITLE = "Failed deliveries of the board Worker";
// The error of a report the App cannot write: the scheduled run throws it, and
// the deploy job's check (checkReport) fails with it.
const notInstalledMessage = (repository) => `The App is not installed on ${repository}: failed deliveries not reported`;
// The schedule's period: where a report starts when none was made before.
const WINDOW_MS = 60 * 60e3;
// How far back a report starts at most. The marker moves only when a report
// is written, so on a quiet board it stays weeks behind, although every clean
// run since read those deliveries already. A schedule stopped for longer
// leaves the failures before the bound unreported.
const MAX_WINDOW_MS = 6 * WINDOW_MS;
// GitHub's largest page.
const PAGE = 100;
// The pages one run reads at most, the scheduled run sharing one budget of
// subrequests with the reconcile (board.mjs): a report over more deliveries is
// made in part, and says so.
const MAX_PAGES = 5;

const INTRO = "The board Worker answered these webhook deliveries with an error, and GitHub does not send them again. " +
  "The reason of each is on the App's Recent Deliveries (its Advanced settings page), where it can be redelivered; " +
  "the hourly reconcile puts the cards back in the column of their labels meanwhile.\n\n" +
  "Close this issue once the cause is fixed: the next failure opens a new one.";

const failure = (d) => !(d.status_code >= 200 && d.status_code < 300);
const failedIn = (deliveries, from, to) => deliveries.filter((d) => {
  const at = Date.parse(d.delivered_at);
  return at >= from && at < to && failure(d);
});

// The end of a report, in its issue's body.
const MARKER = /<!-- reported-until: (\S+) -->/;
const marker = (until) => `<!-- reported-until: ${new Date(until).toISOString()} -->`;
const reportedUntil = (issue) => Date.parse(MARKER.exec(issue?.body ?? "")?.[1]);
// The body with its marker moved to `until`, or given one.
const marked = (body, until) => {
  const text = body ?? "";
  return MARKER.test(text) ? text.replace(MARKER, marker(until)) : `${text}\n\n${marker(until)}`;
};

function table(failed) {
  const rows = failed.map((d) => `| ${d.delivered_at} | ${d.event} | ${d.action ?? ""} | ${d.status_code} |`);
  return ["| Time (UTC) | Event | Action | Status |", "| --- | --- | --- | --- |", ...rows].join("\n");
}

// reportFailedDeliveries(env, log, now): opens or updates the report for the
// deliveries that failed since the last report (the hour before `now` when
// there is none); nothing to write when none did, or when REPORT_REPOSITORY
// is not set.
export async function reportFailedDeliveries(env, log, now = Date.now()) {
  const repository = env.REPORT_REPOSITORY;
  if (!repository) return log("deliveries: REPORT_REPOSITORY is not set, not checked");

  const page = await appPages(env);
  let { items: deliveries, next } = await page(`/app/hook/deliveries?per_page=${PAGE}`);
  // A list of one page where nothing failed: the last report is not read.
  if (!next && !deliveries.some(failure)) return log("deliveries: 0 failed");

  const issues = await installationClient(env, `/repos/${repository}/installation`);
  if (!issues) throw new Error(notInstalledMessage(repository));
  const login = encodeURIComponent(await appLogin(env));
  // The last report, closed or not: it holds where it stopped.
  const last = (await issues(`/repos/${repository}/issues?state=all&creator=${login}&sort=created&direction=desc&per_page=100`))
    .find((issue) => issue.title === REPORT_TITLE && !issue.pull_request);
  const until = reportedUntil(last);
  const from = Number.isNaN(until) ? now - WINDOW_MS : Math.max(until, now - MAX_WINDOW_MS);
  const since = `since ${new Date(from).toISOString()}`;

  // Newest first: the pages are read until one reaches back before the
  // report's start.
  const incomplete = () => next && Date.parse(deliveries.at(-1)?.delivered_at) >= from;
  for (let pages = 1; incomplete() && pages < MAX_PAGES; pages++) {
    const more = await page(next);
    deliveries = deliveries.concat(more.items);
    next = more.next;
  }
  const capped = incomplete();
  const failed = failedIn(deliveries, from, now);
  if (!failed.length) return log(`deliveries: 0 failed ${since}${capped ? `, in the ${MAX_PAGES} pages read` : ""}`);

  const partial = capped
    ? `\n\nThere were more deliveries than ${MAX_PAGES} pages ${since}: the earliest ones are missing.` : "";
  if (last?.state === "open") {
    // The comment first: a marker that could not be moved repeats these
    // failures in the next report, it never hides the ones after them.
    await issues(`/repos/${repository}/issues/${last.number}/comments`, {
      method: "POST", body: JSON.stringify({ body: `${table(failed)}${partial}` }),
    });
    await issues(`/repos/${repository}/issues/${last.number}`, {
      method: "PATCH", body: JSON.stringify({ body: marked(last.body, now) }),
    });
  } else {
    await issues(`/repos/${repository}/issues`, {
      method: "POST",
      body: JSON.stringify({
        title: REPORT_TITLE, labels: ["needs-triage"],
        body: `${INTRO}\n\n${table(failed)}${partial}\n\n${marker(now)}`,
      }),
    });
  }
  return log(`deliveries: ${failed.length} failed ${since}, reported in ${repository}`);
}

// checkReport(env, log): whether the App can write the report in
// REPORT_REPOSITORY, as the deploy job checks it (report-check.mjs): the
// scheduled run fails only in the Worker's logs, this check on GitHub (issue
// 79). 0 when it can, or when no repository is set (the Worker then reports
// nothing); 1 otherwise. Each line logged is a workflow command of GitHub's.
export async function checkReport(env, log) {
  const repository = env.REPORT_REPOSITORY;
  if (!repository) {
    log("::notice::REPORT_REPOSITORY is not set: failed deliveries are not reported");
    return 0;
  }
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) {
    log("::error::Set the BOARD_APP_ID and BOARD_APP_PRIVATE_KEY repository secrets (docs/github/project-board.md)");
    return 1;
  }
  let issues;
  try {
    issues = await installationClient(env, `/repos/${repository}/installation`);
  } catch (error) {
    // A key GitHub refuses, or no answer: the report could not be written either.
    log(`::error::Could not check ${repository}: ${error.message ?? error}`);
    return 1;
  }
  if (!issues) {
    log(`::error::${notInstalledMessage(repository)}`);
    return 1;
  }
  log(`The App is installed on ${repository}: failed deliveries can be reported`);
  return 0;
}
