# 每日英语对话 · english-daily-player

零构建、无 npm 依赖的静态 PWA。支持中英对照、盲听、单句复读、重点表达自测和跟读打卡。进度和偏好保存在当前浏览器。离线可看已缓存的页面和节目文本，音频由浏览器直接请求。

## 本地预览

在仓库根目录运行 `python -m http.server 4173`，打开 [首页](http://localhost:4173/) 或 [第 17 期样板](http://localhost:4173/?demo=1)。样板位于 `demo/`，用 16 秒提示音演示逐句同步，无人声，不计入正式节目。

点击句子跳转，点击复读图标循环。空格播放或暂停，左右方向键后退 5 秒或快进 10 秒，R 切换当前句复读。

## Muse 节目格式

Muse 每天 07:30 向 `episodes/YYYY-MM-DD/` 推送节目。每个子目录必须有 `episode.json`，本地音频和可选封面放在同一目录下。完整示例见 [demo/episode.json](./demo/episode.json)。

- 必填非空字符串 `date`、`title`、`audio`，以及数组 `sentences`。每句必填非空英文 `en`，可选 `id`、`speaker`、`zh`、`start`、`end`。时间以秒计，需满足 `0 ≤ start ≤ end`。无完整时间时可正常听读。
- `audio` 和 `cover` 可用 HTTP(S) 地址，或使用正斜杠、无 `..` 的相对路径。本地文件必须存在且非空。省略 `cover` 时依次查找 `cover.jpg`、`cover.png`、`cover.webp`，传 `null` 或空串可关闭封面。
- 可选 `episode`（数字或字符串）、`topic`、`level`、`duration_sec`（秒数）、`summary_zh`、`summary_en`。
- 可选 `expressions` 数组，每项必填 `phrase`，可附 `meaning_zh`、`example_en`、`example_zh`。可选 `shadowing` 数组，元素为字符串或含 `text` 和可选 `sentence_id` 的对象。

## 校验和发布

页面入口为 `index.html`，样式、交互、图标分别在 `css/`、`js/`、`icons/`。更新静态资源时同步递增 `sw.js` 的缓存版本。

在 Node.js 24 下运行以下命令。

```sh
node --test
node scripts/build-index.mjs --check
node scripts/build-index.mjs --write
node scripts/build-index.mjs --stage _site
```

`--check` 只校验。新增本地节目后用 `--write` 重建 `episodes/index.json`，不带参数时效果相同。`--stage` 需要空目录或新路径，只向发布目录复制站点并生成索引，不改源索引。

在仓库 Settings → Pages 中选择 GitHub Actions。推送到 `main` 或手动运行 [部署工作流](./.github/workflows/deploy-pages.yml) 时，Actions 使用 Node.js 22 测试、校验并暂存站点，成功后发布到 [GitHub Pages](https://1myles981.github.io/english-daily-player/)。
