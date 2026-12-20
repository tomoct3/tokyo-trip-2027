# 旅行マップ

iPhoneのSafariで使う旅行用の地図です。1つのアプリで複数の旅行を切り替えて使えます（「☰ リスト」の一番上から切り替え）。

## 旅行の一覧：`trips.json`

- `default`: URLに指定がなく、その端末で一度も切り替えていないときに開く旅行
- `trips[]`:
  - `id`: 旅行の名前（英数字）。`./?trip=<id>` でその旅行を直接開ける
  - `title`: 表示名
  - `dates`: 旅行の日付（`"2027-06-12"` の形）。日付ボタンと曜日の色はここから作る
  - `period`: 日付が決まっていないときや、過去の旅行で日付があいまいなときの表示（任意）
  - `data`: スポットのファイル（東京は `spots.json`、ほかは `trips/<id>.json`）
  - `center` / `zoom`: スポットがまだないときの地図の位置
  - `archive`: `true` で「過去の旅行」に入れる（最終日が過ぎた旅行は自動で過去になる）

## スポットのファイル（`spots.json` など）

- `status`: `fixed`（確定）か `candidate`（候補）
- `days`: 確定なら行く日、候補なら行けそうな日（日付の「日」の数字。例：12）
- `type`: venue / stay / art / sight（観光） / food / shop / station / transport
- `docs`: リストの「資料」に出すリンク

地図：© OpenStreetMap contributors（Leaflet 1.9.4 を `vendor/` に同梱）
