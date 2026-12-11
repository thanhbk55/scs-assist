# ワークスペースのデータ形式（スキーマ バージョン 1）

ワークスペースは、1つの JSON 文書 `workspace.json` と、その周辺のファイルで構成されます。`scs workspace export` で書き出す内容も同じ文書です。正確な定義は `packages/core/src/workspace/model.mjs` の `validateWorkspace()` です。

```
<ワークスペース>/
  workspace.json       この文書
  .workspace.sha256    最後に保存したときのハッシュ値（ほかの方法による変更の検出に使用）
  sources/             取り込んだ公式文書、sources.json、snapshot.json（解析した基準）
  input/               レビューのために置いたファイル（任意）
  documents/           下書き
  exports/             出力したアセスメントシート、資料一式、レポート
  backups/             以前の workspace.json（直近 30 回分）
  .gitignore           すべてのファイルを Git の対象外にする設定
```

## 最上位の項目

| 項目 | 型 | 内容 |
| --- | --- | --- |
| `schemaVersion` | `1` | 異なる番号の文書は読み込みません |
| `kind` | `"scs-assist-workspace"` | |
| `project` | object | `id`、`name`、`createdAt`、`privacyMode`（`knowledge` \| `assessment` \| `review`） |
| `snapshot` | object \| null | 固定している基準: `id`、`templateFingerprint`、`sources[]`（`documentId`、`version`、`sha256`、`status`）、`status`、`pinnedAt` |
| `organization` | map | `orgName`、`orgAddress`、`unit`、`scope`、`criteriaVersion`、`guideVersion` → 記入項目 |
| `scope` | object | `answers`（質問のキー → 記入項目）、`assets[]`、`status`（`draft` \| `user_confirmed`）、`confirmed` |
| `facts` | array | 事実（下記） |
| `evidence` | array | 証跡（下記） |
| `criteria` | map | 評価基準No. → 対象外の扱い |
| `rows` | map | 行キー → `{ result?, answer? }` |
| `tasks` | array | 改善タスク |
| `documents` | array | 下書きなどの文書 |
| `exports` | array | 出力の記録（ハッシュ値を含む） |
| `history` | array | `{ at, action, target, origin }`。識別子と操作だけを記録し、記入内容は含めません |

## 共通の形式

**記入項目**（登録組織の項目、適用範囲の回答、行の回答）: `{ text, origin, confirmed, updatedAt, stale? }`

- `origin`: `user`（利用者が入力）、`ai`（AI の提案）、`import`（ファイルから取り込み）
- `confirmed`: `null`、または利用者が内容を確認した場合は `{ at, by }`。`ai`・`import` の記入と同時に確認済みにすることはできません。
- `stale`: 前提が変わった場合に付きます。`{ reason, since, fact? | scope? | previousSnapshot? }`。`reason` は `fact-changed`、`scope-changed`、`official-text-changed`、`row-removed-from-standard` のいずれかです。`scope-changed` は、確認のあとで取得単位・適用範囲（登録組織の取得単位・適用範囲の欄、適用範囲に関する質問への回答、適用範囲内の資産）が変わったことを示します。
- 空白文字だけの文字列は、空として扱います（記録できず、記入済みとしても扱いません）。`stale` の付いた項目は様式に記入しません。

**行キー**: `<評価基準No.>.<n>`（その評価基準の n 行目）。例: `4-1-3-2.2`。数字・ハイフン・ドットだけで構成され、コマンドラインで引用符なしに使えます。

## 各記録

**評価結果**（`rows[key].result`）: `{ status, rationale, factRefs[], evidenceRefs[], origin, confirmed, updatedAt, stale? }`。`status` は `unknown`、`conform_candidate`、`nonconform_candidate`、`conform_user_confirmed`、`nonconform_user_confirmed` のいずれかです。評価結果のない行は「未評価」です。

**対象外の扱い**（`criteria[No.]`）: `{ applicability, reason, origin, confirmed, needsExpertJudgement, updatedAt, stale? }`。`stale` は、確認のあとで取得単位・適用範囲が変わったことを示し（`reason: scope-changed`）、`exclusion:<No.>` を確認し直すまで対象外として記入しません。`applicability` は `applicable`、`exclusion_candidate`、`excluded_confirmed` のいずれかです。`needsExpertJudgement` は、自己評価等ガイドで「対象外となるための条件」が「該当なし」とされている評価基準の場合に `true` になります。

**資産**（`scope.assets[]`）: `{ id, type, name, scope, owner, responsibility, dataClasses[], internetFacing, onlyCallsSmsMfa, connectedToScope, exclusionReason, boundaryProtection, note, origin, confirmed, updatedAt }`。`type` は `server`、`internet_server`、`endpoint`、`byod`、`network_device`、`cloud`、`shared_network`、`ot`、`product`、`vendor_device`、`dev_environment`、`other` のいずれか、`scope` は `in`、`out`、`unknown` のいずれかです。

**事実**（`facts[]`）: `{ id, subject, name, value, observedAt, source, evidenceRefs[], origin, confirmed, updatedAt }`。`value` が `null` の事実は「分からないことが分かっている」ことを表します。対象と名称が同じで値の異なる確認済みの事実は、矛盾として扱います。

**証跡**（`evidence[]`）: `{ id, title, type, locator, date, version, scope, verification, documentId, sha256, origin, confirmed, updatedAt }`。`type` は `declaration`、`policy`、`configuration`、`operation_record`、`external`、`verification` は `user_reported`、`user_confirmed`、`reviewed_document` のいずれかです。所在などの情報だけを記録し、ファイルそのものは保存しません。

**改善タスク**（`tasks[]`）: `{ id, finding, action, rowKeys[], criterionIds[], owner, due, status, origin, updatedAt }`。`status` は `open`、`planned`、`in_progress`、`done_pending_recheck`、`closed` のいずれかです。`owner` と `due` は、利用者が指定しない限り `null` です。

**文書**（`documents[]`）: `{ id, type, title, status, version, path, relatedRequirements[], generated, createdAt }`。`status` は `draft`、`approved`、`retired` のいずれかです。

**出力の記録**（`exports[]`）: `{ id, kind, file, templateSha256, outputSha256, snapshotId, cellsWritten, unresolved, at }`。`kind` は `draft` または `for-expert-review` です。

## 書き出しファイル

`scs workspace export` は `{ "kind": "scs-assist-export", "exportVersion": 1, "exportedAt", "tool", "workspace": { … } }` を書き出します。公式文書は含まれないため、読み込む側でも同じ版の公式文書を取り込みます（固定している版の ID を照合します）。

## スキーマの変更

以前のバージョンのツールが誤って解釈するような変更には、新しい `schemaVersion` と明示的な移行手順を用意します。ツールは、知らないバージョンの文書を開きません。
