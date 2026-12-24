# CLI リファレンス

実行方法: `node <skill-dir>/scripts/scs.mjs`（Node.js 20 以上、依存パッケージなし）。`scs help` でも同じ一覧を表示します。

共通オプション: `-w <dir>` ワークスペース、`--json` 機械可読な出力、`--origin ai` AI の提案として記録、`--confirmed --by "<役職 氏名>"` 指定した人が内容を確認した（`--confirmed` には `--by` が必要で、組織名は指定できません）、`--content` 記入内容（回答、根拠、事実の内容、証跡の所在、確認者、対象外とする理由、適用範囲の回答、シートの記入値）を出力に含める。記録したときの応答にも適用。

終了コード: `0` 成功、`1` メッセージで説明される問題（入力の誤り、ファイルがない、規則により拒否）、`2` `hash --verify` が一致しない、`70` 内部エラー。

`--json` を付けると、どのコマンドも `{ "ok": true, "command": "...", ... }` または `{ "ok": false, "error": "..." }` を出力します。

## 公式文書

| コマンド | 内容 |
| --- | --- |
| `sources list` | 必要な文書、IPA の公開場所、検証済みの版とハッシュ値 |
| `sources import -w DIR <files...>` | 公式文書を取り込んで検証し、基準のスナップショットを作成 |
| `sources fetch -w DIR --yes` | www.ipa.go.jp からダウンロードして取り込む（通信あり） |
| `sources status -w DIR` | 版と検証の状態 |
| `sources update -w DIR <files...> [--apply]` | 新しい版との差分を表示。`--apply` でワークスペースを新しい版に移行 |

## ワークスペース

| コマンド | 内容 |
| --- | --- |
| `init DIR [--name ..] [--privacy knowledge\|assessment\|review]` | 空のフォルダにワークスペースを作成（`init -w DIR` も可） |
| `status -w DIR` | 進み具合と次の手順 |
| `workspace export -w DIR --out FILE` | ワークスペースをバージョン付きの JSON に書き出す（公式文書は含まない） |
| `workspace import FILE --into DIR` | その JSON からワークスペースを作成。そのあと同じ版の公式文書を取り込む |

## 評価基準

| コマンド | 内容 |
| --- | --- |
| `criteria list -w DIR [--requirement 4-1-3]` | ★3 の評価基準と、行数・参照ページ |
| `criteria get -w DIR <No.>... [--requirement 4-1-3] [--brief]` | 1つまたは複数の評価基準について、要求事項、評価基準、適合基準、自己評価方法、質問事項、対象外、参照先（JSON では1つのオブジェクト、または `items`）。JSON には出典付きの引用（`quote`）が加わる |

行キーは `4-1-3-2.2` の形です（評価基準No. と、その評価基準の中での行の位置）。1つの評価基準は 1〜4 行です。

## 適用範囲

| コマンド | 内容 |
| --- | --- |
| `org set -w DIR [--name] [--address] [--unit] [--scope] [--criteria-version] [--guide-version]` | シートの登録組織の項目 |
| `scope questions -w DIR` | 適用範囲に関する質問、注記、選択肢、状態 |
| `scope answer -w DIR <S1…> --text ".." \| --file F` | 適用範囲に関する質問への回答（`S1` は選択肢のいずれか） |
| `scope asset -w DIR --type T --name ".." --scope in\|out\|unknown [...]` | 資産を追加。`--asset-id A-1` を付けると、指定したオプションだけを変更 |
| `scope check -w DIR` | SCS-620 第3章に照らした規則による確認 |
| `scope confirm -w DIR --confirmed --by "<役職 氏名>"` | 利用者が適用範囲の案を確認したことを記録 |

資産のオプション: `--exclusion-reason`、`--boundary`、`--responsibility`、`--owner`、`--note`、`--data-class`（複数指定可）、`--internet-facing yes|no`、`--only-calls-sms-mfa yes|no`、`--connected yes|no`

