# Changelog

## [Unreleased]

### Changed

- **Default engine v0.2.28:** `action.yml`, the README example, `workflows/ledgerful-pr-scan.yml`
  and the CI smoke scan use **v0.2.28** with its Linux gnu checksum
  `8f5a5d7d32d008969bfca9736c43cdd4bf0755a69ccbb4304905a3f04a16f991`. If you set only
  `ledgerful-checksum`, set the new checksum too, or set `ledgerful-version` to the release you
  want. Otherwise the job stops because the checksum does not match.
- **New flow rows of the next engine release:** the match kind `inline_handler` is accepted. Before,
  such a report failed the whole check. A row may carry `mountPrefix`, and the comment then shows
  the whole address. An `analysisWarnings` sentence is shown as **Warnings**.
- **Routes with an empty path:** a changed route such as `@router.get("")` of FastAPI no longer
  fails the check. Before, the Action refused the report of every engine that lists it.
- **Current Action SHA in examples (v0.2.28):** the README samples and both reusable workflows pin
  `Ryan-AI-Studios/ledgerful-action@23e76df363120e304d9d7f9b726960d49a7055d5`, the merge with
  the three changes above.
- **Development tools:** `minimatch` 11.0.31, which closes a moderate notice about slow patterns. It is
  used by the lint only and is not in `dist/`.

- **Default engine v0.2.26:** `action.yml`, the README example, `workflows/ledgerful-pr-scan.yml`
  and the CI smoke scan use the published **v0.2.26** with its Linux gnu checksum
  `215445978824f1a56a68de7128afd513a2e593e7e743174b8e6dd2429ffb47b5`. If you set only
  `ledgerful-checksum`, set the new checksum too, or set `ledgerful-version` to the release you
  want; otherwise the job stops because the checksum does not match.
- **`affectedFlows.status: "incomplete"`:** engine v0.2.26 can send this new value when its index
  may be missing routes. The report is accepted, and the comment shows the flows that were found
  and says that some may be missing.
- **Current Action SHA in examples (v0.2.26):** the README samples and both reusable workflows pin
  `Ryan-AI-Studios/ledgerful-action@7f58755c2f71527fd8f53c8af955c0f16d4da3c4`, the merge that moved
  the default to v0.2.26.

- **Current Action SHA in examples (v0.2.20):** README Workflow A/B samples and both reusable
  workflows now pin `Ryan-AI-Studios/ledgerful-action@b3c17207f6dbb0e90e02f8398c240f41a20e1add`
  (the v0.2.20 default-pin merge), so copy-pasted examples get the v0.2.20 default.

- **Default engine pin v0.2.20:** `action.yml` default `ledgerful-version`,
  README Workflow A sample, `workflows/ledgerful-pr-scan.yml`, and CI smoke-scan
  pin published **v0.2.20** with Linux gnu sidecar checksum
  `f37bb0dc5309fa521a19393df8c830b2e502c5f89b392b7c2ef2a629e462ab39`.

- **Current Action SHA in examples:** README Workflow A/B samples and both reusable
  workflows now pin `Ryan-AI-Studios/ledgerful-action@4c0f512b013caa89a49127075119e8bbb349649e`
  (the v0.2.19 default-pin merge), so copy-pasted examples get the v0.2.19 default
  and the advisory `riskLevel: high` check-run behavior instead of the 7-commits-old
  v0.2.11 pin.

- **Default engine pin v0.2.19:** `action.yml` default `ledgerful-version`,
  README Workflow A sample, `workflows/ledgerful-pr-scan.yml`, and CI smoke-scan
  pin published **v0.2.19** with Linux gnu sidecar checksum
  `5401d38773e0411e1625bb8a37a00cd2aa14d8f3272b2a5c5a79dd4a1a228739`.

- **Default engine pin v0.2.14:** `action.yml` default `ledgerful-version`,
  README Workflow A sample, `workflows/ledgerful-pr-scan.yml`, and CI smoke-scan
  pin published **v0.2.14** with Linux gnu sidecar checksum
  `2b1ac064a2db39b17c0dda4a88505930f91a8ab69af00cd8c42225c1bda8f9f1`.

- **Advisory high check-run (0334):** `riskLevel: high` posts check-run
  `conclusion: neutral` (same as medium). Title/summary still say high.
  Only an explicit `fail-on` fails the Action job. Unknown levels are
  `neutral`, not silent `success`.

- **Default engine pin v0.2.12:** `action.yml` default `ledgerful-version`,
  README Workflow A sample, `workflows/ledgerful-pr-scan.yml`, and CI smoke-scan
  pin published **v0.2.12** with Linux gnu sidecar checksum
  `843d91a399570e2d7e4335e573c6a2e019dfbf727a5f01385f4613e48d93a9d4`.

- **Default engine pin v0.2.11 (0218):** `action.yml` default `ledgerful-version`,
  README Workflow A sample, `workflows/ledgerful-pr-scan.yml`, and CI smoke-scan
  pin published **v0.2.11** with Linux gnu sidecar checksum
  `5c26c34db4cc50f51a6ff0cf129ad5c175c35716941f7c6354b47f3d7aa12e1a`.
- **Action `uses:` SHA → `#13` merge (0218 / 0198-B):** README×2 +
  `workflows/ledgerful-pr-scan.yml` + `workflows/ledgerful-pr-report.yml` pin
  `Ryan-AI-Studios/ledgerful-action@2142ced7092a9b3e41cb842255272df979ed4b87`
  (PR #13 squash). No version/checksum churn; Workflow B remains report-only.
  No `src/` / `dist/`.

### Added

- **Affected flows sticky section (track 0118):** optional `affectedFlows` on PR scan schema v1|v2
  (no schema v3). When present, fail-closed `validateAffectedFlows` (status enum, flow caps,
  matchKind, optional blast `confidenceClass`) and render an **Affected flows** section after
  Test gaps with `escapeMarkdown` on method, pathPattern, handlerSymbolName, handlerFile, and
  framework. Absent key remains valid for older engines. Registered `api_routes` only — not CRG
  execution-path flows; `unavailable` is the CI index-free default (not a merge block). Visible
  rows capped at 15.
- **Test gaps sticky section (track 0115):** optional `testGaps` on PR scan schema v2.
  When present, fail-closed `validateTestGaps` (status enum, caps, mappingKind) and render a
  **Test gaps** section with `escapeMarkdown` on all dynamic fields. Absent `testGaps` remains
  valid for older engines. Honest statuses only — not line coverage; no default merge block.
