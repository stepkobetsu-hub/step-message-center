# STEP 未到着連絡の ChatGPT MCP 接続

既存の Apps Script の専用 API を呼び出す Streamable HTTP サーバーです。通常配信、Postmark、既存の HTTP API は従来どおり使用します。

## 架空データでの接続確認

Worker に `STEP_MCP_TEST_ENABLED=true` を設定します。ChatGPT の「プラグイン」の追加メニューから、カスタム MCP サーバーとして Worker の `/mcp-test` を認証なしで登録します。このルートは Apps Script を呼び出さず、架空校の「架空 テスト生徒」だけを照合します。適当な授業日時でプレビューし、表示後に明示承認して送信をシミュレーションします。結果は `SIMULATED` でメール送信件数はゼロです。試験後はこの環境変数を解除します。

## 本番接続

- STEP 管理下の OAuth 認可サーバーに ChatGPT の OAuth クライアントを登録します。対象リソースは Worker の完全な HTTPS `/mcp` URL、スコープは `step:nonarrival` です。ChatGPT が示すコールバック URI と OAuth クライアント設定を使ってください。
- Worker に `STEP_MCP_PUBLIC_URL`、`STEP_OAUTH_ISSUER`、`STEP_OAUTH_INTROSPECTION`、`STEP_GAS_URL` を設定します。OAuth トークン確認の Authorization 値は `STEP_OAUTH_INTROSPECTION_AUTH`、検証済みの OAuth subject と本人専用 STEP API キーの対応表は `STEP_STAFF_API_KEYS` に Worker Secret として保存します。失効を反映でき、issuer・対象リソース・subject・スコープを返す introspection エンドポイントが必要です。
- [既存 API の手順](chatgpt-nonarrival.md) に従い、利用者別のキー、スタッフ本人の STEP セッション、校舎権限、監査シートを Apps Script に登録します。スタッフ権限と在籍情報は Apps Script で検証します。
- 架空データによる試験の完了後、`STEP_MCP_ENABLED=true` と既存 API の有効化設定を反映し、ChatGPT で `/mcp` を OAuth 付きの非公開プラグインとして登録します。ツール実行の確認設定で送信時の承認を有効にします。既存 Postmark 配信は Apps Script の現行送信関数を通ります。

ローカル検証は `node --test tests/*.test.mjs` です。
