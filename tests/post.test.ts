import { beforeEach, describe, expect, it, vi } from "vitest";
import sample from "./fixtures/pr-scan-report.sample.json";
import { postSummary, riskLevelConclusion } from "../src/post.js";
import type { PrScanReport } from "../src/schema.js";

const sampleReport = sample as unknown as PrScanReport;
const actionsApp = { id: 15368, slug: "github-actions" };
const actionsUser = { id: 41898282 };
const otherApp = { id: 999, slug: "other-app" };
const anchor = "<!-- ledgerful-action:pr-comment -->";
const check = { name: "Ledgerful PR Risk Report", head_sha: "head-sha-abc" };

function createOctokit(
  comments: Array<{
    id: number;
    body?: string;
    user?: { id: number };
    performed_via_github_app?: typeof actionsApp;
  }> = [],
  checkRuns: Array<{ id: number; name: string; head_sha: string; app: typeof actionsApp }> = [],
  associatedPrs: Array<{
    number: number;
    state: string;
    head?: { sha?: string };
  }> = [],
) {
  const rest = {
    users: { getAuthenticated: vi.fn().mockRejectedValue(new Error("no authenticated user")) },
    issues: {
      listComments: vi.fn().mockResolvedValue({ data: comments }),
      createComment: vi.fn().mockResolvedValue({ data: { id: 1 } }),
      updateComment: vi.fn().mockResolvedValue({ data: { id: comments[0]?.id ?? 1 } }),
    },
    checks: {
      listForRef: vi.fn().mockResolvedValue({ data: { check_runs: checkRuns } }),
      create: vi.fn().mockResolvedValue({ data: { id: 2 } }),
      update: vi.fn().mockResolvedValue({ data: { id: checkRuns[0]?.id ?? 2 } }),
    },
    pulls: {
      get: vi.fn().mockResolvedValue({
        data: { head: { sha: "head-sha-abc" } },
      }),
    },
    repos: {
      listPullRequestsAssociatedWithCommit: vi.fn().mockResolvedValue({
        data: associatedPrs,
      }),
    },
  };
  const iterator = vi.fn(async function* () {
    yield { data: comments, headers: {} };
  });
  return { rest, paginate: { iterator } };
}

vi.mock("@actions/github", async () => {
  const actual = await vi.importActual<typeof import("@actions/github")>("@actions/github");
  return {
    ...actual,
    getOctokit: vi.fn(),
    context: {
      repo: { owner: "test-org", repo: "test-repo" },
      payload: {
        workflow_run: {
          id: 42,
          pull_requests: [{ number: 7 }],
          head_sha: "head-sha-abc",
        },
      },
    },
  };
});

const github = await import("@actions/github");

beforeEach(() => {
  vi.clearAllMocks();
  // Restore default payload used by most tests
  github.context.payload = {
    workflow_run: {
      id: 42,
      pull_requests: [{ number: 7 }],
      head_sha: "head-sha-abc",
    },
  };
});

describe("riskLevelConclusion", () => {
  it("risk_level_conclusion_high_is_neutral", () => {
    expect(riskLevelConclusion("high")).toBe("neutral");
  });

  it("risk_level_conclusion_medium_is_neutral", () => {
    expect(riskLevelConclusion("medium")).toBe("neutral");
  });

  it("risk_level_conclusion_low_is_success", () => {
    expect(riskLevelConclusion("low")).toBe("success");
  });

  it("risk_level_conclusion_unknown_is_neutral", () => {
    expect(riskLevelConclusion("critical")).toBe("neutral");
  });
});

