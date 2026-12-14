# Rex Codex Preview

Rex で **⌘⇧M** を押すか、コマンドパレットから **Codex Markdown Preview** を選ぶと、分割ペインに最近更新された会話が並びます。日時、スレッド ID の末尾 6 文字、タイトルを確認してクリックまたは Enter で開きます。起動元と異なる会話を自動で開かないよう、毎回選択します。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="sample.png">
  <img src="sample-light.png" alt="ライトとダークに対応したMarkdown表示" width="560">
</picture>

| 入力 | 操作 |
| --- | --- |
| ホイール / トラックパッド | 会話一覧を移動、本文を縦スクロール |
| クリック | 会話、リンク、ファイルパス、タブを開く |
| Tab / Shift + Tab | 次 / 前のタブに移動 |
| タブの x / w | ファイルタブを閉じる |
| PDF で [ / ] | 前 / 次のページを表示 |
| 横ホイール / Shift + ホイール | 横スクロール（Rex が入力を転送する場合） |
| ⌘＋ / ⌘− / ⌘0 | Rex の標準ズームで拡大・縮小・リセット。⌘＝ でも拡大 |
| t | 自動、明暗を反転したテーマ、もう一方のテーマの順に切り替える |
| ↑ ↓ または k j | 会話を選ぶ、本文をスクロールする |
| Enter | 会話を開く |
| Space / PageDown / PageUp | ページ移動 |
| g / G | 先頭 / 末尾 |
| ← → | 横に長い数式や表を移動する |
| + / - / 0 | プレビュー内だけで文字を拡大・縮小・リセット |
| [ / ] | 前後の回答を読む。Paused 中は表示する回答を固定 |
| f | 最新の回答に戻って自動更新する |
| c | Live に戻り、進捗が届いたときに表示するか切り替える |
| s / r | 会話一覧に戻る / 再読み込み |
| q / Esc | 終了 |

## リンクとタブ

- 下線付きの HTTP / HTTPS リンクをクリックすると、macOS の既定ブラウザが開きます。プレビューの生成時にリンク先へアクセスすることはありません。
- ローカルの Markdown、UTF-8 テキスト、ソースコード、画像、PDF、フォルダをペイン内のタブで開けます。左端の Codex タブで会話に戻ります。タブを切り替えても各タブのスクロール位置は残ります。同じパスを再度開くと既存のタブに移動します。会話一覧に戻るとファイルタブは閉じます。
- 絶対パス、~/、file:///、相対パスに対応します。相対パスは回答時の作業ディレクトリ、または開いている Markdown の親フォルダを基準にします。ソースの行指定には `src/main.ts:42` または `src/main.ts#L42` を使えます。Markdown 内の見出しリンクも移動できます。
- テキストは 2 MB、画像は 20 MB、フォルダは先頭 2,000 件まで表示します。PDF は macOS の PDFKit で 1 ページずつ描画します。PDF 内のリンク、未対応のバイナリやアプリ専用 URL は開けません。ファイルの更新は r で読み直せます。

## 動作

- テーマは端末の背景色から判断します。応答がない場合は macOS の外観を参照します。手動指定はそのペインが閉じるまで有効です。
- ファイルやフォルダ、コマンド、ショートカット、GitHub の Issue・PR、外部リンク、メールを表記から判別します。拡張子やパスの形に基づくため、ファイルの有無は確認しません。チェックリストと GitHub 形式の NOTE / TIP / IMPORTANT / WARNING / CAUTION にも対応しています。
- 画像は縦に複数画面分ずつ保持し、ホイール操作に応じて表示位置を動かします。保持範囲を越える場合やサイズ変更時は再描画します。⌘ キーを使った操作には Rex の標準設定が適用されます。ほかのペインに影響させたくない場合は修飾キーなしの + / - / 0 を使えます。

- ローカルの `$CODEX_HOME/sessions`（既定は `~/.codex/sessions`）の JSONL と session_index.jsonl を読みます。選択後は約 0.8 秒ごとに追記を確認し、保存された assistant のメッセージ単位で更新します。最初の回答が届くまでは進捗も表示します。非保存の会話やトークン単位のストリームには対応していません。
- Markdown、表、コード、Mermaid、KaTeX の数式をローカルで描画します。Mermaid の解析に失敗した場合はソースを表示します。外部画像やローカルファイルの自動読み込みは行いません。Markdown の画像は代替テキストで表示します。
- Chrome をヘッドレスで起動し、オフラインのページを PNG にして Kitty Graphics Protocol で送信します。プレビュー内で文字は選択できません。原文のコピーには Codex 側を使ってください。
- 会話一覧は画面共有時にも表示されます。スレッドを指定する場合は Rex のシェルで `rex-preview THREAD_ID` を実行できます。引数なしでは CODEX_THREAD_ID があればそれを使い、なければ一覧を開きます。`--pick` は常に一覧を開きます。

## セットアップと検証

macOS、Rex 1.0.1、Codex CLI 0.177.4、Node.js 24 以上、Google Chrome を想定しています。別の Chrome を使う場合は CHROME_PATH に実行ファイルを指定します。

1. このディレクトリで `npm ci --ignore-scripts` を実行します。
2. `mkdir -p ~/.local/bin ~/.config/rex` を実行し、`ln -s "$PWD/preview.js" ~/.local/bin/rex-preview` で登録します。
3. rex.lua の内容を ~/.config/rex/init.lua に一度だけ追加し、`rex config check` と `rex config reload` を実行します。キーを変更する場合は init.lua の rex.bind を編集します。
4. `npm test` でログ処理を、`npm run smoke` で図と数式の描画を検証します。後者は sample.png と sample-light.png を更新します。

解除する場合は init.lua から該当の rex.action と rex.bind を取り除いて `rex config reload` を実行し、~/.local/bin/rex-preview のシンボリックリンクを削除します。
