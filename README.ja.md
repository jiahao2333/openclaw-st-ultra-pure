# 🎀 openclaw-st-ultra-pure

[English](./README.md) | [简体中文](./README.zh-CN.md) | **日本語**

**SillyTavern 向け OpenClaw（Google AI Ultra プラン対応）ゼロオーバーヘッド透過プロキシプラグイン＆ワンクリック構築キット**

[![Version](https://img.shields.io/badge/Version-v1.0.2-ec6aa0.svg)](https://github.com/ziyuanlingo/openclaw-st-ultra-pure/releases/tag/v1.0.2)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![OpenClaw](https://img.shields.io/badge/OpenClaw-2026.12%2B-00b894.svg)](https://docs.openclaw.ai/providers/google-ai-ultra-plan)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-brightgreen.svg)](./plugins/st-ultra-pure/index.mjs)

---

## 開発の背景と解決する課題

OpenClaw は **Google AI Ultra** サブスクリプションアカウントでの直接 OAuth ログイン（`openclaw models auth login --provider google`）に公式対応しており、追加の API 従量課金なしで **4つの独立した日次クォータプール**（`gemini-4-carbon`、`gemini-4-hydrogen`、`gemini-4-neon`、`gemini-3.5-flash-lite`／いずれも `1M` コンテキスト・最大 `65K` 出力）を利用でき、さらに OpenAI 互換の `/v1/chat/completions` エンドポイントも標準搭載しています。

しかし、初期状態の OpenClaw Gateway にそのまま **SillyTavern** を接続してロールプレイ（RP）を行うと、**4つの深刻な内部ボトルネック**が発生します：

1. **約 14,000〜16,000 トークンの巨大な内蔵プロンプト肥大化**：最初の一言を送る前から、数十個のビルトインツール定義（10,000+ トークン）と約 7,600 文字の固定システムベース（`You are a personal assistant...`、`Execution Bias`、`Care`、`Workspace`、`Runtime`、`### Message Context`、`Model:`）が強制注入されます。また、旧設定の `systemPromptOverride` は廃止されており、`openclaw doctor` でエラーとなります。
2. **隠しメタツール `toolSearch` の混入（約 2,500+ 文字）**：`tools.deny: ["*"]` を設定しても、OpenClaw `2026.12+` では `toolSearch` と `codeMode` を明示的に無効化しない限り、`dispatch_action`・`tool_describe`・`tool_search` の3つのツールが自動的に送信されてしまいます。
3. **`contents[0]` に挿入される隠しタイムスタンプブロック `⟦openclaw:ctx⟧`**：毎ターンのユーザーメッセージ直前に、現在の日時を含む `Conversation info: ⟦openclaw:ctx⟧` という隠し JSON `user` メッセージが自動挿入されるため、トークンを浪費するだけでなく、ファンタジーや時代劇カードの没入感（時代設定）を壊してしまいます。
4. **マルチターン履歴の単一テキスト圧縮**：SillyTavern が送信した複数ターンの `[user, assistant, ...]` 履歴が、ネイティブな Gemini マルチターン配列ではなく 1つの文字列（`[Chat messages since your last reply - for context]`）に平坦化されてしまいます。

**`openclaw-st-ultra-pure`** は、OpenClaw 公式サポートのプラグインフックを用いてこれら 4つの問題を完全に解決し（`openclaw config validate`・`openclaw doctor` 完全適合）、Windows / macOS / Linux 対応の**日・英・中 3言語ワンクリックポータブル構築ウィザード**を提供します。

---

## `st-ultra-pure` の仕組み（完全 0 バイトのベース透過）

1. **第1段階（明示的 `group:*` 内蔵ツール除外 ＋ `toolSearch: false` ・SillyTavern 側ツール呼び出し／切断対策に100%対応）**：クライアント側のツールまでブロックしてしまうワイルドカード `"*"` や `toolsAllow: []` を避け、OpenClaw の全12内蔵ツールグループのみを精密に無効化します。通常の会話では上流へのツール送信は **完全ゼロ（`hasTools: false`）** となり、**SillyTavern 側で「ツール呼び出しによる切断対策（Function Calling プリセット）」や拡張機能の `tools` / `tool_choice` を使用した場合は 100% そのまま Gemini へ透過され、`tool_calls` として正常に返却されます！**
2. **第2段階（`before_model_request` 最終リクエスト書き換え）**：Google AI Ultra（`google-generative-ai` REST 層）へ送信される直前のペイロードを精密にクレンジングします：
   - **ベースプロンプト 0 バイト残留**：`## Conversation Context` 内にある SillyTavern 自身の `system` / `developer` プロンプト（キャラカード・ワールドインフォ・プリセット）のみを抽出し、OpenClaw 固有の 7,600+ 文字を **100% 除去**します（SillyTavern 側で `system` が未送信の場合は `systemInstruction` 自体を削除し、完全な 0 バイト透過を実現）。
   - **隠しメタデータ `⟦openclaw:ctx⟧` の完全除去**：自動挿入される日時 JSON ブロックやタイムスタンプ接頭辞をすべて削除します。
   - **ネイティブ・マルチターン履歴の復元**：平坦化された `User: / Assistant:` 文字列を、Gemini ネイティブの `{ role: "user" | "model", parts }` 交互配列へ再展開します（`assistant` の挨拶メッセージから始まるキャラカードにも自動対応）。

---

## クイックスタート（方法 A：ワンクリックポータブル導入 — 推奨）

Node.js が未インストール、または古いバージョンでも心配ありません！システムに Node.js `>= 24.16.0` が見つからない場合、ブートストラップが自動的にポータブル版 `Node v24.23.0` を `./runtime/node` にダウンロードし、PC のグローバル環境を一切汚さずに構築します。

### ステップ 1：セットアップウィザードの実行

- **Windows**：フォルダを展開（または `git clone`）し、**`setup.cmd`** をダブルクリック
- **macOS / Linux**：
  ```bash
  chmod +x setup.sh && ./setup.sh
  ```

ウィザードは **日本語 / English / 简体中文** に対応しており、ローカルプロキシ（不要な場合は `none` で直接接続）の自動検出、`./app` への `openclaw@latest` インストール、`./state/openclaw.json` および 4つの起動スクリプトの生成を自動で行います。

### ステップ 2：Google AI Ultra アカウントでログイン

- **Windows**：**`1_Login_Google_Ultra.cmd`** をダブルクリック
- **macOS / Linux**：**`./1_login_google_ultra.sh`** を実行

自動で開くブラウザから、**Google AI Ultra** を契約している Google アカウントでログインして認可します。
> 💡 **複数アカウント併用**：複数の Google アカウントをお持ちの場合は、スクリプト `1` を再度実行するだけでメールアドレスごとにプロファイルが追加保存されます。（※ OAuth トークンは PC 固有の DPoP ハードウェア鍵に紐づくため、`./state` フォルダを別 PC へコピーせず、各 PC でログインしてください。）

### ステップ 3：Gateway を起動して SillyTavern から接続

1. ローカルプロキシを起動します（**Windows**：**`2_Start_ST_Gateway.cmd`** をダブルクリック ｜ **macOS/Linux**：**`./2_start_st_gateway.sh`**）。使い終わったらウィンドウを閉じるだけで完全終了し、バックグラウンドに常駐しません！
2. **SillyTavern** 上部の **API接続（プラグアイコン）** を開き、以下を設定します：
   - **API**：`Chat Completion`
   - **Chat Completion Source**：`Custom (OpenAI-compatible)`
   - **Custom Endpoint (Base URL)**：`http://127.0.0.1:18789/v1`
   - **Custom API Key**：`st-openclaw-local`（※ウィザードで変更した場合はそのキー）
3. **Connect** をクリックすると、モデル選択プルダウンから以下の思考レベル別モデルをワンクリックで切り替えられます！

---

## プリセット済みモデル＆思考レベル一覧

Google AI Ultra には **4つの独立した日次クォータプール**（毎日太平洋時間の深夜0時にリセット）があります：

| クォータプール | SillyTavern モデル名 | 実モデル ID | 思考レベル | おすすめ用途 |
| :--- | :--- | :--- | :--- | :--- |
| **プール 1: Carbon** | `openclaw/st-gemini-4-carbon-high` | `google/gemini-4-carbon` | `high` | 重厚なストーリー展開・長文 RP |
| **プール 1: Carbon** | `openclaw/st-gemini-4-carbon-medium` | `google/gemini-4-carbon` | `medium` | **一番おすすめ**：表現力と速度の最適バランス |
| **プール 1: Carbon** | `openclaw/st-gemini-4-carbon-adaptive` | `google/gemini-4-carbon` | `adaptive` | 動的アダプティブ思考 |
| **プール 1: Carbon** | `openclaw/st-gemini-4-carbon-low` | `google/gemini-4-carbon` | `low` | 軽快な日常会話 |
| **プール 1: Carbon** | `openclaw/st-gemini-4-carbon-off` | `google/gemini-4-carbon` | `off` | 思考オフ／プリセット側 CoT 制御用 |
| **プール 2: Hydrogen** | `openclaw/st-gemini-4-hydrogen-high` | `google/gemini-4-hydrogen` | `high` | 第2フラッグシップ枠（High） |
| **プール 2: Hydrogen** | `openclaw/st-gemini-4-hydrogen-medium` | `google/gemini-4-hydrogen` | `medium` | 第2フラッグシップ枠（Medium） |
| **プール 2: Hydrogen** | `openclaw/st-gemini-4-hydrogen-low` | `google/gemini-4-hydrogen` | `low` | 第2フラッグシップ枠（Low） |
| **プール 2: Hydrogen** | `openclaw/st-gemini-4-hydrogen-off` | `google/gemini-4-hydrogen` | `off` | 第2フラッグシップ枠（Off） |
| **プール 3: Neon** | `openclaw/st-gemini-4-neon-high` | `google/gemini-4-neon` | `high` | 第3独立プール（High） |
| **プール 3: Neon** | `openclaw/st-gemini-4-neon-medium` | `google/gemini-4-neon` | `medium` | 第3独立プール（Medium） |
| **プール 3: Neon** | `openclaw/st-gemini-4-neon-low` | `google/gemini-4-neon` | `low` | 第3独立プール（Low） |
| **プール 3: Neon** | `openclaw/st-gemini-4-neon-off` | `google/gemini-4-neon` | `off` | 第3独立プール（Off） |
| **プール 4: Flash-Lite** | `openclaw/st-gemini-3-5-flash-lite-medium` | `google/gemini-3.5-flash-lite` | `medium` | 要約・ステータス表更新・軽量枠 |
| **プール 4: Flash-Lite** | `openclaw/st-gemini-3-5-flash-lite-off` | `google/gemini-3.5-flash-lite` | `off` | 高速補助タスク |

---

## 方法 B：既存の OpenClaw 環境への手動プラグイン導入

すでにグローバルの `openclaw` を運用している場合：

1. 本リポジトリの `./plugins/st-ultra-pure` フォルダを任意の固定パスへコピーします。
2. [`examples/openclaw.st-snippet.json`](./examples/openclaw.st-snippet.json) の設定を既存の `openclaw.json` にマージします（`plugins.load.paths` を実際の絶対パスに変更してください）。
3. `openclaw config validate` で検証後、Gateway を再起動すれば適用完了です。

---

## テストの実行

```bash
npm test
```

## ライセンス

[MIT License](./LICENSE) のもとで公開されています。
