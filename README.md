# Three Kingdoms HD-2D（三国 HD-2D）

一款回合制三国战略游戏的 HD-2D 重制：像素角色立在 3D 地形上，加上实时光影、景深与后期。玩法规则和数值参照 1992 年 FC 游戏《三國志II 覇王の大陸》。游戏用浏览器运行（three.js），也能打包成 Electron 桌面版。

> 本项目是非官方、非商业的同人重制，与 Bandai Namco 无关。仓库里没有原版 ROM 或任何原版素材，运行也不需要它们。立绘等美术由 AI 生成，经人工筛选与修改。

## 项目结构

```
hd2d-mvp/
  index.html          游戏入口
  save-editor.html    存档（记录）编辑器
  vignettes.html      命令演出预览页
  src/
    core/             规则层，不依赖渲染：
                        game.js 战略层与全部命令、ai.js 战略 AI、warcore.js 开战与战后写回、
                        field.js 战争地图、tactical.js 白兵、skirmish.js 白兵与单挑结算、
                        saveedit.js 记录编辑、ahuinan.js 阿会喃漏洞模式
    war/              战争地图 3D 视图（board、units、overlay、camera、pick、interact、play、probe）
    *.js              three.js 场景（strategy*.js 战略地图、warview.js 战场、tacticalview.js 白兵、
                      duelview.js 单挑等）与流程、界面（app.js、ui.js、ui.css）
  data/
    game-data.json    武将、城市、地图、事件等全部规则数据（名字和枚举都写成英文符号，见下文「语言与本地化」）
    base-map.json     原版 30 城的治所经纬度、模型等级与河岸
    thanks.txt        片尾鸣谢名单
  locales/            显示文字：zh-Hans（简体，参照）、en（英文）、ja（日文武将名）各一组 <命名空间>.json
  mods/               数据包（加城、加势力、加武将，只写 JSON），sample-cities 是范本
  assets/             美术、3D 模型与音效（素材包，见下文）；manifest.json 列出可选资源
  tests/              测试（*.test.mjs），公共辅助函数在 game.mjs
  tools/              开发服务器、无头浏览器、截图与检查、模拟，以及美术切图与烘焙脚本
  desktop/            Electron 打包脚本
```

## 获取代码与素材

