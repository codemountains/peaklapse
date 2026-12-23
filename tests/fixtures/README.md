# 槍ヶ岳の予報データ

2026年12月23日に [Open-Meteo](https://open-meteo.com/) の [Forecast API](https://open-meteo.com/en/docs) から取得したテスト用の応答です。数値や時刻の変更はせず、JSON の表記と改行だけを整えました。データのライセンスは [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) です。

| ファイル | 提供元 | `models` |
| --- | --- | --- |
| `jma_msm.json` | [気象庁 MSM](https://open-meteo.com/en/docs/jma-api) | `jma_msm` |
| `gfs.json` | [NOAA GFS](https://open-meteo.com/en/docs/gfs-api) | `gfs_global` |

両方とも槍ヶ岳の同じ座標を指定し、2026-12-23 13:00 UTC から翌日 12:00 UTC までの24時間を取得しました。応答に含まれる格子点の座標はモデルごとに異なります。[取得処理](../../src/weather/openMeteo.ts) と [テスト](../openMeteo.test.ts) でリクエスト条件を確認できます。
