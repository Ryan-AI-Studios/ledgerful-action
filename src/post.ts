import * as fs from "node:fs";
import * as core from "@actions/core";
import * as github from "@actions/github";
import type { PrScanReport } from "./schema.js";
import { escapeHtml } from "./escape.js";
import {
  COMMENT_ANCHOR,
  renderCheckRunSummary,
  renderCheckRunTitle,
  renderSummary,
} from "./render.js";
import {
  CHECK_RUN_MAX_BYTES,
  CHECK_RUN_TRUNCATION_MARKER,
  truncateToUtf8Bytes,
  utf8ByteLength,
} from "./truncate.js";

export interface PostContext {
  token: string;
  usesActionsToken?: boolean;
  report: PrScanReport;
  reportPath: string;
  artifactUrl?: string;
  checkRunName: string;
}

interface WorkflowRunPayload {
  pull_requests?: Array<{ number: number }>;
  head_sha?: string;
}

interface PullRequestPayload {
  number?: number;
  head?: { sha?: string };
}

export interface GitHubPayload {
  workflow_run?: WorkflowRunPayload;
  pull_request?: PullRequestPayload;
}

type Octokit = ReturnType<typeof github.getOctokit>;

const ACTIONS_APP_ID = 15368;
const ACTIONS_BOT_USER_ID = 41898282;
const MAX_COMMENT_PAGES = 50;

function isActionsApp(app: { id: number; slug?: string | null } | null | undefined): boolean {
  return app?.id === ACTIONS_APP_ID && app.slug === "github-actions";
}

async function authenticatedUserId(octokit: Octokit): Promise<number | undefined> {
  try {
    const { data: user } = await octokit.rest.users.getAuthenticated();
    if (user.type === "User") {
      return user.id;
    }
  } catch {
    // Installation tokens cannot resolve a signed-in user. Unknown identity is create-only.
  }
  return undefined;
}

export async function postSummary(context: PostContext): Promise<void> {
  const { token, report, reportPath, artifactUrl, checkRunName } = context;

  if (!token) {
    throw new Error(
      "GITHUB_TOKEN is required to post the PR comment / check-run. " +
        "Workflow A (read-only) never receives this; Workflow B must pass github-token.",
    );
  }

  const octokit = github.getOctokit(token);
  const { repo, payload } = github.context;

  const typedPayload = payload as GitHubPayload;
  const pullRequestNumber = await resolvePullRequestNumber(
    report,
    typedPayload,
    octokit,
    repo,
  );

  const usesActionsToken = context.usesActionsToken === true;
  const userId = usesActionsToken ? ACTIONS_BOT_USER_ID : await authenticatedUserId(octokit);
  if (!usesActionsToken) {
    core.info("Using a custom token. Check runs are create-only; comment updates require an authenticated user.");
  }

  const body = renderSummary(report, artifactUrl);
  await upsertComment(octokit, repo, pullRequestNumber, body, userId, usesActionsToken);

  const headSha = await resolveHeadSha(octokit, repo, typedPayload, pullRequestNumber);
  if (headSha) {
    await upsertCheckRun(
      octokit,
      repo,
      headSha,
      checkRunName,
      report,
      reportPath,
      usesActionsToken,
    );
  } else {
    core.warning("Could not resolve head SHA for check-run; skipping check-run update.");
  }
}

/**
 * Resolve the PR number for Workflow B posting.
 *
 * Priority:
 * 1. `report.prNumber` (set by Workflow A from trusted pull_request event) — primary.
 * 2. `workflow_run.pull_requests[0]` / `pull_request.number` (same-repo PRs).
 * 3. `listPullRequestsAssociatedWithCommit` by head_sha (fork PRs, older reports).
 */
export async function resolvePullRequestNumber(
  report: PrScanReport,
  payload: GitHubPayload,
  octokit: Octokit,
  repo: { owner: string; repo: string },
): Promise<number> {
  if (
    typeof report.prNumber === "number" &&
    Number.isInteger(report.prNumber) &&
    report.prNumber > 0
  ) {
    return report.prNumber;
  }

  const fromPayload = getPullRequestNumberFromPayload(payload);
  if (fromPayload !== undefined) {
    return fromPayload;
  }

  const headSha = payload.workflow_run?.head_sha;
  if (headSha) {
    const fromApi = await resolvePrNumberFromCommit(
      octokit,
      repo,
      headSha,
    );
    if (fromApi !== undefined) {
      return fromApi;
    }
  }

  throw new Error(
    "Could not determine pull request number from workflow_run payload. " +
      "Ensure Workflow B is triggered by a pull_request Workflow A.",
  );
}

/** Synchronous payload-only resolution (no API). Exported for tests. */
export function getPullRequestNumberFromPayload(
  payload: GitHubPayload,
): number | undefined {
  const first = payload.workflow_run?.pull_requests?.[0];
  if (first && typeof first.number === "number" && first.number > 0) {
    return first.number;
  }
  if (
    typeof payload.pull_request?.number === "number" &&
    payload.pull_request.number > 0
  ) {
    return payload.pull_request.number;
  }
  return undefined;
}

async function resolvePrNumberFromCommit(
  octokit: Octokit,
  repo: { owner: string; repo: string },
  headSha: string,
): Promise<number | undefined> {
  const { data: prs } = await octokit.rest.repos.listPullRequestsAssociatedWithCommit({
    owner: repo.owner,
    repo: repo.repo,
    commit_sha: headSha,
  });

  if (!Array.isArray(prs) || prs.length === 0) {
    return undefined;
  }

  type AssociatedPr = (typeof prs)[number];
  // Plan/DoD: only open PRs — never guess a closed PR for a legacy report.
  const openExact = prs.filter(
    (pr: AssociatedPr) => pr.state === "open" && pr.head.sha === headSha,
  );
  if (openExact.length >= 1) {
    // Prefer open PRs with exact head SHA match (first if multiple).
    return openExact[0].number;
  }

  const openAny = prs.find((pr: AssociatedPr) => pr.state === "open");
  if (openAny) {
    return openAny.number;
  }

  return undefined;
}