仓库的 git 里只有代码和数据。美术、3D 模型、音效和图标只放在 [Releases](https://github.com/tianlin/threekindoms/releases) 的素材包 `threekindoms-assets-<版本>.zip` 里。

```bash
git clone https://github.com/tianlin/threekindoms.git
cd threekindoms
# 从 Releases 下载与代码对应的素材包（跟进 main 就用最新的），解压到仓库根目录：
unzip -o ~/Downloads/threekindoms-assets-0.5.0.zip
shasum -a 256 -c ASSETS.sha256 | grep -v ': OK$'    # 没有输出就说明素材齐全
```

素材文件已经写进 `.gitignore`，解压后不会出现在 `git status` 里。根目录的 `ASSETS.sha256` 列出了每个素材文件和它的哈希：
- 解压后如果 git 显示 `ASSETS.sha256` 被修改，说明素材包和代码版本不一致，请换用对应版本的素材包。
- 缺少素材时，开发服务器、`tests/lfs-pointer.test.mjs` 和桌面版打包都会提示你先解压素材包。

### 背景音乐（单独下载）

背景音乐不在素材包里，单独放在 Releases 的 `threekindoms-bgm-remix-<版本>.zip`，解压位置同样是仓库根目录。音乐包只在曲目有变化时才发新版，用 Releases 里最新的那个即可：

```bash
unzip -o ~/Downloads/threekindoms-bgm-remix-0.3.6.zip
(cd hd2d-mvp/assets/audio/remix && shasum -a 256 -c SHA256SUMS | grep -v ': OK$')    # 没有输出就说明齐全
```

文件会放到 `hd2d-mvp/assets/audio/remix/`，这个目录也在 `.gitignore` 里。游戏启动时会自动找到并播放这些文件，不用改任何设置；桌面版打包也会把它们带上。

## 运行

需要 Node.js 22 以上和 Python 3。

```bash
npm --prefix hd2d-mvp/desktop install     # 首次：安装 three.js、字体和 Electron
python3 hd2d-mvp/tools/serve.py 8677      # 启动开发服务器
```

然后用浏览器打开 http://localhost:8677/hd2d-mvp/ 。在网址后面加 `?mute` 可以静音。

背景音乐来自上面的 Remix 音乐包。没解压音乐包时，只有战略、战争、白兵三处有代码实时合成的简易替代音乐，其他场景是静音的。音效使用素材包里的文件。

## 测试

浏览器测试用 Playwright 驱动本机 Chrome 的无头模式，需要先装 Playwright（`npm i -g playwright`）和 Google Chrome。

```bash
node --test hd2d-mvp/tests/artcoverage.test.mjs                  # 单个测试文件
node --test --test-concurrency=1 'hd2d-mvp/tests/*.test.mjs'     # 全部测试（较慢，war.test 约 10 分钟）
```

## 语言与本地化（Languages / i18n）

游戏有简体、繁體、English 三种文字，在「☰ 系统 → 文字」里选；网址加 `?lang=en`（或 `?lang=hant`）直接用那种文字打开，方便测试和截图。

- **数据只写符号。** `data/game-data.json`、`data/base-map.json` 和数据包里没有中文：武将、城、势力、装备都用 `key` 指称（`cao_cao`、`luo_yang`），枚举也写成英文（兵种 `plain` / `mountain` / `water`，村落 `rice_shop` / `weapon_shop` / `hospital`，地形、治所、河流同样）。代码显示名字一律经过 `src/core/i18n.js` 的 `nameOf(命名空间, key)` 或 `src/core/game.js` 的 `name(id)`、`cityName(cid)` 等，不从数据里读名字。
- **显示文字在 `hd2d-mvp/locales/<语言>/<命名空间>.json`**，每个文件是扁平的 `{ "命名空间.符号": "文字" }`：数据的名字（`officer.cao_cao`、`city.luo_yang`、`geo.mount_fuji`……）和界面文字（`t('命名空间.消息', { 占位符 })`，`{name}` 由调用处填入）都在这里。`zh-Hans` 是参照，每一条都要有英文；`ja` 目前只有原版的日文武将名，搜索时也能用。繁體没有自己的表：简体文字在显示时由 `src/lang.js` 按 `src/zhtable.js` 转换（`tools/zh_hant_table.mjs` 从这些文字生成转换表）。
- **改了 JSON 之后跑** `node hd2d-mvp/tools/i18n_build.mjs`，把各语言打包成 `src/core/locales/<语言>.js`（生成的文件，不要手改）；`--check` 检查打包是否最新、每条是否在自己的命名空间里、英文是否齐全、译文的占位符是否都是简体里有的。
- `node hd2d-mvp/tools/i18n_lint.mjs [文件或目录…]` 列出注释以外仍写着中文的字符串、页面文字和 CSS，不带参数时查整个仓库应查的部分。`tests/i18n.test.mjs` 跑这两个工具，并检查数据里用到的每个符号都有简体和英文名字。
- **这些文件缺一不可**（导出开源镜像时都要带上）：`hd2d-mvp/locales/`（全部源表和 `GLOSSARY.md` 术语表）、`hd2d-mvp/src/core/i18n.js`、`hd2d-mvp/src/core/locales/`、`hd2d-mvp/tools/i18n_build.mjs`、`hd2d-mvp/tools/i18n_lint.mjs`。在导出的目录里跑一次 `node hd2d-mvp/tools/i18n_build.mjs --check`，通过就说明源表和打包一致。

English: the game shows Simplified Chinese, Traditional Chinese or English (System → Text; `?lang=en` opens it in English). Data and rules hold only symbols — officer, city, house and equipment keys such as `cao_cao`, and English enum values such as `army: "mountain"` — and the text shown for them is looked up in the display tables, `hd2d-mvp/locales/<locale>/<namespace>.json` (flat `{ "namespace.symbol": "text" }`, zh-Hans being the reference and every entry needing an English text), through `nameOf()` / `t()` in `src/core/i18n.js`. After editing the tables run `node hd2d-mvp/tools/i18n_build.mjs` to rebuild the generated bundles in `src/core/locales/` (`--check` validates them); `node hd2d-mvp/tools/i18n_lint.mjs` lists any Chinese left outside the tables, and `tests/i18n.test.mjs` runs both.

## 打包桌面版

需要 `cwebp`（macOS 上用 `brew install webp` 安装）。

```bash
npm --prefix hd2d-mvp/desktop run dist:mac    # macOS dmg（arm64 与 x64）
npm --prefix hd2d-mvp/desktop run dist:win    # Windows x64 zip
npm --prefix hd2d-mvp/desktop run dist:dir    # 只出 macOS 的 .app 目录，最快
npm --prefix hd2d-mvp/desktop start           # 直接用 Electron 运行游戏（需要先执行一次 build-app）
```

这几个命令都会先运行 `build-app.mjs`，把游戏快照到 `hd2d-mvp/desktop/app/`，产物放在 `hd2d-mvp/desktop/release/`。

## 许可

- 源代码：MIT，见 [LICENSE](LICENSE)。
- `hd2d-mvp/assets/` 下的美术、3D 模型与生成音频：CC BY-NC 4.0，不可商用，见 [LICENSE-ART](LICENSE-ART)。
- 第三方组件：见 [NOTICE](NOTICE)。

代码注释里提到的 `research/`、`analysis/` 等路径，指向作者没有公开的逆向研究资料。`data/game-data.json` 就是由这些资料导出的。要加城、加势力、加武将或改开局，请写数据包，不要直接改它：

- 在 `hd2d-mvp/mods/<包名>/` 放 `pack.json`、需要的 `cities.json`、`roads.json`、`factions.json`、`officers.json`，以及写名字的 `locales/<语言>.json`，写法照 `mods/sample-cities/` 和 `mods/README.md`（[English](hd2d-mvp/mods/README.en.md)）；
- 用 `node hd2d-mvp/tools/check_pack.mjs hd2d-mvp/mods/<包名>` 校验，`node hd2d-mvp/tools/check_pack.mjs --all --index` 把它登记进标题画面的数据包列表；
- 打开 `?pack=<包名>` 载入它；数据包还在试验阶段，标题画面的「数据包」按钮默认隐藏，网址加 `?packs` 才显示。
