# ステージングの配信と復旧

自分の端末で予報表示を試すための環境です。[Deploy staging](.github/workflows/staging.yml) を GitHub Actions から手動で実行したときだけ、`main` の対象コミットを Cloudflare Workers に配信します。push や PR では更新しません。

## 初回の設定

1. Cloudflare 管理下のゾーンで、ステージング専用の未使用のホスト名と Worker 名を決めます。[Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) の DNS レコードと証明書はデプロイ時に Cloudflare が用意します。既存の公開サイトや Worker は流用しません。
2. 初回配信の**前に** [Cloudflare Access のセルフホスト型アプリ](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)を作ります。Public hostname に対象ホスト名を指定し、[Path は空欄](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)にして、全パスを保護します。Allow の対象はまず自分のメールアドレスに限定します。ほかのアプリで同じホストのパスを指定したり、公開パス、Bypass、OPTIONS の認証除外を設定したりしません。
3. 対象アカウントで [CI 用 API トークン](https://developers.cloudflare.com/cf/ci/)を作ります。必要な権限は Worker の作成・配信（Workers Scripts Write）、対象ゾーンの参照（Zone Read）、Access のアプリとポリシーの参照（Access: Apps and Policies Read）です。[権限の適用先](https://developers.cloudflare.com/workers/authorization/)は対象アカウントと対象ゾーンに絞ります。Access の変更権限は不要です。
4. リポジトリの [GitHub Environment](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) に `staging` を作り、デプロイ可能なブランチを `main` のみに制限します。次の設定を登録します。

| 区分 | 設定名 | 登録する内容 |
| --- | --- | --- |
| Secret | `STAGING_HOSTNAME` | Access で保護したホスト名だけを小文字で指定。スキームやパスは含めない |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | 対象のアカウント ID |
| Secret | `CLOUDFLARE_API_TOKEN` | デプロイ用 API トークン |
| Variable | `STAGING_WORKER_NAME` | 公開してよい専用 Worker 名。ホスト名を含めず、英小文字、数字、ハイフンを使用 |

実値は GitHub の設定画面で扱い、資料や Issue に貼り付けません。GitHub には配信先リンクやビルド成果物を登録しません。[Worker 設定](cloudflare.config.ts)では既定の公開 URL とバージョン別 URL を無効にします。公開 DNS や証明書の記録からホスト名が分かる場合もあるため、Access を維持します。

## 配信と確認

1. GitHub の Actions で **Deploy staging → Run workflow** を開き、`main` を選んで実行します。チェック、ビルド、ドライラン、Access の事前確認を通過した同じビルドだけを配信します。[配信スクリプト](scripts/deploy-staging.mjs)は Cloudflare CLI の出力を破棄し、失敗した段階だけを報告します。
2. プライベートブラウズでトップ画面、`/assets/terrain/manifest.json`、`/api/forecast?area=yari&model=jma_msm` を開き、未認証でアプリやデータが返らないことを確認します。認証前の画面やリダイレクト先には URL が含まれるので、スクリーンショットを GitHub に添付しません。
3. 許可したアカウントでログインし、槍ヶ岳と富士山で3モデルの比較と共有リンクからの復元を確認します。同じ時間帯に再確認しても予報の取得時刻は変わらず、次の正時以降の最初の閲覧で切り替わります。

## 利用量と費用の記録

Cloudflare の Workers Logs で対象 Worker の `event` を確認します。`refresh` は予報の新規取得成功、`hit` はキャッシュの再利用です。`usage` の `calls` はリクエストごとの推定消費量、`dayCalls` は当日分の累計です。取得前に枠を確保するため、失敗した通信も含みます。1 日の区切りは UTC 0 時（日本時間 9 時）です。

検証の区切りに、次の項目を手元に記録します。Cloudflare の実費は対象アカウントの請求画面で確認し、他のサービスと区別できない場合はその旨を記載します。実測していない項目は未確認とします。

| 確認日 | コミット | Open-Meteo 推定コール数 | Worker と Durable Objects の利用量 | 費用・対象期間 | 障害と対応 |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

## 障害時

| 表示・症状 | 確認と復旧 |
| --- | --- |
| `configuration` | 実行元、ブランチ、Environment の設定名、値の形式を確認 |
| `build`、`dry run` | Node.js 24、リポジトリ指定の pnpm とダミー設定で下記の手順を実行 |
| `build verification` | 生成した Worker の配信先と公開経路の設定を確認し、配信ファイルへホスト名が混入していないかダミー設定で確認 |
| `Cloudflare Access` | API トークンの参照権限、対象ホスト全体を保護するアプリと Allow を確認。Everyone、認証の迂回、同一ホストの別アプリ、一覧の取得漏れがあると配信を停止 |
| `deploy` | 対象ゾーン、名前の競合、トークンの権限、Workers の配信履歴を確認してから再実行 |
| `upstream-error`、`refresh-error`、`forecast-error`、`unavailable` | 上流の応答状態と利用量を確認。429 は利用枠の回復を待ち、ほかのエラーは通信や応答形式を確認して再試行 |
| `stale` | 正時をまたいだ取得や端末時刻のずれを確認し、再取得後の対象日時と取得時刻を照合 |
| `render-error`、`gpu-fallback` | 端末と描画方式を確認し、再読み込みや WebGL2 での起動を試す。[実機検証](VALIDATION.md)に結果を記録 |
| 未認証でデータが見える | 直ちに対象 Worker の公開経路を無効化。Access の設定を修正し、再配信後に全パスの認証を再確認 |
| 更新後に不具合が発生 | Cloudflare の [Rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) で互換性のある前の版に戻し、認証と動作を再確認。Durable Objects 内の利用量やキャッシュは巻き戻らない |

手元での配信前確認には実際の URL や認証情報を使わず、専用のダミー設定を使います。`.cloudflare/` を含むビルド出力は共有しません。

```sh
node --test tests/deploy-staging.test.mjs
STAGING_HOSTNAME=test.invalid STAGING_WORKER_NAME=dummy-worker pnpm build:staging
pnpm exec cf deploy --prebuilt --dry-run
```
