import * as fs from "node:fs";
import * as path from "node:path";
import { StringDecoder } from "node:string_decoder";
import * as core from "@actions/core";
import { exec } from "@actions/exec";
import type { PrScanReport } from "./schema.js";
import { assertSchemaVersion } from "./schema.js";

export interface ScanOptions {
  binaryPath: string;
  baseRef: string;
  headRef: string;
  outputPath: string;
  cwd: string;
}

export async function runScan(options: ScanOptions): Promise<PrScanReport> {
  const { binaryPath, baseRef, headRef, outputPath, cwd } = options;

  const range = `${baseRef}...${headRef}`;
  const args = ["scan", "--pr", range, "--format", "json"];

  let stdout = "";
  let stderr = "";
  const stdoutDecoder = new StringDecoder("utf8");
  const stderrDecoder = new StringDecoder("utf8");

  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    const input = name.toUpperCase().replaceAll("-", "_");
    if (value !== undefined && input !== "INPUT_GITHUB_TOKEN" && input !== "INPUT_ACTIONS_TOKEN_REFERENCE") {
      env[name] = value;
    }
  }
  env.LEDGERFUL_NO_NETWORK = "1";

  const exitCode = await exec(binaryPath, args, {
    cwd,
    env,
    listeners: {
      stdout: (data: Buffer) => {
        stdout += stdoutDecoder.write(data);
      },
      stderr: (data: Buffer) => {
        stderr += stderrDecoder.write(data);
      },
    },
    ignoreReturnCode: true,
  });
  stdout += stdoutDecoder.end();
  stderr += stderrDecoder.end();

  if (exitCode !== 0) {
    const detail = stderr.trim() || stdout.trim();
    throw new Error(
      `ledgerful scan failed (exit ${exitCode}). ` +
        (detail.includes("base commit") || detail.includes("fetch-depth")
          ? "The base commit is missing; ensure actions/checkout uses fetch-depth: 0. "
          : "") +
        `Error output: ${detail.slice(0, 2000)}`,
    );
  }

  const outputDir = path.dirname(outputPath);
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }
  fs.writeFileSync(outputPath, stdout, "utf8");

  const report: PrScanReport = JSON.parse(stdout) as PrScanReport;
  assertSchemaVersion(report);
  core.info(
    `Ledgerful scan complete: ${report.changeCount} changes, risk=${report.riskLevel}`,
  );
  return report;
}