async function resolveHeadSha(
  octokit: Octokit,
  repo: { owner: string; repo: string },
  payload: GitHubPayload,
  pullRequestNumber: number,
): Promise<string> {
  if (payload.workflow_run?.head_sha) {
    return payload.workflow_run.head_sha;
  }
  if (payload.pull_request?.head?.sha) {
    return payload.pull_request.head.sha;
  }
  const { data: pr } = await octokit.rest.pulls.get({
    ...repo,
    pull_number: pullRequestNumber,
  });
  return pr.head.sha;
}

async function upsertComment(
  octokit: Octokit,
  repo: { owner: string; repo: string },
  pullRequestNumber: number,
  body: string,
  userId: number | undefined,
  usesActionsToken: boolean,
): Promise<void> {
  let existingId: number | undefined;
  if (userId !== undefined) {
    let pageCount = 0;
    for await (const page of octokit.paginate.iterator(octokit.rest.issues.listComments, {
      ...repo,
      issue_number: pullRequestNumber,
      per_page: 100,
    })) {
      for (const comment of page.data) {
        if (
          comment.body?.startsWith(COMMENT_ANCHOR) &&
          comment.user?.id === userId &&
          (usesActionsToken
            ? isActionsApp(comment.performed_via_github_app)
            : comment.performed_via_github_app == null) &&
          (existingId === undefined || comment.id < existingId)
        ) {
          existingId = comment.id;
        }
      }
      pageCount += 1;
      if (pageCount === MAX_COMMENT_PAGES && /rel="next"/.test(page.headers.link ?? "")) {
        throw new Error("GitHub comment listing exceeds the 50-page ownership lookup limit.");
      }
    }
  }

  if (existingId !== undefined) {
    await octokit.rest.issues.updateComment({
      ...repo,
      comment_id: existingId,
      body,
    });
    core.info(`Updated existing Ledgerful comment ${String(existingId)}`);
  } else {
    await octokit.rest.issues.createComment({
      ...repo,
      issue_number: pullRequestNumber,
      body,
    });
    core.info("Created new Ledgerful comment");
  }
}

export function riskLevelConclusion(
  riskLevel: string,
): "success" | "neutral" {
  switch (riskLevel) {
    case "low":
      return "success";
    case "high":
    case "medium":
    default:
      return "neutral";
  }
}

/**
 * Build check-run `output.text` with a balanced `<details>` + JSON fence.
 * Truncates **inner** JSON content first so the wrapper always closes cleanly;
 * entire payload is kept under CHECK_RUN_MAX_BYTES (UTF-8).
 */
export function buildCheckRunRawText(rawJson: string | null): string {
  if (rawJson === null) {
    return truncateToUtf8Bytes(
      "Raw report not available.",
      CHECK_RUN_MAX_BYTES,
      CHECK_RUN_TRUNCATION_MARKER,
    );
  }

  // Raw dump: HTML-escape only — do NOT strip bidi (byte-content-preserving for inspection).
  const escaped = escapeHtml(rawJson.replace(/`/g, "\\`"));
  const open = `<details><summary>Raw PR scan report</summary>\n\n\`\`\`json\n`;
  const close = `\n\`\`\`\n</details>`;
  const overhead = utf8ByteLength(open) + utf8ByteLength(close);
  const maxInner = Math.max(0, CHECK_RUN_MAX_BYTES - overhead);
  const inner = truncateToUtf8Bytes(
    escaped,
    maxInner,
    CHECK_RUN_TRUNCATION_MARKER,
  );
  const text = `${open}${inner}${close}`;

  // Safety net: if still over budget, shrink inner further (should be rare).
  if (utf8ByteLength(text) > CHECK_RUN_MAX_BYTES) {
    const tighter = Math.max(0, maxInner - 64);
    const inner2 = truncateToUtf8Bytes(
      escaped,
      tighter,
      CHECK_RUN_TRUNCATION_MARKER,
    );
    return `${open}${inner2}${close}`;
  }
  return text;
}

async function upsertCheckRun(
  octokit: Octokit,
  repo: { owner: string; repo: string },
  headSha: string,
  checkRunName: string,
  report: PrScanReport,
  reportPath: string,
  usesActionsToken: boolean,
): Promise<void> {
  const existing = usesActionsToken ? (
    await octokit.rest.checks.listForRef({
      ...repo,
      ref: headSha,
      check_name: checkRunName,
      app_id: ACTIONS_APP_ID,
    })
  ).data.check_runs.find((run) =>
    run.name === checkRunName && run.head_sha === headSha && isActionsApp(run.app),
  ) : undefined;

  const summary = renderCheckRunSummary(report);
  const text = fs.existsSync(reportPath)
    ? buildCheckRunRawText(fs.readFileSync(reportPath, "utf8"))
    : buildCheckRunRawText(null);

  const params = {
    ...repo,
    head_sha: headSha,
    name: checkRunName,
    status: "completed" as const,
    conclusion: riskLevelConclusion(report.riskLevel),
    output: {
      title: renderCheckRunTitle(report),
      summary,
      text,
    },
  };

  if (existing) {
    await octokit.rest.checks.update({
      ...repo,
      check_run_id: existing.id,
      ...params,
    });
    core.info(`Updated existing check-run ${String(existing.id)}`);
  } else {
    await octokit.rest.checks.create(params);
    core.info("Created new check-run");
  }
}
