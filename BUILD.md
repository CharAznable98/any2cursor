# 构建 Any2Cursor

## 构建桌面应用

桌面程序在 Windows 和 macOS 上使用系统窗口、菜单、对话框、输入与图形 API。Rust 实现作品库、编辑器、事件与动画、GLB 解析和渲染。Node.js 只在开发时生成图标、调用编译器、打包和复核。构建主程序无需下载样例或安装 `review/` 的依赖。

工具准备

- 使用稳定版 Rust 和 Cargo。发布工作流固定在 1.101.0，依赖由 `desktop/Cargo.lock` 锁定。安装目标标准库时请使用下表的完整名称。
- 使用 Node.js 22.14+、npm 和本机 C 编译器。Windows 准备 Zig 0.14.1 和适用于本机 Rust 工具链的链接器，Mac 使用 Xcode Command Line Tools。
- 编译 Windows 目标或在 Linux 上交叉编译时，用 `ZIG` 指定 Zig 的绝对路径，或将 `zig` 加入 PATH。非 Mac 宿主还需 apple-codesign 0.29.0，设置 `RCODESIGN` 或将 `rcodesign` 加入 PATH。
- 制作和复核 Mac 磁盘映像时，运行 `cargo install --locked --version '=0.1.1' dmgr-cli`，将 `dmgr` 加入 PATH 或用 `DMGR` 指定可执行文件。仅开发调试和制作 Windows 程序时无需安装它。
- 在 Mac 上构建 Mac 应用时，取消设置 `ZIG`，让脚本使用 `xcrun clang`、Apple SDK 和 `codesign`。其他宿主构建 Mac 应用时，Zig 使用本仓库的 ABI 声明和链接桩，包内不含 Apple SDK。交叉编译成功无法证明系统权限、着色器和合成效果在真机正常。

| 应用目标 | rustup target add 后面的名称 | 系统 |
| --- | --- | --- |
| `win32-x64` | `x86_64-pc-windows-gnu` | Windows 10 / 11 |
| `win32-arm64` | `aarch64-pc-windows-gnullvm` | Windows on ARM |
| `darwin-arm64` | `aarch64-apple-darwin` | macOS 13+，Apple 芯片 |
| `darwin-x64` | `x86_64-apple-darwin` | macOS 13+，Intel |

以 Windows x64 为例，从源码根目录执行以下命令。

```sh
cd desktop
rustup target add x86_64-pc-windows-gnu
npm ci --ignore-scripts
npm run package -- win32-x64
npm run verify -- win32-x64
```

`desktop/out/bundles/` 存放可运行的程序，`desktop/release/` 存放 Windows 单文件 EXE 和 macOS 未压缩的只读 DMG。Windows 和 Mac 上执行 `npm run dev` 会直接构建并打开当前系统的应用。同平台当前架构可省略目标名。`npm run build` 单独构建 Rust 库。`npm run source` 生成独立的 `Any2Cursor-Core-Source.zip`，内含应用源码、标准、说明和可独立运行的测试。

在 Linux 上同时构建四个包，先在 `desktop/` 安装依赖并准备好上述工具。

```sh
rustup target add x86_64-pc-windows-gnu aarch64-pc-windows-gnullvm aarch64-apple-darwin x86_64-apple-darwin
npm run package -- --all
npm run verify -- --all
```

Windows EXE、Mac DMG 和镜像内的 `.app`各自限 **5,000,000 字节**。Windows 将许可嵌入 EXE，鼠标进程使用相同的可执行文件。Mac 将许可放在 `.app/Contents/Resources` 内，签名后将 `.app` 和指向「应用程序」的快捷方式写入 UDRO 镜像。复核会检查大小、架构、依赖、许可和 macOS 签名页哈希。

主程序只包含运行所需的文件。四个平台构建都不需要示例模型，验证步骤会拒绝打入应用的模型、作品 ZIP 和作品清单。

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
npm ci --ignore-scripts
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
- 用 `gh workflow run release.yml --ref 分支名 -f verify_only=true` 可以单独构建和检查界面。此模式跳过发布和打标签。运行记录内可以下载两个系统的原生窗口截图。
- 发布前在 Mac 上挂载两个 DMG，检查 UDRO 格式、架构、签名及「应用程序」链接。复制本机架构的应用，推出镜像后启动。在 Mac 和 Windows x64 上检查首次打开与载入琴音努努后的文字对齐、按钮位置、预览和 Windows 鼠标进程。两份截图只存在于运行记录，不放在发布附件中。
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

- 在 `desktop/` 执行 `npm test`。这会运行 Rust 测试、C 平台接口模拟和打包检查。也可以执行 `cargo fmt --all --check` 和 `cargo clippy --all-targets --locked -- -D warnings`。对含平台桥接的构建，在 `cargo clippy` 上指定 `--lib --features native --target` 及表中的完整目标名。
- 完整仓库的 `review/` 提供独立作者工具。安装该目录的 npm 依赖后，执行 `npm test --prefix review` 和 `npm run integration --prefix desktop`。后者以相同的作品和鼠标样本驱动两套实现，逐帧核对事件、位移、转向、步态和动作时间。
- Windows 可在 `desktop/` 运行 `zig cc -O2 tests/windows-cursor.c -luser32 -lgdi32 -o out/cursor-test.exe`，再运行 `.\out\cursor-test.exe`。它仅创建私有光标，不改系统方案。
- 在完整仓库中，可在 GitHub Actions 的 Release Any2Cursor 工作流选中验证选项，或执行 `gh workflow run release.yml --ref <分支> -f verify_only=true`。验证模式只构建和检查，不创建标签或 Release。任务使用 GitHub 托管的 macOS 和 Windows 环境启动本次构建，窗口截图保存到 `Panel-*` 产物，保留 7 天。
- 运行目标系统验收前请阅读[检查清单](docs/04-validation.md)，关注透明窗口、跨屏、光标恢复和暂停行为。

以下 Rust 工具可以直接读取外部作品，无需运行桌面程序。在 `desktop/` 中将路径换成要检查的作品。`profile` 测 300 帧的运行逻辑与软件光栅耗时，结果不包含窗口合成、GPU 或真实输入延迟。`replay` 接受每行一条的 JSON，输出时间、动作、位置和状态。在作品和尺寸后可依次指定图像边长、音量和帧率，例如 `96 0 0 120`。用环境变量 `A2C_TRACK_NODES=Head,Foot.L,Foot.R` 可记录绘制帧的节点位置及运动状态。可选的像素和音频输出格式见 [replay.rs](desktop/examples/replay.rs)。

```sh
cargo run --locked --release --example profile -- ../examples/nunu-desktop 96 158
echo '{"t":0,"x":700,"y":500}' | cargo run --locked --release --example replay -- ../examples/nunu-desktop 96
```
