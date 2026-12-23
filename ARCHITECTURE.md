# Peaklapse の構成

Three.js は r188 に固定しています。描画の初期化は [WebGPURenderer のマニュアル](https://threejs.org/manual/pages/webgpurenderer)、シェーダーは [TSL の公式 Wiki](https://github.com/mrdoob/three.js/wiki/Three.js-Shading-Language)、合成は [RenderPipeline](https://threejs.org/docs/pages/RenderPipeline.html) と [r188 のポストプロセス例](https://github.com/mrdoob/three.js/blob/r188/examples/webgpu_postprocessing.html) を参照しました。

## 描画の流れ

```text
地理院 XYZ ─ Python ─ manifest / Float32 DEM / 余白付き JPEG
                            ↓
                      TerrainManager ←→ CameraController
                            ↓
                   pass(scene, camera) ──────── HDR 地表
                            ↓                     ↓
                    深度 → 視線上の距離       大気散乱と空
                            ↓                     ↓
Open-Meteo → estimateClouds → WeatherRenderer → CloudRenderer
                               ↓            散乱光 RGB、透過率 A
                             地表の雲影            ↓
                              RenderPipeline で深度を考慮して合成
                                            ↓
                                 ACES Filmic → sRGB
```

[main.tsx](src/main.tsx) が React StrictMode でビューと UI をマウントします。React は画面操作、Zustand は [状態とコマンド](src/stores/simulation.ts) を持ちます。カメラと GPU リソースは [Engine](src/engine/Engine.ts) が所有します。UI の再描画でエンジンを作り直しません。操作コマンドには連番を付け、同じ視点を再選択したときにも移動します。

1. マウント直後のマイクロタスクで初期化を開始します。StrictMode の検査用にマウントされたインスタンスは先に破棄できます。初期化や fetch、画像デコードの途中でも AbortSignal を確認します。
2. [Renderer](src/engine/Renderer.ts) が WebGPURenderer を作り、`init()` 完了後に実バックエンド、テクスチャ上限、異方性フィルター上限を調べます。強制 WebGL2 は `?backend=webgl2` を使用します。
3. [CloudNoise](src/engine/clouds/CloudNoise.ts) で 4 枚のノイズをロードし、地形のルートタイルが揃ったら `setAnimationLoop` を開始します。子タイルの読み込み中でも親が見えます。非表示タブでは描画と時計を止めます。
4. カメラ位置と画質を読み、LOD の選択、表示面の更新、カメラの衝突回避、太陽と気象の uniform 更新、レンダリング、ラベルの投影、計測を順に進めます。ラベルは地形による遮蔽と文字の重なりを調べます。
5. 終了時は進行中の取得を中断し、ループ、パス、入力、メッシュ、ImageBitmap、各種テクスチャ、ライト、レンダラーを解放します。WebGPU のデバイス喪失時は新しい canvas で WebGL2 を試みます。再起動不能時はエラーと再読み込みを表示します。

## 地形とカメラ

[地理変換](src/utils/geo/index.ts) の原点は国土地理院の槍ヶ岳の公称位置です。1 unit = 1 m、東が +X、鉛直上が +Y、北が −Z。標高は海抜のままです。地球半径 R、基準緯度 φ₀、経度 λ₀ に対し、ラジアンで次を計算します。

```text
k = R cos(φ₀)
x = k (λ − λ₀)
z = k (asinh(tan(φ₀)) − asinh(tan(φ)))
λ = λ₀ + x / k
φ = atan(sinh(asinh(tan(φ₀)) − z / k))
```

原点の減算までは倍精度、その後に GPU 用の Float32 へ格納します。地球曲率や周辺部の縮尺を一定とする局所近似です。原タイル、標高の復号、欠損処理、境界の生成、対象12峰の照合結果は [DATA.md](DATA.md) に記載しています。

[TerrainLOD](src/engine/terrain/TerrainLOD.ts) は四分木の各タイルで、格子間隔 × ピクセル単位の焦点距離 ÷ 標高を含む境界箱までの距離を評価します。画面での格子幅を誤差の代理値にしています。高画質では近傍から見た槍の穂先を優先します。親を含めた枚数・バイト制限の下、画面を占める格子の大きい順に分割します。最大 LOD には生成時の範囲制限もあります。

[TerrainManager](src/engine/terrain/TerrainManager.ts) は子が4枚揃うまで親を表示し、切り替え時には親の三角形上の標高から約180 msかけて子の頂点を補間します。タイル端のスカートで異なる LOD の隙間を隠します。法線は余分な標本を使った中央差分です。隣接 JPEG の余白を UV に織り込み、sRGB で読み込んでミップマップと最大8倍の異方性フィルタリングを適用します。

[TerrainMaterial](src/engine/terrain/TerrainMaterial.ts) は MeshStandardNodeMaterial で元画像の暗部を緩やかに持ち上げ、急斜面にはワールド座標の3Dノイズと微分で微細な色と法線の変化を加えます。標高形状は変えません。キャッシュする CPU メッシュと GPU 頂点変位を実測比較した結果は [TERRAIN_BENCHMARK.md](TERRAIN_BENCHMARK.md) にあります。

[CameraController](src/engine/camera/CameraController.ts) は実際の経過時間に応じた指数補間で慣性を作ります。カーソルからのレイを地形と交差させ、ズーム中心とダブルクリックの移動先を決めます。衝突判定にも表示中の三角形を使います。飛行中は補間軌道に正弦状の持ち上げを加え、毎フレーム地面から最低1.7 mを保ちます。山頂は格子の最高標本を採用します。移動範囲は中心から半径46 km、上限22 kmです。

## 太陽・空・影

[SunController](src/engine/atmosphere/SunController.ts) は JST の日付と分から UTC の時点を作り、SunCalc 2 の方位角（北0度、時計回り）と高度をワールド方向に直します。太陽高度に応じて平行光の色・輝度と半球光を連続的に変えます。日の出・日の入りは基準座標における水平線の計算値です。周囲の山に遮られる時刻とは差があります。

地形の影には方向光の PCF シャドウマップを用い、バイアスと法線方向のオフセットを設定しています。太陽位置、表示タイル、補間、影領域の移動時に更新します。雲影は別の [CloudShadow](src/engine/clouds/CloudShadow.ts) で計算します。地表位置から太陽方向へ雲層の低周波密度を積分し、透過率に応じた減光を地表色に掛けます。雲の移動と密度を共有し、別の影テクスチャの更新や readback を避けます。間接光への減光は近似です。

[AtmosphereRenderer](src/engine/atmosphere/AtmosphereRenderer.ts) は Rayleigh 位相と波長別の散乱係数、前方散乱を表す Henyey–Greenstein 位相、異なるスケールハイトの分子・エアロゾルを組み合わせます。経路中央の高度を用いて距離に対する減衰と空の色の混入を計算します。薄明色と太陽の周辺光には経験的な近似があります。絶対放射輝度を求める大気モデルではありません。

## 体積雲と深度合成

- [noise.py](scripts/noise.py) が固定シードで周期境界の勾配ノイズと Worley 距離場の複数オクターブを合成します。128³ の Perlin–Worley、48³ の Worley、512² の分布図、128² の青色雑音を R8 で保存します。青色雑音は周波数フィルターと順位変換による近似です。静的データのため毎回の生成、機種依存の compute 対応、CPU への読み戻しが不要です。
- [CloudDensity](src/engine/clouds/CloudDensity.ts) は海抜高度を雲層の厚さで正規化し、上下端の減衰、分布図、風で移流する異なるスケールの3D場、細部侵食から密度を得ます。雲量は密度しきい値を制御する値で、画面内の被覆率の保証値ではありません。
- [RenderPipeline](src/engine/RenderPipeline.ts) が地形の HDR 色と深度を取得します。フルスクリーン描画時のカメラと実ビューを分け、実カメラの投影行列と回転で [レイを復元](src/engine/nodes/CameraRay.ts) します。深度変換は Three.js の `getViewZNode()` に任せ、レイ長は `−viewZ / (−viewDirection.z)` とします。画面の端でも雲の積分が山体を越えません。
- [CloudRenderer](src/engine/clouds/CloudRenderer.ts) は雲底・雲頂の水平面との交点、地形への距離、描画上限の共通区間を TSL の Fn / If / Loop で積分します。雲中では起点を0にします。長い区間では近距離の刻みを細かくし、青色雑音で開始位置をずらします。密度のある標本だけで太陽方向に追加サンプルを取り、自己遮蔽、透過光と多重散乱の近似を評価します。
- 区間長 Δs、密度 ρ に対し透過は `exp(−σρΔs)` です。手前から放射輝度を加算し、累積透過率が0.009を下回ったら終了します。雲の RTT は RGB が積算光、A が透過率です。[アップサンプリング](src/engine/nodes/Upsample.ts) は近傍9点を地形深度と距離で重み付けします。最終色は `雲の積算光 + 透過率 × 大気を含む背景`。Linear HDR で合成後、RenderPipeline で ACES Filmic と sRGB 変換を一度だけ適用します。
- 開発者モードの深度は視線距離の指数表示、雲密度は累積不透明度です。表示切替は uniform を使用します。

## 気象データの境界

### 予報取得と時刻の同期

[OpenMeteoWeatherProvider](src/weather/openMeteo.ts) は [Forecast API](https://open-meteo.com/en/docs) に槍ヶ岳の公称位置を指定します。`models` には JMA MSM の `jma_msm` または NOAA GFS の `gfs_global`（アプリ内では `gfs`）を1つ指定します。モデルの自動選択や混合、欠損時の別モデルへの切り替えは行いません。

現在の正時から23時間先までを UTC の `start_hour` と `end_hour` で指定し、1時間刻みで24件取得します。応答の時刻列・件数・単位を検証し、元の JSON を `ForecastSeries.raw` に保持します。[ForecastData](src/weather/index.ts) の緯度経度には共通の要求地点を使います。実際に選ばれた格子点はモデルによって異なり、元の応答で確認できます。海抜高度・雲量・相対湿度・風向・風速・気温を気圧面ごとに、降水量・降雪量・短波放射を地上の値として保持します。欠損値は `null` のまま残します。降水・降雪はまだ描画せず、日射の表現は太陽位置から計算します。

[JMA MSM の気圧面](https://open-meteo.com/en/docs/jma-api) は約11 km 格子・3時間間隔で、Open-Meteo が相対湿度から雲量を推定します。[GFS の気圧面](https://open-meteo.com/en/docs/gfs-api) は約25 km 格子で、対象期間は1時間間隔です。雲量は GFS の予報値です。1時間ごとに並ぶ API 応答には元の予報から補間された値も含まれます。

[ForecastLoader](src/stores/forecast.ts) はモデルごとに直近の成功応答をメモリに保存し、開始時刻が同じで取得後15分未満なら再利用します。「最新の予報を取得」と「再試行」はキャッシュを使いません。リクエストは15秒で打ち切り、モデル変更時は前のリクエストを中断します。遅れて到着した応答を破棄し、取得中・通信失敗時は気象表示を止めます。

[時計](src/components/clock.ts) は表示中に毎分、またタブ復帰時に現在の正時を調べます。時刻が進んでいれば [ストア](src/stores/simulation.ts) が24件の対象期間を更新し、選択していた日時が期間内なら維持します。モデル切り替えでも同じ処理を使い、カメラは動かしません。画面上の日時と太陽位置には対象時刻を JST に変換して使います。「取得」は端末が応答を受け取った日時で、モデルの計算開始日時とは異なります。

### 代表する雲層の推定

[estimateClouds](src/weather/cloudLayer.ts) が選択時刻の気圧面から、描画用の `CloudSettings` に代表面の気圧と海抜高度を加えた `ForecastLayer` を作ります。元の予報値は変更しません。

1. 850・800・700・600・500 hPa の各面を、ジオポテンシャル高度に従って海抜メートルで配置します。各高度が順に増加し、槍ヶ岳山頂の標高 3,180 m を範囲に含むこと、全ての面に 0〜100% の雲量があることを確認します。
2. しきい値を「20% と全5面の最大雲量のうち小さい方」とし、しきい値以上の面から山頂に最も近い面を選びます。その面の雲量と風向・風速を層全体に使い、密度係数は1とします。全ての面が0%なら雲を描きません。
3. 代表面から上下にしきい値を満たす面が連続する区間を取り、外側の隣接面との中点を雲底・雲頂とします。最下端・最上端は内側の間隔の半分を外に延ばし、雲底の下限を海抜 0 m とします。途中に晴れ間があると、その先の雲層は描画しません。
4. 高度・雲量の条件を満たさない場合や代表面の風向・風速が欠ける場合は `null` を返し、その時刻の気象表示を止めます。データ不足と雲量0%を画面で区別します。

[WeatherRenderer](src/engine/clouds/WeatherRenderer.ts) は各時刻の風と対象日の午前0時（JST）からの秒数でノイズの移動量を計算します。予報対象期間が更新されても、同じ予報値・同じ対象時刻なら雲の配置を再現できます。風の履歴を積分する処理はありません。全域に槍ヶ岳1地点の単層を使うため、個々の雲の位置や形、別の谷や山頂からの視界は推定表現です。

「設定」→「開発者モード」→「モック天候を使う」でのみ [MockWeatherProvider](src/weather/index.ts) の固定層を描画します。モックでは手動調整を許可し、雲の移動量を実時間で積算します。「予報に戻る」で予報対象時刻に同期した描画に復帰します。

## 配信と次の改善

Vite の `dist/` を静的サイトとして配信できます。将来は HTML・JS・CSS を Workers Static Assets、`public/assets/` の terrain・imagery・noise を R2 に分離できます。ビルド時に `VITE_ASSET_BASE` をこれらの親 URL（末尾のスラッシュなし）に設定し、別オリジンでは CORS、タイルには世代別パス、manifest には再検証を設定します。今回は外部配信やクラウドリソースの作成をしていません。

1. iPhone 16 Safari の実機で連続飛行時の発熱、メモリ圧迫、端末回転、バックグラウンド復帰を確認し、画質予算を詰める。
2. タイルの配信単位、メッシュ圧縮、Worker でのデコード、GPU 圧縮テクスチャを比較して初期転送と CPU 負荷を削減する。
3. 斜面と太陽位置による既存写真の陰影軽減を進め、撮影日の違い、急斜面の投影伸び、異なる LOD の法線差を抑える。
4. 深度と移動ベクトルで履歴棄却できる時間再投影、雲の多層化、地形による雲への遮光、大気の多重散乱 LUT を検証する。現在は履歴を保持しないため、低画質の遠方に粒状感が残ります。
