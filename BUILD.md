# 构建 Any2Cursor

## 在源码目录构建

使用 Node.js 22.14+ 和 npm。Windows 准备 Zig 0.14.1 并将 `zig` 加入 PATH，或以环境变量 `ZIG` 指向其可执行文件。Mac 本机使用 Xcode Command Line Tools 提供的 clang 和 codesign。两个工作目录各自有依赖锁。

```sh
cd review
npm ci --ignore-scripts
cd ../desktop
npm ci
npm run dev
```

主工程的构建和单元测试不依赖美术文件。运行 `npm run source` 生成 `release/Any2Cursor-Core-Source.zip`，只包含桌面宿主、共享引擎、编辑器、标准、文档和测试代码。

同系统同架构构建时，运行 `npm run package` 和 `npm run verify`。指定架构时两条命令都加上同一个目标，例如 `npm run package -- win32-x64` 和 `npm run verify -- win32-x64`。解包目录在 `desktop/out/bundles/`，ZIP 和校验和在 `desktop/release/`。每次打包都会重建生产代码，排除测试输入源。

跨平台构建需要支持 macOS 符号链接的 Unix 文件系统、Zig 0.14.1 和 apple-codesign 0.29.0 的 `rcodesign`。可通过 `RCODESIGN` 指定路径。`ELECTRON_ZIP_DIR` 可指向已验证的 Electron 官方运行时压缩包所在目录。文件名沿用 Electron Release，版本以 package.json 为准。工具链齐全后运行以下命令。

```sh
npm run package -- --all
npm run verify -- --all
```

## 独立发布作品

控制面板「导出作品」生成的 ZIP 可直接分发。作者也可以从源码打包，无需启动 Electron。请先按上文安装两份依赖，单独打包作品时均可用 `npm ci --ignore-scripts`。在 `desktop` 下运行以下两条命令，按实际情况替换目录和文件名。

```sh
npm run work -- pack ../my-work ./release/MyWork.zip
npm run work -- check ./release/MyWork.zip
```

目录应含 `model.glb` 和 `manifest.json`，打包命令只取这两个文件。校验会检查模型结构、贴图预算、动画片段、规则和脚本。输出 ZIP 使用固定的时间戳，不写入本地路径。已有同名目标 ZIP 会被替换。

## 编辑器与示例作品

完整仓库包含网页编辑器、模型与制作工具。单独导出的主工程只构建通用桌面组件和引擎，搭配外部作品 ZIP 使用。

在完整仓库的 `review/` 目录执行以下命令，生成两个可离线使用的 HTML 文件及可嵌入的事件引擎。

```sh
npm run build
node build.mjs --nunu
node dist/engine/example.mjs
```

- `dist/Any2Cursor.html` 包含味噌和胡椒。`dist/Any2Cursor-Kotone-Nunu.html` 另外内置琴音努努。网页中的手势只作用于预览区。
- `dist/engine/` 包含独立运行时、类型声明和许可文件。参阅[集成说明](docs/02-architecture.md)。
- `npm run fixtures` 会重建味噌和胡椒并覆盖对应的示例。重建琴音努努请看美术目录中的 `art/nunu/BUILD.md`。
- `npm run schema` 会更新 `spec/manifest.schema.json`。作品结构和规则见[作品标准](docs/03-packages.md)和[规则说明](docs/06-rules.md)。

桌面版作品包需要在完整仓库的 `desktop/` 目录单独生成。

```sh
npm run work -- pack ../examples/nunu-desktop release/works/Kotone-Nunu-Cursor.zip
npm run work -- pack ../examples/miso release/works/Miso-Cursor.zip
npm run work -- pack ../examples/pepper release/works/Pepper-Cursor.zip
```

## 用 GitHub Actions 发布

在完整仓库中运行下方命令，或打开 **Actions → Release Any2Cursor → Run workflow**，选择 `main` 并填写版本标签。请先确认默认分支上的提交是要发布的版本。

```sh
gh workflow run release.yml -f tag=v1.0.0-preview.1
```

只有手动发起才会发布。应用和作品全部构建并校验通过后，发布任务才会为本次构建的提交创建缺失的标签。已有标签不会移动。如果已经推送了标签，可以直接运行 `gh workflow run release.yml --ref v1.0.0-preview.1`，用该标签对应的源码发布。

- `v1.2.3` 发布正式版，`v1.2.3-preview.1`、`v1.2.3-rc.1` 等带后缀的标签发布预发布版。版本号取自标签，无需修改 package.json。三个数字各为 0 到 65535，不带前导零，不支持 `+build` 元数据。
- 仓库需允许 GitHub Actions 和 GitHub 官方动作。工作流使用本次运行的 `GITHUB_TOKEN`，无需配置个人令牌或签名密钥。
- 只读构建任务在 Ubuntu 上交叉编译 Windows 和 macOS 的 x64、ARM64 应用，打包琴音努努、味噌、胡椒和 `SHA256SUMS.txt`。只有发布任务申请 `contents: write`。Windows 包没有发布者签名，macOS 包使用临时签名，未经 Apple 公证。
- 同名草稿会沿用已有标题和说明。新版本使用 `scripts/release/notes.md` 生成下载链接和签名提示。上传后再次核对标签指向和八个附件的大小、SHA-256，全部符合才公开。
- 中途失败时，在 Actions 的原运行记录中选择 **Re-run failed jobs**。若构建产物已过期，选择 **Re-run all jobs**。重跑会复用草稿中校验相符的附件，替换同名的损坏或未完成附件。遇到额外附件、多个同名草稿或标签移动时会停止。已公开的版本会跳过，修订时请用新标签。

### 本地检查发布包

从完整仓库根目录执行。先按上文安装两份依赖和跨平台工具链。以下命令只在本机生成文件，不创建标签或发布版本。

```sh
node --test scripts/release/*.test.mjs
node scripts/release/build.mjs v1.0.0-preview.1
```

只取 `desktop/release/publish/` 中的文件。需要在 Linux x86_64 上准备工具时，可运行 `bash scripts/release/toolchain.sh /tmp/any2cursor-tools`，目标目录需尚未存在。把 `ZIG`、`RCODESIGN`、`ELECTRON_ZIP_DIR` 分别指向该目录下的 `ziglang/zig`、`rcodesign` 和该目录本身。

## 验证

- 在 `review/` 和 `desktop/` 分别运行 `npm test`。完整开发仓库还可以在 `review/` 运行 `python3 check_browser.py` 检查独立浏览器演示页。
- Windows 下可用 Zig 编译光标热点测试，运行 `zig cc -O2 tests/windows-cursor.c -luser32 -lgdi32 -o out/cursor-test.exe` 和 `.\out\cursor-test.exe`。它创建临时私有光标，覆盖两种样式和 14 个系统角色，不修改系统方案。
- Linux 的独立 X11 测试需要新建的空白显示、合成窗口管理器、Python 3、Tk、libX11、libXtst 和 ImageMagick。仅在隔离显示中设置 `A2C_ISOLATED_DISPLAY` 为当前测试 DISPLAY 值，`A2C_ELECTRON` 为 Linux Electron 程序完整路径。如使用独立主工程源码，需设置 `A2C_TEST_WORK` 与 `A2C_TEST_SECOND`，分别指向琴音努努和味噌作品 ZIP 的绝对路径。完整仓库默认使用对应示例目录。执行 `npm run integration`，也可设置 `A2C_CPU=1` 禁用 WebGL 检查兼容路径。测试会发送真实鼠标操作，切勿指向个人桌面。
- 四个应用包均不包含 Linux 测试脚本。目标系统实机验收请按[检查清单](docs/04-validation.md)操作。
