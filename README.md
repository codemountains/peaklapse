# Peaklapse — 槍ヶ岳の朝

国土地理院の地形と写真の上に、日時から計算した日射、大気、風で動く立体雲を重ねるブラウザ用の技術検証です。最初は 2026 年 10 月 10 日 06:12 JST、槍ヶ岳の北東、海抜 3,070 m から穂高連峰を見渡します。**天候はモックです。** 実況・予報・登山判断には利用できません。

![槍ヶ岳と穂高連峰の朝日、雲海の初期画面](output/playwright/02-sunrise.png)

## 起動する

Node.js 24 と pnpm を使用します。開発時は Node.js 24.16.0 と pnpm 11.25.0 で確認しました。生成済みの地形・写真・ノイズを同梱しています。画面を開くだけなら次のコマンドで起動できます。

```sh
pnpm install
pnpm dev
```

Vite が表示した [ローカル URL](http://localhost:5173/) を開きます。配布用の `dist/` は HTTP サーバーの公開ルートに置きます。ファイルを直接開くとモジュールやデータの取得が失敗します。開発中も気象 API キーや地理院へのブラウザからのリクエストは不要です。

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

範囲は km、経緯度は十進度です。指定座標を中心とするデータを作れます。画面の地名、山頂ラベル、視点と太陽の基準位置は槍ヶ岳用で、ほかの地域で使う場合には変更が必要です。処理と出典の詳細は [DATA.md](DATA.md) にあります。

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

- 右上のコンパスで北を向き、円形矢印で雲海の初期視点に戻ります。設定の横のボタンで全画面表示にできます。対応していないブラウザでは操作パネルを隠せます。
- 下部の時計は日本時間です。日の出・日の入りの印でその時刻へ移動します。再生中は 1 秒に 30 分進みます。風による雲の動きは実時間で続きます。
- 「雲海」「雲海の上」はそれぞれ天候と視点のメニューです。稜線の奥行きは「点在する雲」、雲の中は「山霧」、雲を抜けた眺めは「南東上空」への移動で確認できます。山頂では地形から約 1.7 m の目線になります。
- 設定で日付・時刻、雲量、雲底・雲頂の海抜高度、密度、風向・風速、霞み、影、山頂ラベル、画質を切り替えられます。風向は北から時計回りに測った吹いてくる方向です。プリセットの再選択で雲の値を戻せます。
- 通常はデスクトップが「高」、モバイルと WebGL2 が「標準」です。描画が重い場合は「低」にすると雲の影が無効になります。低解像度表示の仕組み、制約と実測値は [PERFORMANCE.md](PERFORMANCE.md) を参照してください。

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

撮影結果と数値は [output/playwright](output/playwright/) に保存します。ブラウザが報告した実バックエンド、シェーダーエラー、描画画像、タイル・カメラ・UI の状態を確認します。WebKit テストは Safari 本体や iPhone 実機の試験とは別です。

## 撮影記録

| 晴天と朝日 | 山頂と雲 | 夕景・モバイル |
|---|---|---|
| [01 晴天の槍ヶ岳](output/playwright/01-clear.png) | [03 山頂から穂高連峰](output/playwright/03-summit.png) | [06 夕方の山岳風景](output/playwright/06-evening.png) |
| [02 朝日と雲海](output/playwright/02-sunrise.png) | [04 稜線を覆う雲](output/playwright/04-ridge.png) | [07 スマートフォン相当](output/playwright/07-mobile.png) |
| [08 穂高からの展望](output/playwright/08-hotaka.png) | [05 雲の内部](output/playwright/05-inside.png) | [12 WebGL2](output/playwright/12-webgl2.png) |

## データ利用条件と制約

配布用ビルドには[地形・写真の出典と同梱ライブラリのライセンス](public/THIRD_PARTY_NOTICES.txt)を収録しています。

[国土地理院の地理院タイル](https://maps.gsi.go.jp/development/ichiran.html)（標高タイル、全国最新写真〈シームレス〉）を Peaklapse で加工して作成しました。広域写真には Landsat8画像（GSI,TSIC,GEO Grid/AIST）、Landsat8画像（courtesy of the U.S. Geological Survey）、海底地形（GEBCO）を含みます。利用・再配布時は出典、加工表示、個別クレジットを保持し、[国土地理院コンテンツ利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html) と [DATA.md](DATA.md) を確認してください。

航空写真には撮影時点の影・残雪・季節差が残ります。日時の変更で地表の積雪は変化しません。公称標高 3,180 m の槍ヶ岳の最高格子点は約 3,177.15 m です。山頂標高の強制補正はしていません。有限範囲の地形、簡略化した大気・雲の散乱、急斜面の写真の伸び、遠景や低画質時の雲の粒状感などが制約です。設計、今後の改善項目と静的配信の考え方は [ARCHITECTURE.md](ARCHITECTURE.md) にまとめています。
