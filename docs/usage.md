# 使い方ガイド

## インストール

### Claude Code にスキルとして追加する

スキルのフォルダを `~/.claude/skills/` にコピーします。特定のプロジェクトだけで使う場合は、プロジェクト内の `.claude/skills/` にコピーします。

```bash
git clone https://github.com/thanhbk55/scs-assist.git
cp -R scs-assist/skills/scs-assessment ~/.claude/skills/
```

### Claude Code にプラグインとして追加する

Claude Code の中で次のコマンドを実行します。

```text
/plugin marketplace add thanhbk55/scs-assist
/plugin install scs-assessment@scs-assist
```

### ほかのエージェントで使う

Agent Skills 形式に対応したエージェントでは、`skills/scs-assessment` フォルダを、そのエージェントがスキルを読み込むフォルダに置きます（Codex の場合は `~/.agents/skills/`）。Claude Code 以外での動作は確認していません。

### CLI だけで使う

スキルのフォルダには CLI が含まれており、エージェントがなくても使えます。

```bash
alias scs='node ~/.claude/skills/scs-assessment/scripts/scs.mjs'
scs help
```

## 作業の流れ

AI エージェントに依頼すると、次の順に進みます。各段階で使う CLI のコマンドも示します。

| 段階 | 内容 | 主なコマンド |
| --- | --- | --- |
| 1. 準備 | ワークスペースを作り、公式文書を取り込んで検証する | `init`、`sources import` |
| 2. 取得単位・適用範囲 | 適用範囲に関する質問事項に回答し、資産の一覧を整理する | `scope questions`、`scope asset`、`scope check` |
| 3. 自己評価 | 現状を聞き取り、事実・証跡を記録し、行ごとに評価結果と回答を提案する。組織が内容を確認して確定する | `assess batch`、`assess confirm` |
| 4. 改善 | 不足している項目を改善タスクにし、必要な規程や台帳の下書きを作る | `assess gaps`、`task add`、`doc draft` |
| 5. 資料の出力 | アセスメントシートと資料一式を出力し、記入内容を組織内で読み合わせる | `export bundle`、`export xlsx --ready` |
| 6. 確認のあと | ★3確認責任者の確認、自己適合宣言、PDF 化のあと、PDF のハッシュ値を計算する | `hash` |

途中で中断しても、内容はワークスペースに保存されています。再開するときは `status` で現在の状態と次の作業を確認します。

### 自己評価の進め方

- 事実は一度記録すれば、関係する複数の行で使えます。事実を変更すると、その事実を根拠にした行は「再確認が必要」になります。
- 行ごとの状態は「未評価」「不明」「適合（候補）」「不適合（候補）」「適合（確認済み）」「不適合（確認済み）」のいずれかです。アセスメントシートに記入されるのは確認済みのものだけです。
- 確認の記録には、確認した人の役職と氏名が必要です。組織名では記録できません。
- 確認のあとで取得単位・適用範囲（取得単位・適用範囲の欄、適用範囲に関する質問への回答、適用範囲内の資産）を変更すると、確認済みの記入内容と対象外の判断は「再確認が必要」になり、確認し直すまでアセスメントシートに記入されません。
- 確認の記録には特定の人の役職・氏名が必要です。「利用者」「担当者」のような一般的な呼び方や AI の名前では記録できません。
- 確認済みの記入内容に仮の記載（XX、〇〇、【要確認】など）が残っている場合は、★3確認責任者に渡すアセスメントシートを出力できません。
- 対象外は、自己評価等ガイド別紙の「対象外となるための条件」に沿って扱います。条件が「該当なし」の評価基準を対象外にした場合は、★3確認責任者の判断が必要な事項として示します。

### AI エージェントとのやり取りについて

- エージェントは、最初に一度、非公式のツールであることと、読んだ内容がモデルの提供者に送信されることを伝えます。
- 利用者のファイルを読む前や、記入内容を表示する前には確認を求めます。
- エージェントの提案は、利用者が確認するまで組織の回答にはなりません。

## 出力される資料

`export bundle` は、ワークスペースの `exports/bundle-<日時>/` に次のファイルを出力します。

| ファイル | 内容 |
| --- | --- |
| `assessment-sheet-DRAFT-*.xlsx` | 公式のアセスメントシートの写しに、組織が確認した内容だけを記入した下書き |
| `unresolved.md` | 記入しなかった項目とその理由（未確認、不明、未評価など） |
| `entries-for-review.md` | 記入される内容の全文。提出前に組織内で読み合わせるためのものです |
| `scope-summary.md` | 取得単位・適用範囲の整理 |
| `gap-analysis.md`、`gap-analysis.csv` | ギャップ分析 |
| `remediation-plan.csv` | 改善計画 |
| `evidence-index.csv` | 証跡の一覧（所在などの情報だけで、ファイルそのものは含みません） |
| `review-report.md` | 出力したアセスメントシートの機械的なレビュー結果 |

★3確認責任者に渡すアセスメントシートは、`export xlsx --ready` で「専門家確認用」として出力します。必須項目がすべて記入・確認されている場合にだけ出力でき、足りない項目があれば一覧で示します。保存する前に、書き込んだ結果をレビューし、要修正の指摘が残っていれば保存しません。「専門家確認用」は記入がそろっていることを示すだけで、適合していることを意味するものではありません。

★3確認責任者の確認欄と自己適合宣言の欄には記入しません。出力のたびに、公式の記載・書式・入力規則・★4 用のシートが変わっていないことをセル単位で検証します。

## CLI での使い方

### 自己評価を始める

```bash
scs init ~/scs-work/sample --name "株式会社サンプル"
scs sources import -w ~/scs-work/sample ~/Downloads/SCS-*.xlsx ~/Downloads/SCS-*.pdf
scs status -w ~/scs-work/sample
```

### 評価基準を確認する

```bash
scs criteria get -w ~/scs-work/sample 4-1-3-2
```

### 記入済みのアセスメントシートをレビューする

```bash
scs review ~/Documents/assessment-sheet.xlsx --out review-report.md
```

検証済みの版をもとにしたシートであれば、様式の内容から自動で認識します。ファイルは読み取るだけで、変更しません。

### 最終 PDF のハッシュ値を計算する

```bash
scs hash assessment-sheet-signed.pdf --out sha256.txt
```

すべてのコマンドとオプションは [CLI リファレンス](../skills/scs-assessment/references/cli.md) を参照してください。

## ワークスペースの移行

`workspace export` でワークスペースを1つの JSON ファイルに書き出し、`workspace import` で別の場所に復元できます。公式文書は含まれないため、復元したあとに同じ版の公式文書を取り込みます。書き出したファイルには回答内容が含まれます。

```bash
scs workspace export -w ~/scs-work/sample --out sample.json
scs workspace import sample.json --into ~/scs-work/sample-copy
```
