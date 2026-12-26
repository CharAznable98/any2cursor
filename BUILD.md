# 构建 Any2Cursor

## 在源码目录构建

使用 Node.js 22.14+ 和 npm。Windows 准备 Zig 0.14.1 并将 `zig` 加入 PATH，或以环境变量 `ZIG` 指向其可执行文件。Mac 本机使用 Xcode Command Line Tools 提供的 clang 和 codesign。两个工作目录各自有依赖锁。

Windows 10/11 使用系统的 [WebView2 常青版运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。编译 Windows 目标时，`desktop/build/webview2.mjs` 用 curl 从 NuGet 下载 Microsoft.Web.WebView2 1.0.3537.50，检查整包及所用文件的 SHA-256，只提取头文件、两种架构的加载器和许可。离线构建可把 `WEBVIEW2_SDK` 指向该版本 NuGet 包解压后的根目录。macOS 13+ 使用系统的 AppKit 和 WebKit。

```sh
cd review
npm ci --ignore-scripts
cd ../desktop
npm ci --ignore-scripts
npm run dev
```

主工程的构建和单元测试不依赖美术文件。运行 `npm run source` 生成 `release/Any2Cursor-Core-Source.zip`，只包含桌面宿主、共享引擎、编辑器、标准、文档和测试代码。

同系统同架构构建时，运行 `npm run package` 和 `npm run verify`。指定架构时两条命令都加上同一个目标，例如 `npm run package -- win32-x64` 和 `npm run verify -- win32-x64`。解包目录在 `desktop/out/bundles/`，ZIP 和校验和在 `desktop/release/`。每次打包都会重建生产代码，排除测试输入源。

交叉构建需要 Zig 0.14.1 和 apple-codesign 0.29.0 的 `rcodesign`。可用 `ZIG` 和 `RCODESIGN` 指定路径。Linux 上的 macOS 构建使用 `desktop/native/appkit-abi.h` 的声明和 `desktop/build/apple.mjs` 生成的链接桩，不复制系统框架。工具链齐全后运行以下命令。

```sh
npm run package -- --all
npm run verify -- --all
```

每个平台和架构单独限制为 **5,000,000 字节**。打包和复核都会检查整个 ZIP 的字节数及解压后所有文件的字节总和，含应用、加载器、输入助手、图标、签名及许可。作品 ZIP、用户数据和系统运行时单独管理。

## 独立发布作品

控制面板「导出作品」生成的 ZIP 可直接分发。作者也可以从源码打包，无需启动桌面应用。请先按上文安装两份依赖，单独打包作品时均可用 `npm ci --ignore-scripts`。在 `desktop` 下运行以下两条命令，按实际情况替换目录和文件名。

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

PR 合入 `main` 后，维护者在 **Actions → Release Any2Cursor → Run workflow** 中选择 `main`，或在完整仓库中执行以下命令。

```sh
gh workflow run release.yml
```

- 工作流从完整 Git 历史中查找三段纯数字版本。首次为 `1.0.0`，此后取最高版本并递增末位，无需填写版本、修改 package.json 或预先创建 Git 标签。旧预览版不参与编号。
- 发布任务串行排队，使用本次运行对应的提交。重新运行时优先使用该提交已有的版本，若提交没有版本且不包含最新正式版，则停止发布，避免旧代码成为最新版。
- 四个应用包和三个作品包通过校验后，发布任务才会为本次提交创建缺失的 Git 标签。已有标签不会移动。
- 仓库需允许 GitHub Actions 和 GitHub 官方动作。工作流使用本次运行的 `GITHUB_TOKEN`，无需配置个人令牌或签名密钥。
- 只读构建任务在 Ubuntu 上交叉编译 Windows 和 macOS 的 x64、ARM64 应用，打包琴音努努、味噌、胡椒和 `SHA256SUMS.txt`。只有发布任务申请 `contents: write`。Windows 包没有发布者签名，macOS 包使用临时签名，未经 Apple 公证。
- 同名草稿会沿用已有标题和说明。新版本使用 `scripts/release/notes.md` 生成下载链接和签名提示。上传后再次核对标签指向和八个附件的大小、SHA-256，全部符合才公开。
- 中途失败时，在 Actions 的原运行记录中选择 **Re-run failed jobs**。若构建产物已过期，选择 **Re-run all jobs**。重跑会复用草稿中校验相符的附件，替换同名的损坏或未完成附件。遇到额外附件、多个同名草稿或标签移动时会停止。已公开的版本会跳过，修订时请用新标签。

### 本地检查发布包

从完整仓库根目录执行。先按上文安装两份依赖和跨平台工具链。以下命令只在本机生成文件，不创建标签或发布版本。

```sh
node --test scripts/release/*.test.mjs
node scripts/release/build.mjs 1.0.0
```

只取 `desktop/release/publish/` 中的文件。需要在 Linux x86_64 上准备工具时，可运行 `bash scripts/release/toolchain.sh /tmp/any2cursor-tools`，目标目录需尚未存在。把 `ZIG`、`RCODESIGN` 分别指向该目录下的 `ziglang/zig` 和 `rcodesign`。

## 验证

- 在 `review/` 和 `desktop/` 分别运行 `npm test`。完整开发仓库还可以在 `review/` 运行 `python3 check_browser.py` 检查独立浏览器演示页。
- Windows 下可用 Zig 编译光标热点测试，运行 `zig cc -O2 tests/windows-cursor.c -luser32 -lgdi32 -o out/cursor-test.exe` 和 `.\out\cursor-test.exe`。它创建临时私有光标，覆盖两种样式和 14 个系统角色，不修改系统方案。
- Linux 集成检查 需要 C 编译器和 Chromium（默认 `/usr/bin/chromium`，可用 `CHROMIUM` 指定）。在 `desktop/` 运行 `npm run integration`。测试将两个浏览器页面接入实际的 C 消息处理和文件存储，模拟操作系统的窗口、托盘和鼠标输入。默认使用内存生成的模型。用 `A2C_TEST_WORK=/绝对路径/Kotone-Nunu-Cursor.zip` 可额外检查放大、点击区域、可变步频与编辑器。用 `A2C_WEBKIT=1` 和 `A2C_WEBKIT_BIN` 可改用与 Playwright 锁定版本一致的 WebKit 启动程序。
- 测试输出写在 `desktop/out/integration/` 和 `desktop/test-runs/`，不随主程序分发。真实透明窗口、点击穿透、鼠标样式恢复及混合缩放仍需按[目标系统验收清单](docs/04-validation.md)实测。
