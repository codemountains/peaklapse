# Peaklapse v0.7 — 山を探して天気を予報モデルで見比べる

Open-Meteo から槍ヶ岳・富士山の各山域の予報を取得し、国土地理院の地形と写真に雲・雨・雪を重ねて表示します。**JMA MSM・NOAA GFS・ECMWF IFS** を同じ日時・視点で切り替え、山頂より低い雲と上空の雲が風でどう動くか、降水や湿度で遠景がどう変わるかを比較できます。

**雲の形や位置、雨や雪の降り方、山頂からの視界は推定表現です。** 気圧面の格子間隔は約11〜25 kmです。細かい地形が表示されていても、谷や稜線ごとの天気を区別できる精度はありません。実際に稜線が見えるか、登山できるかをこの表示だけで判断しないでください。

![富士山の地形と山頂での3モデルの比較](output/playwright/phase5-fuji.png)

## 起動する

Node.js 24 と pnpm を使用します。開発時は Node.js 24.16.0 と pnpm 11.25.0 で確認しました。生成済みの地形・写真・ノイズを同梱しています。画面を開くだけなら次のコマンドで起動できます。

```sh
pnpm install
pnpm dev
```

Vite が表示した [ローカル URL](http://localhost:5173/) を開きます。地形は同梱データを使い、予報はブラウザから Open-Meteo の非商用向け無料 API に接続して取得します。API キーは不要です。配布用の `dist/` は HTTP サーバーの公開ルートに置きます。ファイルを直接開くとモジュールやデータの取得が失敗します。

## ステージングで検証する

GitHub Actions から手動で Cloudflare に配信し、Cloudflare Access で認証した端末で使用します。予報は同じホストの Worker 経由で取得します。ステージングは本人による非商用の検証用です。ホスト名や認証情報は GitHub Environment の Secrets に登録します。

- [初期設定、手動デプロイ、ログと復旧](STAGING.md)
- [実機と実景の検証記録](VALIDATION.md)
- [利用条件と他者への提供前に確認する事項](DATA.md)

## 山を探す

左上の山名を押すと、[MountainSet JP v2026.12.1](https://github.com/codemountains/mountainset-jp/releases/tag/v2026.12.1) の全国17,055地点を検索できます。山名・別名・かな・ローマ字・山域・都道府県に対応します。「剣ヶ峯」「おくほたか」「毛無山 山梨」などで試せます。星を押した山は同じブラウザの「お気に入り」に残ります。

| 3D対応山域 | 3Dで開ける地点 | 地形の半径 | 視点の例 |
|---|---:|---:|---|
| [北アルプス・槍ヶ岳](http://localhost:5173/?area=yari) | 115 | 50 km | 穂高連峰・槍沢 |
| [富士山周辺](http://localhost:5173/?area=fuji) | 92 | 20 km | 火口上空・南西山麓 |

「3D対応」で各主峰から20 km以内の計207地点に絞り込めます。山域を切り替えても予報モデルと対象日時を保ちます。周辺の山を選ぶとその地点へ移動し、比較表が開きます。左上の山名と最寄り格子は山域の主峰、下のグラフは選択地点を示します。未対応の地点も検索とお気に入り登録ができます。

**山頂と代表点を区別してください。** 「代表点」は自然地名を示す位置で、標高はその場所の地表の推定値です。山塊の最高地点と異なる場合があります。同名の山は都道府県と標高も確認してください。

![山名・山域の検索とお気に入り](output/playwright/phase5-search.png)

山のデータは MountainSet JP・Powdercrawl（© 2026 codemountains and contributors、[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）を加工し、Peaklapse の山域・地形情報を付与しています。[出典と利用条件](public/mountainset-jp/LICENSE.txt)・[更新手順](DATA.md#山のデータを更新する)を参照してください。

## 登山予定に合わせて予報を比較する

1. 起動すると JMA MSM の予報を取得します。現在の正時から23時間先までの24時点が対象です。画面の日時は日本時間（JST）です。
2. 下部の時計ボタンで予定日時を分単位で指定します。日の出・日の入りの印でも移動できます。スライダーでは矢印キーで1時間、Shift ＋矢印キーで1分ずつ移動します。再生中は1秒で30分進みます。
3. 左上の「地点・モデル比較」を開き、山域内の予報地点を選びます。「地形から選ぶ」では地表をタップまたはクリックします。Enter で画面中央を選び、Esc で中止できます。別の地点を選んでも比較表の下に主峰の予報が残ります。
4. 比較表でモデル名を押すと、時刻とカメラを保ったまま3D表示とグラフがその列に切り替わります。上向きの矢印で表を折りたたむと、山を見ながらモデルを切り替えられます。グラフは上から気温・風速・1時間降水量で、それぞれ縦軸の目盛りが異なります。降水量が 0 mm の時間は短い横線、欠損は空白です。
5. 下部の視点メニューから「槍ヶ岳山頂」などに移動します。カメラを動かしても比較地点は変わりません。予報モデルだけを選ぶときは下部のモデルメニューも使えます。

比較表には各モデルの取得時刻と次回の切り替え時刻を表示します。ステージングでは毎正時以降にその山域・モデルが初めて要求されたときにサーバーが予報を取得します。「再確認」を押しても同じ時間帯に取得済みの予報は再利用し、元の取得時刻を表示します。ローカルでの再確認は Open-Meteo へ直接問い合わせます。正時を過ぎると対象期間を更新し、選んだ日時が範囲外なら先頭に移ります。

### 予報を共有する

右上のリンクボタンで、山域・対象日時・モデル・予報地点・現在のカメラ位置と向きを含む URL をコピーします。直接コピーできない環境では URL を選択して手動でコピーできます。

リンクを開くと、その時点で取得できる予報で同じ条件を表示します。予報の更新によって数値や雲の形は変わることがあります。対象日時が予報期間外なら最も近い時刻を表示し、画面に案内を出します。未対応の山域の URL は案内を出して槍ヶ岳の初期表示に戻します。

### 格子や高度ごとの予報を調べる

1. 左上の「予報分布」を押すと、北を上にして各格子の雲量と風の進む向きを表示します。気圧面や格子を選ぶと、座標・海抜高度・雲量・風速が分かります。分布図を開いたまま時刻を動かすと、同じ地点の変化を追えます。
2. 左上と「設定」の数値は、視点を動かしても主峰の最寄り格子の値です。「設定」で雲の層ごとの推定高度と降水・降雪の集計期間を確認します。「気圧面ごとの予報値」を開くと、高度別の雲量・湿度・風向・風速・気温が分かります。強調された行の海抜高度・雲量・風速は画面左上にも表示します。表示高度と山頂の標高には差があります。

![JMA MSM の25格子で800 hPaの雲量と風を比較する画面](output/playwright/phase3-msm.png)

2026年12月24日 08:00 JST の JMA MSM の予報例です。800 hPa では槍ヶ岳の西側で雲量が多く、東側で少なくなっています。

### モデルごとの違い

JMA MSM は5 × 5の25地点、GFS・IFS は3 × 3の各9地点を要求します。モデルごとに全地点をまとめて取得し、実際に返った格子の座標で重複を除きます。表は対象期間の気圧面データの格子間隔と元の予報の時間間隔です。

| モデル | 格子間隔 | 時間間隔 | 取得する気圧面（hPa） | 気圧面の雲量 |
|---|---|---|---|---|
| [気象庁 JMA MSM](https://open-meteo.com/en/docs/jma-api) | 0.1°（約11 km） | 3時間 | 850・800・700・600・500 | Open-Meteo が相対湿度から推定 |
| [米国海洋大気庁 NOAA GFS](https://open-meteo.com/en/docs/gfs-api) | 0.25°（約25 km） | 1時間 | 850・800・700・600・500 | モデルの予報値 |
| [欧州中期予報センター ECMWF IFS](https://open-meteo.com/en/docs/ecmwf-api) | 0.25°（約25 km） | 3時間 | 850・700・600・500 | Open-Meteo が相対湿度から推定 |

IFS では 800 hPa のデータが提供されないため、4面で計算します。各気圧面の海抜高度は時刻とモデルによって変わります。

### 予報値と推定表示の見方

- **選択地点**　比較表とタイムラインでは、気温・風・雲量を選んだ標高に合わせて推定します。気圧面の高度範囲外では気温を「—」とし、風は端の気圧面を使います。降水・降雪は周囲の地上格子から推定し、標高による補正は行いません。
- **空間**　各格子で気圧面の実高度を使い、同じ海抜高度で周囲を補間します。分布図は各格子の選択した気圧面の値を示します。同じ気圧面でも高度は地点によって異なります。範囲外は端の値を延長します。カメラ移動や時刻変更で新しい地点を取得することはありません。
- **時刻**　正時には Open-Meteo の毎時値を表示します。元の予報が3時間刻みの場合は API 側で補間した値も含みます。正時の間は Peaklapse が前後の毎時値から1分刻みで補間し、左上に「時刻補間」と表示します。風は東西・南北の成分に分けて補間します。
- **雲と風**　雲量20%以上の面が続く範囲を1層と数え、隣接面との中間を雲底・雲頂の目安にします。全て20%未満なら最大雲量を基準とし、全て0%なら雲を描きません。各層の代表値には主峰の標高に最も近い面を使います。左上にはそのうち山頂に最も近い面を表示します。描画には全ての面を使い、高度ごとの風で雲を動かします。雲の細かな形や切れ間はノイズで生成し、湿度から雲の濃さと霞みを推定します。
- **雨と雪**　降水量（雪を含む水換算量、mm）と降雪量（cm）は、各正時に終わる1時間の合計です。例えば 08:00 には 07:00〜08:00、08:30 には 08:00〜09:00 の合計を表示します。分単位の降水強度は推定できません。地上の値は格子の平均標高に対応します。粒子は視点付近の格子から推定するため、最寄り格子の降水量が0でも周囲からの影響で雨や雪が見える場合があります。地表の短波放射は同じ区間の1時間平均です。
- **欠損**　取得できなかった値は「—」で表示します。無風時の風向は比較表で「静穏」、気圧面の詳細では「—」です。降雪量が欠けていて降水量だけが分かる場合は、遠景をかすませる効果だけを適用します。気圧面の高度・雲量・風が欠けた格子は表示に使わず、他の有効な格子から周辺の空を推定します。時刻の補間には前後両方の値が必要です。表示中のモデルで通信に失敗した場合や有効な格子がない場合は気象表示を停止します。他のモデルは引き続き比較できます。「再試行」で取得し直すか、別のモデルや時刻を選んでください。

各高度の値を描画に反映する方法は [気象データの境界](ARCHITECTURE.md#気象データの境界) を参照してください。

### v0.3 の描画例

次の4枚は、条件の違いが分かるように [JMA MSM の保存データを加工した検証用の天候](tests/fixtures/README.md) です。上段では山頂の下にある雲海を残し、右側だけ上空にも雲を加えています。

| 雲海 | 山頂の上下に分かれた雲 |
|---|---|
| ![谷に広がる雲海](output/playwright/phase2-sea.png) | ![下層雲と上層雲の間に見える山頂](output/playwright/phase2-layers.png) |
| **雨と霞み** | **雪と霞み** |
| ![1時間に6 mmの降水](output/playwright/phase2-rain.png) | ![1時間に2.8 cmの降雪](output/playwright/phase2-snow.png) |

## 開発環境

### 地形を再取得・再生成する

Python 3.9 以上と NumPy、Pillow を使います。新規環境にはサポート中の Python を推奨します。プロジェクト直下で実行してください。

```sh
pnpm install
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
pnpm mountains validate
pnpm data:prepare --area yari
pnpm data:prepare --area fuji
pnpm dev
```

`data:prepare` は `.venv` を自動検出します。標高と写真の原タイルを `.cache/gsi/` にキャッシュし、生成物を `public/assets/` に書き出します。ネットワークとディスクを使うのは主に初回です。原タイルを全て再取得する場合は数分以上かかります。並列数は最大 2 です。ビルド後に変更したデータを配布用に反映する場合は再ビルドします。

```sh
# 小さな範囲で試す。実行するたびにアプリの対象範囲が切り替わる
pnpm data:prepare --radius 1 --max-zoom 14
# 槍ヶ岳の全範囲に戻す
pnpm data:prepare --area yari
# 原タイルのキャッシュが揃っている場合
pnpm data:prepare --offline
# 固定シードで雲のノイズだけを生成する
.venv/bin/python scripts/noise.py --seed 3180
```

山域ごとの原点・地形範囲・主要峰は [山域設定](scripts/areas.json) と MountainSet JP の地点 ID から決まります。処理と出典の詳細は [DATA.md](DATA.md) にあります。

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

- 右上のコンパスで北を向き、円形矢印で初期視点に戻ります。右端の全画面ボタンで全画面表示にできます。対応していないブラウザでは操作パネルを隠せます。
- 初期視点は「北東上空」（モックでは「雲海の上」）です。槍ヶ岳では海抜 3,070 m、富士山では海抜 3,200 m にカメラを置きます。山頂の視点では地形から約 1.7 m の目線になります。
- 設定で地形の影、雲の影、山頂ラベル、画質を切り替えられます。風向は北から時計回りに測った吹いてくる方向です。
- 通常はデスクトップが「高」、モバイルと WebGL2 が「標準」です。描画が重い場合は「低」にすると雲の影が無効になります。低解像度表示の仕組み、制約と実測値は [PERFORMANCE.md](PERFORMANCE.md) を参照してください。

### モック天候で描画を確認する

「設定」→「開発者モード」→「モック天候を使う」で、2026年10月10日 06:12 JST の「雲海」に切り替わります。画面左上に「開発用モック」と表示されます。下部の天候プリセットから快晴・雲海・点在する雲・山霧・曇天を選べます。設定で日時、雲量、雲底・雲頂の海抜高度、密度、風向・風速、霞みを調整できます。

モックでは再生中に1秒で30分進み、時計を止めても雲は風で動き続けます。画面下の「予報に戻る」でモデルの予報表示に復帰します。

## ビルドと検証

```sh
pnpm mountains validate
pnpm typecheck
pnpm lint
pnpm test
pnpm test:worker
node --test tests/deploy-staging.test.mjs
.venv/bin/python -m unittest discover -s tests -p 'test_*.py' -v
pnpm build
pnpm preview
```

E2E はインストール済みの Google Chrome を使い、必要なら開発サーバーを立ち上げます。Chromium を使用する場合は `pnpm exec playwright install chromium` 後に `PW_CHANNEL=chromium pnpm test:e2e` を使います。

```sh
pnpm test:e2e
REQUIRE_WEBGPU=1 pnpm test:e2e
pnpm exec playwright install webkit
PW_CHANNEL=webkit pnpm test:e2e tests/e2e/planning.spec.ts tests/e2e/mountains.spec.ts
node tests/bench/webkit.mjs
pnpm build
node tests/bench/performance.mjs
```

[保存した Open-Meteo の実応答](tests/fixtures/) でモデル・時刻・単位の対応と欠損時の処理を検証します。[予報の E2E](tests/e2e/forecast.spec.ts) では3モデルの往復、時刻の補間と再生、日付の切り替え、通信失敗後の再試行も確認します。[比較と共有の E2E](tests/e2e/planning.spec.ts) ではキーボードとタッチで時刻・地点を変え、比較表・グラフの現在値・3D描画の対応と、共有 URL からの復元を確認します。[山域の E2E](tests/e2e/mountains.spec.ts) では検索とお気に入り、山域切り替え、共有、未対応地域、地形や予報の取得失敗を検証します。描画用 E2E は開発者モードのモックを使い、画像と `views.json` を `output/playwright/tmp/` に保存します。WebKit と性能計測の記録は [output/playwright](output/playwright/) 以下にあります。WebKit テストは Safari 本体や iPhone 実機の試験とは別です。

### 予報表示の性能を測る

v0.4 の[空間分布の計測](tests/bench/spatial.mjs)は JMA MSM の25地点で雲の東西分布を反転し、全域晴天・一部欠損を含む時刻を繰り返し指定します。[計測結果](PERFORMANCE.md)に GPU メモリ、テクスチャ数、JS ヒープを記録しています。

```sh
pnpm build
REQUIRE_WEBGPU=1 node tests/bench/spatial.mjs
```

### 単一地点の描画を比較する

[予報表示のベンチマーク](tests/bench/forecast.mjs) は、[テスト用に加工した架空の天候](tests/fixtures/README.md) を読み込み、外部 API に接続せずに実行します。プレビューサーバーは自動で起動します。

```sh
pnpm build
node tests/bench/forecast.mjs
```

初期視点を固定し、高・標準・低の各画質で二層の雲、雨、雪を計測します。結果は `output/playwright/forecast-performance.json`、雲海・欠損・快晴を含む6場面の高画質画像は `output/playwright/tmp/forecast-*.png` に保存します。WebGPU での実行を必須にする場合は `REQUIRE_WEBGPU=1 node tests/bench/forecast.mjs` を使います。

## 旧版の撮影例

v0.2 で2026年12月24日 08:00 JST の予報を同じ視点で表示した例です。[JMA MSM](output/playwright/forecast-msm.png) と [NOAA GFS](output/playwright/forecast-gfs.png) の画像では、当時の実装で雲を1層だけ描いています。

以下は旧バージョンで固定の天候プリセットを使った描画例です。

| 晴天と朝日 | 山頂と雲 | 夕景・モバイル |
|---|---|---|
| [01 晴天の槍ヶ岳](output/playwright/01-clear.png) | [03 山頂から穂高連峰](output/playwright/03-summit.png) | [06 夕方の山岳風景](output/playwright/06-evening.png) |
| [02 朝日と雲海](output/playwright/02-sunrise.png) | [04 稜線を覆う雲](output/playwright/04-ridge.png) | [07 スマートフォン相当](output/playwright/07-mobile.png) |
| [08 穂高からの展望](output/playwright/08-hotaka.png) | [05 雲の内部](output/playwright/05-inside.png) | [12 WebGL2](output/playwright/12-webgl2.png) |

## データ利用条件と制約

配布用ビルドには[気象・地形・写真の出典と同梱ライブラリのライセンス](public/THIRD_PARTY_NOTICES.txt)を収録しています。

[Open-Meteo](https://open-meteo.com/) が提供する気象庁 MSM・NOAA GFS・ECMWF IFS の予報データ（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）を Peaklapse で加工し、格子間と時刻・高度の補間、雲・霞み・雨・雪の描画に使用しています。データの再利用には[出典・ライセンス・変更の表示](https://open-meteo.com/en/licence)が必要です。**無料 API は非商用向けです。** 商用で利用する前に [利用規約](https://open-meteo.com/en/terms) と [契約プラン](https://open-meteo.com/en/pricing) を確認し、契約に合わせて接続先と認証方法を変更してください。

[国土地理院の地理院タイル](https://maps.gsi.go.jp/development/ichiran.html)（標高タイル、全国最新写真〈シームレス〉）を Peaklapse で加工して作成しました。広域写真には Landsat8画像（GSI,TSIC,GEO Grid/AIST）、Landsat8画像（courtesy of the U.S. Geological Survey）、海底地形（GEBCO）を含みます。利用・再配布時は出典、加工表示、個別クレジットを保持し、[国土地理院コンテンツ利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html) と [DATA.md](DATA.md) を確認してください。

航空写真には撮影時点の影・残雪・季節差が残ります。日時の変更で地表の積雪は変化しません。公称標高 3,180 m の槍ヶ岳の最高格子点は約 3,177.15 m です。山頂標高の強制補正はしていません。有限範囲の地形、簡略化した大気・雲の散乱、急斜面の写真の伸び、遠景や低画質時の雲の粒状感などが制約です。設計、今後の改善項目と静的配信の考え方は [ARCHITECTURE.md](ARCHITECTURE.md) にまとめています。
