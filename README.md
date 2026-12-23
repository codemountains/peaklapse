# Peaklapse v0.2 — 槍ヶ岳の雲を予報モデルで見比べる

Open-Meteo から槍ヶ岳の予報を取得し、国土地理院の地形と写真に立体雲を重ねて表示します。山頂と雲の高さの関係を、同じ日時・視点で気象庁の **JMA MSM** と米国海洋大気庁の **NOAA GFS** に切り替えて比較できます。

| JMA MSM | NOAA GFS |
| --- | --- |
| ![JMA MSM の予報から推定した槍ヶ岳周辺の雲](output/playwright/forecast-msm.png) | ![NOAA GFS の同時刻・同視点での描画](output/playwright/forecast-gfs.png) |

2026年12月24日 08:00 JST を対象にした予報の表示例です。雲量と風速を参照した気圧面の海抜高度を左上に表示しています。

**雲の形や位置、山頂からの視界は推定表現です。** 槍ヶ岳1地点の予報から雲の層を1つ推定し、同じ条件を周辺にも適用します。視点を穂高連峰に移しても予報地点は槍ヶ岳のままです。実際に稜線が見えるか、登山できるかをこの表示だけで判断しないでください。

## 起動する

Node.js 24 と pnpm を使用します。開発時は Node.js 24.16.0 と pnpm 11.25.0 で確認しました。生成済みの地形・写真・ノイズを同梱しています。画面を開くだけなら次のコマンドで起動できます。

```sh
pnpm install
pnpm dev
```