## 事実、証跡、自己評価

| コマンド | 内容 |
| --- | --- |
| `fact add -w DIR --name ".." [--value] [--subject] [--observed] [--source] [--evidence EV-1]` | 事実を記録 |
| `fact update -w DIR <F-1> [--value] [--observed] [--subject] [--source]` | 事実を変更。その事実を使う記入内容は再確認が必要になる |
| `fact list -w DIR [--content]` | 事実と矛盾 |
| `evidence add -w DIR --title ".." --type T [--locator] [--date] [--doc-version] [--scope] [--verification] [--document D-1]` | 文書・設定・記録の所在を追加 |
| `evidence list -w DIR [--content]` | 証跡と、それを参照している記録。所在と確認者は `--content` を付けた場合だけ表示 |
| `assess import -w DIR <filled.xlsx>` | 既存のシートの記入内容を未確認として取り込む |
| `assess list -w DIR [--requirement 4-1-3] [--criterion 4-1-3-2]` | 行ごとの自己評価結果、質問事項の有無、回答の記録と確認の状態 |
| `assess batch -w DIR --data '<JSON>' \| --file F [--origin user]` | 登録組織の項目、資産、事実、証跡、適用範囲の回答、対象外の候補、自己評価結果、回答、改善タスクを1回で記録。すべて記録されるか何も記録されないか。確認済みにはならない。指定がなければ AI の提案（[形式](#assess-batch)） |
| `assess show -w DIR <rowKey> [--content]` | 1行の公式の記載、状態、参照先 |
| `assess result -w DIR <rowKey> --status S [--rationale] [--fact] [--evidence]` | 自己評価結果の状態を記録 |
| `assess answer -w DIR <rowKey> --text ".." \| --file F [--fact] [--evidence]` | 行の質問事項への回答を記録 |
| `assess exclude -w DIR <No.> --reason ".."` | 対象外の候補。`--confirmed` で利用者が確認した対象外 |
| `assess applicable -w DIR <No.>` | 対象外を取り消す |
| `assess confirm -w DIR <targets...> --confirmed --by "<役職 氏名>"` | 対象: `row:<rowKey>`（その行の自己評価結果と、記録されていれば回答）、`result:<rowKey>`、`answer:<rowKey>`、`scope:<key>`、`organization:<field>`、`fact:<id>`、`exclusion:<No.>` |
| `assess gaps -w DIR [--all]` | 対応が必要な行と、提出準備の状態。JSON では、記録のある行は詳細を、手つかずの行はキーだけを示す。`--all` ですべて |
| `task add -w DIR --finding ".." --action ".." [--row] [--criterion] [--owner] [--due]` | 改善タスク |
| `task update -w DIR <T-1> [--status] [--owner] [--due] [--action] [--finding]` | 改善タスクを変更 |
| `task list -w DIR` | 改善タスクの一覧 |

### assess batch

`scs assess batch -w DIR --data '<JSON>'`（または `--file batch.json`）は、多くの提案を1回で記録します。最初にすべてを検証し、1件でも誤りがあれば何も記録せず、エラーで該当する項目を示します。確認は記録しません。確認はそのあと `assess confirm row:...` で行います。

```json
{
  "organization": { "name": "株式会社サンプル", "address": "…", "unit": "法人全体", "origin": "user" },
  "assets":     [{ "type": "cloud", "name": "会計 SaaS", "scope": "in", "responsibility": "…" }],
  "evidence":   [{ "ref": "rule", "title": "情報セキュリティ管理規程 v2.0", "type": "policy", "locator": "SharePoint > 規程", "date": "2026-04-01" }],
  "facts":      [{ "ref": "mfa", "name": "多要素認証", "subject": "Microsoft 365・全員", "value": "条件付きアクセスで強制", "observed": "2026-12-10", "evidence": ["rule"], "origin": "user" }],
  "scope":      [{ "key": "S2", "text": "…" }],
  "exclusions": [{ "criterion": "3-1-1-2", "reason": "…" }],
  "rows":       [{ "row": "4-1-3-1.1", "status": "conform_candidate", "rationale": "…", "answer": "…", "facts": ["mfa"], "evidence": ["rule"] }],
  "tasks":      [{ "finding": "…", "action": "…", "criterion": "4-3-4-3", "row": "4-3-4-3.1" }]
}
```

- どの項目も省略できます。`ref` は新しい事実や証跡に付ける名前で、同じ batch の後の項目から参照できます。既存のものは ID（`F-3`、`EV-2`）で参照します。
- 項目に `"origin": "user"`（利用者の言葉そのまま）がない限り、すべてあなたの提案（`origin: ai`）として記録されます。`--origin user` を付けると、batch 全体の既定が変わります。
- 資産の項目: `type`、`name`、`scope`（`in`/`out`/`unknown`）。任意で `id`（既存の資産を変更）、`responsibility`、`exclusionReason`、`boundary`、`internetFacing`、`onlyCallsSmsMfa`、`connectedToScope`（true/false）、`note`。
- 行には `status`、`answer`、またはその両方を指定できます。質問事項のない行には `answer` を指定しません。
- 応答の `coverage` は、行ごとに確認すべき適用範囲の質問（7〜12）と、回答の有無を示します。回答の内容は `--content` を付けた場合に含まれます。
- シングルクォート（'）を含む文字列は、`--file` で渡すほうが簡単です。

自己評価結果の状態: `unknown`、`conform_candidate`、`nonconform_candidate`、`conform_user_confirmed`、`nonconform_user_confirmed`。確認済みの2つの状態には `--confirmed` が必要で、`--origin ai` は指定できません。ブックに記入されるのは確認済みの状態だけです。

改善タスクの状態: `open`、`planned`、`in_progress`、`done_pending_recheck`、`closed`

## レビューと出力

| コマンド | 内容 |
| --- | --- |
| `review <file.xlsx> [-w DIR \| --template F] [--out report.md] [--today YYYY-MM-DD] [--content] [--all]` | 記入済みシートの機械的なレビュー。`--content` で記入内容を加える（利用者の同意がある場合）。`--all` で空欄をすべて個別の指摘として示す |
| `export xlsx -w DIR [--ready]` | 公式ブックの写しに、確認済みの内容を記入。`--ready` では、書き込んだ結果をレビューし、要修正の指摘がない場合にだけ保存 |
| `export bundle -w DIR` | 適用範囲の整理、ギャップ分析、改善計画、証跡の一覧、ブックの下書き、下書きのレビュー、組織内で読み合わせるための全記入内容（`entries-for-review.md`） |
| `doc list` | 下書きの種類 |
| `doc draft -w DIR <type>` | `documents/` に下書きを作成 |
| `hash <file.pdf> [--out sha256.txt] [--verify <hash\|file>]` | 最終 PDF の SHA-256。PDF の場合は、ハッシュ値報告書（SCS-610 様式-1）に記入する値（対象の PDF ファイル名、ハッシュ値、算出日、算出に使用したツール）も示す（JSON では `hashReport`。様式は `hashReport.page` から最新版を入手する。`--verify` のときは示さない） |

## ワークスペースの構成

```
<workspace>/
  workspace.json     記入・確認したすべての内容（schemaVersion 1）
  .workspace.sha256  最後に保存したときのハッシュ値。ほかの方法で変更された workspace.json は報告され、履歴に残る
  sources/           取り込んだ公式文書と、そこから作成したスナップショット
  input/             レビューのために利用者が置いたファイル（任意）
  documents/         下書き
  exports/           ブックの下書きとレポート
  backups/           以前の workspace.json（直近 30 回分）
  .gitignore         すべてを Git の対象外にする
```
