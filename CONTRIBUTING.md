# 開発に参加する

不具合の報告、改善の提案、プルリクエストを歓迎します。本ツールの性質上、次のルールをお守りください。

## 基本ルール

1. **IPA の文言をリポジトリに含めない。** 評価基準、適合基準、質問事項、公式文書の本文を、コード・テスト・テストデータ・例・Issue に貼り付けないでください。番号・セル位置・ページで参照します。テスト用のブックの文言はすべて架空のものです。公式文書の文言がリポジトリに含まれていないことは、テストで確認しています。
2. **公式文書のファイルや実際のワークスペースを含めない。** `sources/official/` は Git の対象外です。組織の自己評価の内容は、匿名化したものであってもコミットしないでください。
3. **規則には根拠を示す。** レビューや適用範囲の確認規則には、根拠となる公式文書のページを `basis` に記載します。表現から推測する規則は `origin: 'heuristic'` とします。組織が適合しているかを判定する規則は追加しません。
4. **依存パッケージを追加しない。** Node.js 20 以上の標準機能だけを使います。
5. **基本方針を変えない。** AI の提案を確認済みとして扱わない、不明を適合として扱わない、署名欄・宣言欄に記入しない、データを外部に送信しない、という方針を弱める変更は受け付けません。

## 開発の進め方

```bash
node tools/sync-core.mjs
```

```bash
node --test
```

```bash
node tools/validate-skill.mjs
```

- コアは `packages/core/src` にあり、Node.js の機能に依存しません。CLI とファイル入出力は `skills/scs-assessment/scripts/lib` にあります。
- スキルのフォルダにはコアのコピー（`scripts/core`）が含まれます。`packages/core/src` を変更したら `node tools/sync-core.mjs` を実行してください。
- 公式文書を使うテスト（`tests/acceptance/`）とデモは、公式文書がない環境では自動的にスキップされます。実行するには、[docs/sources.md](docs/sources.md) の4つのファイルを `sources/official/` に置きます（環境変数 `SCS_OFFICIAL_DIR` で別のフォルダも指定できます）。
- 利用者に表示する文言は日本語で書きます。識別子、データ構造、コードのコメントは英語です。

構成と設計の考え方は [docs/architecture.md](docs/architecture.md) を参照してください。

## 公式文書の新しい版への対応

1. 新しいファイルを `sources/official/` に置き、`sources/manifest.json`（版、日付、URL、ファイルサイズ、SHA-256）を更新します。版番号が同じでも、ファイルが差し替えられた場合はハッシュ値を更新します。登録申請の手続の文書（`procedures`。SCS-610 と様式-1）は `sources/official/procedures/` に置きます。本ツールは読み込みませんが、`tools/source-audit.mjs` がハッシュ値を確認します。
2. 2つの PDF の本文をページごとのテキストファイルに書き出します（macOS では `tools/pdf-text.swift`。ページごとに1ファイルを書き出せるツールであれば何でも構いません）。
3. `node tools/source-audit.mjs --scs410-text <フォルダ> --scs620-text <フォルダ>` を実行すると、`docs/source-audit.md` と `packages/core/src/standard/known.mjs` が生成されます。
4. 照合結果を確認します。件数、セル位置、対象外となるための条件、参照ページの違いは、すべて人が内容を理解したうえで反映してください。規則の変更は、制度に詳しい方のレビューを受けてください。
5. `node tools/sync-core.mjs` を実行し、公式文書を使うテストを含めてすべてのテストを実行し、`CHANGELOG.md` に変更を記載します。

## 報告

再現手順と期待する動作を記載してください。内容は架空のもので構いません。セキュリティ上の問題は [SECURITY.md](SECURITY.md) の手順でご連絡ください。
