# STEP スタッフ用 OAuth 接続

Cloudflare の OAuth Provider が ChatGPT の OAuth 認可コード、PKCE S256、トークンを処理します。STEP スタッフポータルと同じオリジンの承認画面では、同ポータルにログイン済みのセッションだけを読み取り、本人の承認ボタン操作で STEP 管理の専用 Worker に HTTPS POST します。パスワードの入力欄はありません。Worker は同意画面から戻るリクエストを短時間の Cookie と照合し、既存の `verifySystemPortal` で本人・権限を検証します。同じ検証を各ツール呼び出しで行い、STEP ログアウトは OAuth トークンを持っていても拒否します。

## 架空データでの検証

```sh
node --test tests/*.test.mjs
cd chatgpt
npm ci
node --test step-oauth.test.mjs
npx wrangler deploy --config wrangler.oauth.toml --dry-run
```

OAuth テストは実ライブラリを使い、Cloudflare KV、ChatGPT のクライアント情報、STEP 認証・配信 API をローカルで置き換えます。認証なしの拒否、同意 Cookie 不一致の拒否、認可コードと PKCE、プレビュー、承認なしの送信拒否、模擬送信、STEP ログアウト後の拒否を検証します。実在のスタッフ・生徒情報を使用しません。

## 反映と接続

1. OAuth 版の Worker をデプロイする前に、既存 Worker の有効バージョンを記録します。STEP 管理下に専用 KV を作成し、プライベートな Wrangler 設定に `OAUTH_KV` としてバインドします。既存の `STEP_GAS_URL` と架空データ試験設定を維持します。デプロイ直後は `STEP_MCP_OAUTH_ENABLED` を未設定にします。
2. `chatgpt-consent.html` と `chatgpt/step-consent.js` を STEP の GitHub Pages に公開します。現行スタッフ認証のオリジンは `https://stepkobetsu-hub.github.io` です。OAuth クライアントは ChatGPT のクライアント情報 URL と公式コールバック URL に制限しています。
3. 使用を認めたスタッフのログイン ID を、本人専用の GAS API キーに対応付けた JSON として `STEP_STAFF_API_KEYS` シークレットに設定します。GAS には既存版に対して `ChatgptNonarrival.gs` の差分を適用し、OAuth 用の各キーに対応する `STEP_NONARRIVAL_KEY_<ハッシュ>` を `{"loginId":"対象スタッフID","schools":["担当校舎"],"allowOauthSession":true}` で設定します。スタッフがポータルで接続を承認すると、セッションを Apps Script がサーバー間で検証します。セッショントークンを手動で設定する作業は不要です。値をチャット・ソース・台帳に記録しないでください。
4. 架空データの環境で OAuth 付き `/mcp` を ChatGPT のカスタム MCP に登録し、CIMD を選択します。プレビューと明示承認後の模擬送信を確認してから、対象スタッフの同意操作で本番接続を行います。セッションは OAuth トークンの有効期間内でも STEP 側で失効できます。
5. 停止時は `STEP_MCP_OAUTH_ENABLED` を解除します。既存の Apps Script と Postmark 本番配信関数は変更しません。