describe("postSummary", () => {
  it("creates a new comment when none exists", async () => {
    const octokit = createOctokit([], []) as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);

    await postSummary({
      token: "token",
      report: sampleReport,
      reportPath: "ledgerful-pr-report.json",
      artifactUrl: "https://example.com/artifact",
      checkRunName: "Ledgerful PR Risk Report",
    });

    expect(octokit.rest.issues.createComment).toHaveBeenCalled();
    expect(octokit.rest.issues.updateComment).not.toHaveBeenCalled();
    expect(octokit.rest.checks.create).toHaveBeenCalled();
  });

  it("post_high_report_creates_neutral_check", async () => {
    const octokit = createOctokit([], []) as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);
    const highReport = { ...sampleReport, riskLevel: "high" as const };

    await postSummary({
      token: "token",
      report: highReport,
      reportPath: "ledgerful-pr-report.json",
      artifactUrl: "https://example.com/artifact",
      checkRunName: "Ledgerful PR Risk Report",
    });

    expect(octokit.rest.checks.create).toHaveBeenCalledWith(
      expect.objectContaining({ conclusion: "neutral" }),
    );
  });

  it("updates the anchored comment owned by the built-in Actions identity", async () => {
    const mock = createOctokit();
    mock.paginate.iterator.mockImplementationOnce(async function* () {
      yield { data: [
        { id: 97, body: anchor, user: { id: 10 }, performed_via_github_app: actionsApp },
        { id: 98, body: anchor, user: actionsUser, performed_via_github_app: otherApp },
      ], headers: { link: '<https://example.com/comments?page=2>; rel="next"' } };
      yield { data: [
        { id: 100, body: anchor, user: actionsUser, performed_via_github_app: actionsApp },
        { id: 99, body: anchor, user: actionsUser, performed_via_github_app: actionsApp },
      ], headers: {} };
    });
    const octokit = mock as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);

    await postSummary({
      token: "token",
      usesActionsToken: true,
      report: sampleReport,
      reportPath: "ledgerful-pr-report.json",
      checkRunName: "Ledgerful PR Risk Report",
    });

    expect(octokit.rest.issues.updateComment).toHaveBeenCalledWith(
      expect.objectContaining({ comment_id: 99 }),
    );
    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
  });

  it("makes no writes when comment pagination exceeds the ownership lookup bound", async () => {
    const mock = createOctokit();
    let pagesRead = 0;
    mock.paginate.iterator.mockImplementationOnce(async function* () {
      for (let page = 0; page < 51; page += 1) {
        pagesRead += 1;
        yield { data: [], headers: { link: '<https://example.com/comments>; rel="next"' } };
      }
    });
    vi.mocked(github.getOctokit).mockReturnValue(
      mock as unknown as ReturnType<typeof github.getOctokit>,
    );

    await expect(postSummary({
      token: "token",
      usesActionsToken: true,
      report: sampleReport,
      reportPath: "ledgerful-pr-report.json",
      checkRunName: check.name,
    })).rejects.toThrow(/ownership lookup limit/);

    expect(pagesRead).toBe(50);
    expect(mock.rest.issues.updateComment).not.toHaveBeenCalled();
    expect(mock.rest.issues.createComment).not.toHaveBeenCalled();
    expect(mock.rest.checks.update).not.toHaveBeenCalled();
    expect(mock.rest.checks.create).not.toHaveBeenCalled();
  });

  it("updates the exact check run owned by the built-in Actions app", async () => {
    const octokit = createOctokit([], [
      { ...check, id: 53, app: otherApp },
      { ...check, id: 54, app: actionsApp, head_sha: "other-sha" },
      { ...check, id: 55, app: actionsApp },
    ]) as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);

    await postSummary({
      token: "token",
      usesActionsToken: true,
      report: sampleReport,
      reportPath: "ledgerful-pr-report.json",
      checkRunName: "Ledgerful PR Risk Report",
    });

    expect(octokit.rest.checks.update).toHaveBeenCalledWith(
      expect.objectContaining({ check_run_id: 55 }),
    );
    expect(octokit.rest.checks.create).not.toHaveBeenCalled();
  });

  it("post_high_report_updates_neutral_check", async () => {
    const octokit = createOctokit([], [
      { ...check, id: 53, app: otherApp },
      { ...check, id: 54, app: actionsApp, head_sha: "other-sha" },
      { ...check, id: 55, app: actionsApp },
    ]) as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);
    const highReport = { ...sampleReport, riskLevel: "high" as const };

    await postSummary({
      token: "token",
      usesActionsToken: true,
      report: highReport,
      reportPath: "ledgerful-pr-report.json",
      checkRunName: "Ledgerful PR Risk Report",
    });

    expect(octokit.rest.checks.update).toHaveBeenCalledWith(
      expect.objectContaining({ check_run_id: 55, conclusion: "neutral" }),
    );
    expect(octokit.rest.checks.create).not.toHaveBeenCalled();
  });

  it("creates new reports when the custom token identity cannot be verified", async () => {
    const octokit = createOctokit(
      [{ id: 99, body: anchor, user: actionsUser, performed_via_github_app: actionsApp }],
      [{ ...check, id: 55, app: actionsApp }],
    ) as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);

    await postSummary({
      token: "custom",
      report: sampleReport,
      reportPath: "ledgerful-pr-report.json",
      checkRunName: check.name,
    });

    expect(octokit.rest.issues.updateComment).not.toHaveBeenCalled();
    expect(octokit.rest.checks.update).not.toHaveBeenCalled();
    expect(octokit.rest.issues.createComment).toHaveBeenCalledOnce();
    expect(octokit.rest.checks.create).toHaveBeenCalledOnce();
  });

  it("lets an authenticated custom-token user update a directly authored comment", async () => {
    const user = { id: 123, type: "User" };
    const mock = createOctokit([
      { id: 97, body: anchor, user: { id: 10 } },
      { id: 98, body: anchor, user, performed_via_github_app: otherApp },
      { id: 99, body: anchor, user },
    ], [{ ...check, id: 55, app: actionsApp }]);
    mock.rest.users.getAuthenticated.mockResolvedValueOnce({ data: user });
    const octokit = mock as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);

    await postSummary({
      token: "custom",
      report: sampleReport,
      reportPath: "ledgerful-pr-report.json",
      checkRunName: check.name,
    });

    expect(octokit.rest.issues.updateComment).toHaveBeenCalledWith(
      expect.objectContaining({ comment_id: 99 }),
    );
    expect(octokit.rest.checks.update).not.toHaveBeenCalled();
    expect(octokit.rest.checks.create).toHaveBeenCalledOnce();
  });

  it("throws when token is missing", async () => {
    await expect(
      postSummary({
        token: "",
        report: sampleReport,
        reportPath: "ledgerful-pr-report.json",
        checkRunName: "Ledgerful PR Risk Report",
      }),
    ).rejects.toThrow(/GITHUB_TOKEN/);
  });

  it("throws when PR number is missing and API fallback returns nothing", async () => {
    const octokit = createOctokit([], [], []) as unknown as ReturnType<
      typeof github.getOctokit
    >;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);
    github.context.payload = {
      workflow_run: {
        head_sha: "head-sha-abc",
        pull_requests: [],
      },
    };
    await expect(
      postSummary({
        token: "token",
        report: sampleReport,
        reportPath: "ledgerful-pr-report.json",
        checkRunName: "Ledgerful PR Risk Report",
      }),
    ).rejects.toThrow(/pull request number/);
    expect(
      octokit.rest.repos.listPullRequestsAssociatedWithCommit,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "test-org",
        repo: "test-repo",
        commit_sha: "head-sha-abc",
      }),
    );
  });

  it("uses report.prNumber as primary path without calling the commit API", async () => {
    const octokit = createOctokit([], []) as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);
    // No PR in payload (fork PR case)
    github.context.payload = {
      workflow_run: {
        head_sha: "head-sha-abc",
        pull_requests: [],
      },
    };

    const reportWithPr: PrScanReport = {
      ...sampleReport,
      prNumber: 123,
    };

    await postSummary({
      token: "token",
      report: reportWithPr,
      reportPath: "ledgerful-pr-report.json",
      checkRunName: "Ledgerful PR Risk Report",
    });

    expect(octokit.rest.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({ issue_number: 123 }),
    );
    expect(
      octokit.rest.repos.listPullRequestsAssociatedWithCommit,
    ).not.toHaveBeenCalled();
  });

  it("falls back to listPullRequestsAssociatedWithCommit when prNumber absent and pull_requests empty", async () => {
    const octokit = createOctokit(
      [],
      [],
      [
        {
          number: 55,
          state: "open",
          head: { sha: "head-sha-abc" },
        },
      ],
    ) as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);
    github.context.payload = {
      workflow_run: {
        head_sha: "head-sha-abc",
        pull_requests: [],
      },
    };

    await postSummary({
      token: "token",
      report: sampleReport,
      reportPath: "ledgerful-pr-report.json",
      checkRunName: "Ledgerful PR Risk Report",
    });

    expect(
      octokit.rest.repos.listPullRequestsAssociatedWithCommit,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        commit_sha: "head-sha-abc",
      }),
    );
    expect(octokit.rest.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({ issue_number: 55 }),
    );
  });

  it("prefers open PR with exact head.sha when multiple PRs are associated", async () => {
    const octokit = createOctokit(
      [],
      [],
      [
        {
          number: 10,
          state: "closed",
          head: { sha: "head-sha-abc" },
        },
        {
          number: 20,
          state: "open",
          head: { sha: "other-sha" },
        },
        {
          number: 30,
          state: "open",
          head: { sha: "head-sha-abc" },
        },
        {
          number: 40,
          state: "open",
          head: { sha: "head-sha-abc" },
        },
      ],
    ) as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);
    github.context.payload = {
      workflow_run: {
        head_sha: "head-sha-abc",
        pull_requests: [],
      },
    };

    await postSummary({
      token: "token",
      report: sampleReport,
      reportPath: "ledgerful-pr-report.json",
      checkRunName: "Ledgerful PR Risk Report",
    });

    // First open + exact head.sha match wins (PR 30, not closed 10 or open-other-sha 20).
    expect(octokit.rest.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({ issue_number: 30 }),
    );
  });

  it("does not select a closed PR when only closed associations exist", async () => {
    const octokit = createOctokit(
      [],
      [],
      [
        {
          number: 10,
          state: "closed",
          head: { sha: "head-sha-abc" },
        },
        {
          number: 11,
          state: "closed",
          head: { sha: "other-sha" },
        },
      ],
    ) as unknown as ReturnType<typeof github.getOctokit>;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);
    github.context.payload = {
      workflow_run: {
        head_sha: "head-sha-abc",
        pull_requests: [],
      },
    };

    await expect(
      postSummary({
        token: "token",
        report: sampleReport,
        reportPath: "ledgerful-pr-report.json",
        checkRunName: "Ledgerful PR Risk Report",
      }),
    ).rejects.toThrow(/pull request number/);
    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
  });

  it("throws a clear error when commit association list is empty", async () => {
    const octokit = createOctokit([], [], []) as unknown as ReturnType<
      typeof github.getOctokit
    >;
    vi.mocked(github.getOctokit).mockReturnValue(octokit);
    github.context.payload = {
      workflow_run: {
        head_sha: "head-sha-abc",
        pull_requests: [],
      },
    };

    await expect(
      postSummary({
        token: "token",
        report: sampleReport,
        reportPath: "ledgerful-pr-report.json",
        checkRunName: "Ledgerful PR Risk Report",
      }),
    ).rejects.toThrow(/Could not determine pull request number/);
  });
});
