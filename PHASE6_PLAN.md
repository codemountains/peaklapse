# Peaklapse Phase 6（v0.7）実装計画

自分の端末からステージングにアクセスして、槍ヶ岳と富士山の予報を3モデルで比較できるようにする。利用者がいない現段階では、無料枠で動かせて障害時に原因を追える範囲に絞る。[Issue #6](https://github.com/codemountains/peaklapse/issues/6) の正式リリース判定は v1.0 で行う。

## 対象範囲

- GitHub Actions の手動実行で Cloudflare のステージングに配信する。GitHub 上での URL 非公開と Cloudflare Access 認証を維持する。
- 非商用の検証として Open-Meteo の無料 API を使う。予報を毎正時まで共有し、ステージング全体で推定 1 日 8,000 コールを上限にする。
- Workers Logs で利用量と障害を確認できるようにし、復旧手順と利用条件・出典を整える。
- 既存の開発者モードと画面記録を活用して、実機と実景の検証手順、リリース判定の記録欄を用意する。

## ステージング環境

**配信と認証**　[Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) でアプリ、地形、写真、山名検索を配信し、同一オリジンの Worker で予報 API を提供する。現在の配信物は 1,509 ファイル、最大約 3.63 MiB で[配信上限](https://developers.cloudflare.com/workers/platform/limits/)に収まるため、R2 は追加しない。ステージング全体を [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/) で保護し、[既定の公開経路](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)と[バージョン別 URL](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/)を無効にする。

**手動デプロイ**　GitHub Actions の [`workflow_dispatch`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch) のみで開始する。対象は `main` の検証に合格したコミットを想定する。push や PR ではデプロイしない。初回に GitHub Environment と対象アカウントの Access 設定を確認する。必要な設定がなければ公開を止める。

**URL と認証情報**　ホスト名やトークンは GitHub Environment の Secrets、公開可能な設定は Variables で管理する。ブラウザは相対パスを使う。実値をコード、ドキュメント、チャット、GitHub のデプロイ先リンク、Actions のログ・要約・成果物に出さない。公開 DNS や[証明書の公開記録](https://certificate.transparency.dev/howctworks/)からホスト名が判明する可能性はある。

## 予報と利用量

**毎正時にキャッシュを切り替える。** [現在のブラウザからの直接取得](src/weather/openMeteo.ts)をステージングでは Worker 経由にする。山域とモデルを指定し、格子・変数と24時間の対象期間はサーバー側で決める。[Durable Objects](https://developers.cloudflare.com/durable-objects/) で山域・モデル・開始正時ごとに予報を共有し、最初の要求時に取得する。同じ時間帯の手動更新にも取得済みの予報を使う。利用のない時間帯は取得しない。

| 槍ヶ岳の JMA MSM を表示する例 | Open-Meteo への通信 | 画面の取得時刻 |
| --- | --- | --- |
| 10 時 05 分に2台で同時に開く | 1回 | 両方とも 10 時 05 分 |
| 10 時 40 分に手動で更新する | なし | 10 時 05 分のまま |
| 11 時以降の最初の閲覧が 11 時 03 分 | 1回 | 成功すれば 11 時 03 分 |

**表示と障害対応**　[比較表](src/components/panels/ComparisonPanel.tsx)にはサーバーの実際の取得時刻と次の切り替え時刻を表示する。正時までに上流の予報が変わっても、次の取得時に反映する。取得できなかったモデルだけ気象表示を停止し、理由と再試行方法を示す。前の時間帯の雲を新しい予報として描かない。

**利用制限と費用**　[Open-Meteo の利用条件](https://open-meteo.com/en/terms)に合わせ、再試行も含めた推定利用量を管理する。[公開計算式](https://github.com/open-meteo/open-meteo/blob/f374d1302d28d4c2a34b074fd7caa8d96e8cb75c/Sources/App/Helper/Writer/ForecastApiResult.swift#L259-L278)では、1山域の3モデルは計 136.5 コール相当。2山域とも毎時間取得すると 1 日 6,552 コールになる。推定 8,000 コールを超える新規取得を止め、有効なキャッシュは引き続き使う。将来はサーバーの環境設定で[契約者向け API](https://open-meteo.com/en/pricing)に切り替えられるようにする。

[Workers](https://developers.cloudflare.com/workers/platform/pricing/) と [SQLite を使う Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) の無料枠を前提とする。新しい有料契約は行わない。実費は対象アカウントの契約と利用量に依存する。

## 検証と運用

| 確認項目 | v0.7 で用意するもの |
| --- | --- |
| 配信と認証 | テストとビルド、未認証時のアプリ・地形・API の遮断、認証後の共有リンク復元、失敗時の URL 非表示の確認 |
| 予報取得 | 同時アクセス、手動更新、正時またぎ、利用上限、取得失敗と再試行を確認するテスト |
| 監視と復旧 | API 取得、キャッシュ利用、推定コール数、期限切れ、描画失敗の簡潔なログ。利用量・費用の確認と復旧手順 |
| 利用条件 | Open-Meteo、地理院の標高・写真、MountainSet JP の利用条件を確認し、アプリと同梱の出典表記を整備 |
| 実機 | [既存の計測表示](src/components/panels/DeveloperPanel.tsx)を使い、初期表示、FPS、発熱、電池残量の変化、画面復帰を手動で記録する手順。[既存の目安](PERFORMANCE.md)は iPhone 16 Safari で 30 fps |
| 実景 | 予報時点のスクリーンショットに対象日時、取得時刻、山域、視点、モデルを添え、後日同じ方向の写真と雲や稜線の見え方を照合する記録欄 |

[共有リンク](README.md#予報を共有する)は開いた時点の予報に更新されるため、比較には事前に残した画像を使う。専用の予報再生機能や監視ダッシュボードは v0.7 の対象外とする。

## リリース判定

**v0.7** では、保護されたステージングに手動配信でき、2山域と3モデルの比較、キャッシュ、障害時の動作を確認できることを完了条件とする。環境設定待ちで実デプロイできない場合は、未検証の項目を明記する。

**v1.0** で契約状況、運用実績、実機測定、複数条件の実景比較を確認し、再現できる範囲と限界、利用上の注意を明示して正式リリースの可否を記録する。
