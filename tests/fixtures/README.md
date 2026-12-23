# 槍ヶ岳の予報データ

## 保存した API 応答

以下の3ファイルは2026年12月23日に [Open-Meteo](https://open-meteo.com/) の [Forecast API](https://open-meteo.com/en/docs) から取得したテスト用の応答です。数値や時刻の変更はせず、JSON の表記と改行だけを整えました。データのライセンスは [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) です。

| ファイル | 提供元 | `models` |
| --- | --- | --- |
| `jma_msm.json` | [気象庁 MSM](https://open-meteo.com/en/docs/jma-api) | `jma_msm` |
| `gfs.json` | [NOAA GFS](https://open-meteo.com/en/docs/gfs-api) | `gfs_global` |
| `ecmwf_ifs.json` | [ECMWF IFS 0.25° Open-Data](https://open-meteo.com/en/docs/ecmwf-api) | `ecmwf_ifs025` |

3モデルとも槍ヶ岳の同じ座標を指定し、2026-12-23 13:00 UTC から翌日 12:00 UTC までの24時間を取得しました。応答に含まれる格子点の座標はモデルごとに異なります。[取得処理](../../src/weather/openMeteo.ts) と [テスト](../openMeteo.test.ts) でリクエスト条件を確認できます。

IFS は気圧面を提供する 0.25°（約25 km）版を使います。800 hPa を指定した際に対象6変数が全時刻で `null`、単位が `undefined` だったため、保存した応答とアプリでは 850・700・600・500 hPa の4面のみを要求しています。各面の海抜高度・雲量・相対湿度・風向・風速・気温と、地上の降水量・降雪量・短波放射を取得しました。対象期間の元データは3時間刻みで、Open-Meteo の1時間ごとの応答には補間値が含まれます。気圧面の雲量は Open-Meteo が相対湿度から推定しています。

## 描画検証用の架空の天候

[`phase2.json`](phase2.json) は Peaklapse が `jma_msm.json` を加工したテスト専用データです。下表の6時点で雲量・湿度・風向・風速・気温・降水量・降雪量を変更しています。時刻列と気圧面の海抜高度は元の応答を保持しています。[予報表示のベンチマーク](../bench/forecast.mjs) では、ブラウザの API リクエストにこのファイルを返して同じ条件を再現します。

| 2026年12月24日 JST | 配列の添字 | 場面 | 確認すること |
|---|---|---|---|
| 08:00 | 10 | `sea` | 850・800 hPa に雲が集中し、山頂の下に雲海が広がる |
| 09:00 | 11 | `layers` | 700 hPa の雲量が0%で、上下の雲が二層に分かれる |
| 10:00 | 12 | `rain` | 1時間の降水量6 mm、降雪量0 cm で雨を描く |
| 11:00 | 13 | `snow` | 1時間の降水量4 mm、降雪量2.8 cm で雪を描く |
| 12:00 | 14 | `missing` | 700 hPa の雲量が `null` で気象表示を停止する |
| 13:00 | 15 | `clear` | 全気圧面の雲量が0%で、雲のない表示に復帰する |

08:00 から 09:00 にかけて 850・800 hPa の風向を 350° から 10° に変えています。08:30 で北を通る風の補間を確認できます。
