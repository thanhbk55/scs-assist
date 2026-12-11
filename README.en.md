# SCS Assist

Open-source help for preparing a ★3 self-assessment under Japan's SCS evaluation scheme (サプライチェーン強化に向けたセキュリティ対策評価制度, run by IPA), with an AI agent. The tool, its reports and its documentation are in Japanese; this page is a short overview.

[日本語](README.md)

> [!IMPORTANT]
> Not affiliated with or endorsed by IPA. The tool does not decide conformity, does not replace the ★3確認責任者 (the expert who confirms a ★3 assessment), and does not apply for registration.
> Supported official documents: SCS-400 v1.1, SCS-410 v1.0.1, SCS-410AP v1.0.1, SCS-620 v1.0.

## What it does

- Explains each ★3 criterion from the user's own copy of the official documents, with the source and the page to read.
- Helps define the unit and scope of registration, and checks an asset list against chapter 3 of the handbook (SCS-620).
- Runs the self-assessment as an interview. Facts are recorded once and reused; AI proposals stay proposals until a named person confirms them; unknown stays unknown.
- Reviews a filled-in assessment sheet without changing it, with the cell and the source page for every finding.
- Tracks remediation tasks and drafts rules and registers, leaving every decision to the organisation.
- Fills a copy of the official workbook with confirmed entries only, and verifies cell by cell that nothing else changed.

## Quick start

Requires Node.js 20 or newer and Claude Code.

```bash
git clone https://github.com/thanhbk55/scs-assist.git
cp -R scs-assist/skills/scs-assessment ~/.claude/skills/
```

Download the four official files from [IPA's page](https://www.ipa.go.jp/security/scs/requirements-criteria.html) (the SCS-410AP workbook is required; the others are recommended), then ask Claude Code, for example: 「★3 の自己評価を始めたいです。作業フォルダは ~/scs-work/sample に作ってください。公式文書は ~/Downloads にあります。」

Plugin installation and CLI-only use are described in [docs/usage.md](docs/usage.md) (Japanese).

## Data handling

The CLI sends nothing anywhere; its only network access is an optional download of the official documents from www.ipa.go.jp, started by the user. When used through an agent, whatever the agent reads goes to its model provider, so the CLI leaves out answers, rationales, fact values, evidence locations, confirmers' names, exclusion reasons, scope answers and values entered in a sheet unless `--content` is given. Names the work needs (of assets, facts, evidence) and remediation tasks are still printed, so this does not fully prevent confidential information from being sent. IPA's documents are not distributed with this project.

## Limitations

★3 only. The workbook is filled only for the verified version (SCS-410AP v1.0.1). Tested with Claude Code. The reading of the scheme is the developers' own and has not been reviewed by IPA or by a ★3確認責任者. See [docs/known-limitations.md](docs/known-limitations.md).

## Licence

[MIT](LICENSE). IPA's documents are not part of this project; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