Vite が表示した [ローカル URL](http://localhost:5173/) を開きます。地形は同梱データを使い、予報はブラウザから Open-Meteo の非商用向け無料 API に接続して取得します。API キーは不要です。配布用の `dist/` は HTTP サーバーの公開ルートに置きます。ファイルを直接開くとモジュールやデータの取得が失敗します。

## 予報を比較する

1. 起動すると JMA MSM の予報を取得します。タイムラインは現在の正時から23時間先まで、1時間刻みの24時点です。表示は日本時間（JST）です。
2. 下部のスライダーで時刻を選び、視点メニューで「槍ヶ岳山頂」などに移動します。日の出・日の入りの印を押すと最も近い予報時刻に移動します。再生すると2秒ごとに1時間進みます。
3. 下部の「JMA MSM」を開き「NOAA GFS」に切り替えます。視点と予報対象日時を保つので、同じ条件で比較できます。左上の「取得」は端末が予報を受信した日時です。
4. 「設定」で雲底と雲頂の推定値を、「気圧面ごとの予報値」で計算に使った各高度の雲量と風を確認できます。表で強調された行が雲層を代表する気圧面です。画面左上にもその面の海抜高度・雲量・風速を表示します。代表面の高さと山頂の標高には差があります。

正時を過ぎると対象期間を更新し、選んだ日時が範囲外なら先頭に移ります。手動で更新するには予報モデルのメニューから「最新の予報を取得」を選びます。通信失敗や描画に必要な値の欠損時は気象表示を停止します。「再試行」で取得し直すか、別のモデルを選んでください。特定の時刻だけデータが足りない場合は、スライダーで別の時刻へ移動できます。

### 雲の見方

850・800・700・600・500 hPa の各気圧面の海抜高度を使います。雲量が20%以上の面のうち山頂（3,180 m）に最も近い面を選び、上下に連なる雲の範囲を隣接面の中間まで広げます。全て20%未満なら雲量が最大の面を使い、全て0%なら雲を描きません。離れた別の雲層や地点ごとの違いは表現できません。雲の細かな形や切れ間はノイズで生成します。[推定方法と制約](ARCHITECTURE.md#気象データの境界) も参照してください。

## 開発環境

### 地形を再取得・再生成する

Python 3.9 以上と NumPy、Pillow を使います。新規環境にはサポート中の Python を推奨します。プロジェクト直下で実行してください。

```sh
pnpm install
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
pnpm data:prepare
pnpm dev
```

`data:prepare` は `.venv` を自動検出します。標高と写真の原タイルを `.cache/gsi/` にキャッシュし、生成物を `public/assets/` に書き出します。ネットワークとディスクを使うのは主に初回です。原タイルを全て再取得する場合は数分以上かかります。並列数は最大 2 です。ビルド後に変更したデータを配布用に反映する場合は再ビルドします。

```sh
# 小さな範囲で試す。実行するたびにアプリの対象範囲が切り替わる
pnpm data:prepare --radius 1 --max-zoom 14
# 槍ヶ岳の全範囲に戻す
pnpm data:prepare --lat 36.341944444444444 --lon 137.64749999999998 --radius 50 --max-zoom 16
# 原タイルのキャッシュが揃っている場合
pnpm data:prepare --offline
# 固定シードで雲のノイズだけを生成する
.venv/bin/python scripts/noise.py --seed 3180
```

範囲は km、経緯度は十進度です。指定座標を中心とするデータを作れます。地形を再生成しても、予報地点、画面の地名、山頂ラベル、視点と太陽の基準位置は槍ヶ岳用のままです。処理と出典の詳細は [DATA.md](DATA.md) にあります。

### 実行環境

- WebGPU は対応 GPU・ドライバー・ブラウザと HTTPS または localhost が必要です。実際のバックエンドは設定の「開発者モード」に表示します。LAN 上の端末から平文 HTTP で接続した場合は WebGPU が使えないことがあります。
- Three.js の WebGPURenderer は利用可能な場合に WebGL2 へフォールバックします。[WebGL2 の強制起動](http://localhost:5173/?backend=webgl2) もできます。3D テクスチャ、深度テクスチャ、HDR レンダーターゲットを使います。双方が利用できない場合はエラー画面を表示します。
- ビルドでネイティブモジュールの署名エラーが出る場合は `node -p process.execPath` と `pnpm exec node -p process.execPath` で Node.js の実体を確認してください。Volta で別のアプリ内蔵 Node が優先される環境では、シェルで `export PATH="$(dirname "$(node -p process.execPath)"):$PATH"` を実行してから pnpm を使います。

## 風景を操作する

| 操作 | PC | タッチ |
|---|---|---|
| 地形上を移動 | 左ドラッグ | 1 本指で移動 |
| 向き・傾斜 | 右ドラッグ、または Ctrl ＋ドラッグ | 2 本指で回転・上下移動 |
| 拡大・縮小 | ポインターを合わせてホイール | ピンチ |
| 地点へ飛行 | ダブルクリック | 視点メニューから選択 |

- 右上のコンパスで北を向き、円形矢印で初期視点に戻ります。設定の横のボタンで全画面表示にできます。対応していないブラウザでは操作パネルを隠せます。
- 初期視点は「北東上空」（モックでは「雲海の上」）です。槍ヶ岳の北東、海抜 3,070 m にカメラを置きます。「槍ヶ岳山頂」では地形から約 1.7 m の目線になります。
- 設定で地形の影、雲の影、山頂ラベル、画質を切り替えられます。風向は北から時計回りに測った吹いてくる方向です。
- 通常はデスクトップが「高」、モバイルと WebGL2 が「標準」です。描画が重い場合は「低」にすると雲の影が無効になります。低解像度表示の仕組み、制約と実測値は [PERFORMANCE.md](PERFORMANCE.md) を参照してください。

### モック天候で描画を確認する

「設定」→「開発者モード」→「モック天候を使う」で、2026年10月10日 06:12 JST の「雲海」に切り替わります。画面左上に「開発用モック」と表示されます。下部の天候プリセットから快晴・雲海・点在する雲・山霧・曇天を選べます。設定で日時、雲量、雲底・雲頂の海抜高度、密度、風向・風速、霞みを調整できます。

モックでは再生中に1秒で30分進み、時計を止めても雲は風で動き続けます。画面下の「予報に戻る」でモデルの予報表示に復帰します。

## ビルドと検証

```sh
pnpm typecheck
pnpm lint
pnpm test
.venv/bin/python -m unittest discover -s tests -p 'test_*.py' -v
pnpm build
pnpm preview
```

E2E はインストール済みの Google Chrome を使い、必要なら開発サーバーを立ち上げます。Chromium を使用する場合は `pnpm exec playwright install chromium` 後に `PW_CHANNEL=chromium pnpm test:e2e` を使います。

```sh
pnpm test:e2e
REQUIRE_WEBGPU=1 pnpm test:e2e
pnpm exec playwright install webkit
node tests/bench/webkit.mjs
pnpm build
node tests/bench/performance.mjs
```

[保存した Open-Meteo の実応答](tests/fixtures/) でモデル・時刻・単位の対応と欠損時の処理を検証します。[予報の E2E](tests/e2e/forecast.spec.ts) ではモデルの往復、日付をまたぐ再生、通信失敗後の再試行も確認します。描画用 E2E は開発者モードのモックを使い、画像と `views.json` を `output/playwright/tmp/` に保存します。WebKit と性能計測の記録は [output/playwright](output/playwright/) 以下にあります。WebKit テストは Safari 本体や iPhone 実機の試験とは別です。

## モック天候の撮影例

以下は旧バージョンで固定の天候プリセットを使った描画例です。実際の予報を用いた表示例は冒頭の画像を参照してください。

| 晴天と朝日 | 山頂と雲 | 夕景・モバイル |
|---|---|---|
| [01 晴天の槍ヶ岳](output/playwright/01-clear.png) | [03 山頂から穂高連峰](output/playwright/03-summit.png) | [06 夕方の山岳風景](output/playwright/06-evening.png) |
| [02 朝日と雲海](output/playwright/02-sunrise.png) | [04 稜線を覆う雲](output/playwright/04-ridge.png) | [07 スマートフォン相当](output/playwright/07-mobile.png) |
| [08 穂高からの展望](output/playwright/08-hotaka.png) | [05 雲の内部](output/playwright/05-inside.png) | [12 WebGL2](output/playwright/12-webgl2.png) |

## データ利用条件と制約

配布用ビルドには[気象・地形・写真の出典と同梱ライブラリのライセンス](public/THIRD_PARTY_NOTICES.txt)を収録しています。

[Open-Meteo](https://open-meteo.com/) が提供する気象庁 MSM と NOAA GFS の予報データ（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）を Peaklapse で加工し、雲の層と配置を推定しています。データの再利用には[出典・ライセンス・変更の表示](https://open-meteo.com/en/licence)が必要です。**無料 API は非商用向けです。** 商用で利用する前に [利用規約](https://open-meteo.com/en/terms) と [契約プラン](https://open-meteo.com/en/pricing) を確認し、契約に合わせて接続先と認証方法を変更してください。

[国土地理院の地理院タイル](https://maps.gsi.go.jp/development/ichiran.html)（標高タイル、全国最新写真〈シームレス〉）を Peaklapse で加工して作成しました。広域写真には Landsat8画像（GSI,TSIC,GEO Grid/AIST）、Landsat8画像（courtesy of the U.S. Geological Survey）、海底地形（GEBCO）を含みます。利用・再配布時は出典、加工表示、個別クレジットを保持し、[国土地理院コンテンツ利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html) と [DATA.md](DATA.md) を確認してください。

航空写真には撮影時点の影・残雪・季節差が残ります。日時の変更で地表の積雪は変化しません。公称標高 3,180 m の槍ヶ岳の最高格子点は約 3,177.15 m です。山頂標高の強制補正はしていません。有限範囲の地形、簡略化した大気・雲の散乱、急斜面の写真の伸び、遠景や低画質時の雲の粒状感などが制約です。設計、今後の改善項目と静的配信の考え方は [ARCHITECTURE.md](ARCHITECTURE.md) にまとめています。
