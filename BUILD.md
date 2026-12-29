# 构建 Any2Cursor

## 构建桌面应用

桌面程序在 Windows 和 macOS 上使用系统窗口、菜单、对话框、输入与图形 API。Rust 实现作品库、预览、事件与动画、GLB 解析和渲染。Node.js 只在开发时生成图标、调用编译器、打包和复核。构建主程序无需下载样例或安装 `review/` 的依赖。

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

作品作者只需准备一个目录。清单使用 UTF-8，动画、贴图和骨骼都放在 GLB 中。在 `desktop/` 运行下列命令。只制作作品时，不需要安装目标平台的编译器或运行窗口程序。

```sh
npm run --silent work -- inspect ../my-work/model.glb
npm run --silent work -- inspect ../my-work --size 96
npm run work -- check ../my-work --strict
npm run work -- pack ../my-work ./release/MyWork.zip
npm run work -- check ./release/MyWork.zip --strict
```

- 先用 `inspect` 读 GLB，按 `clips[].name` 引用动画。重名或无名的动画可能显示为 `@索引`，索引从 0 开始。`roots` 和 `nodeRoots` 列出可用于该片段的骨骼或节点。不要从动画名猜测它的用途。
- 再检查整个目录或 ZIP。`manifest` 是导入后的清单，`effective` 包含实际识别参数、信号订阅、运动设置、状态和按执行顺序展开的规则。`clips[].bindings` 给出入口，`effective` 和 `overrides` 说明每个片段使用的时钟和覆盖项。`warnings` 带有字段路径。
- `check` 和桌面端使用同一个导入器。一般校验允许提示，`--strict` 会让提示也返回非零退出码。无自动入口但需要保留的片段，可以标记 `clipOptions.<片段>.previewOnly: true`。是否真的能触发，还需要用实际输入回放。
- `pack` 回读输出并核对内容。ZIP 根目录只有 `model.glb` 和 `manifest.json`，同名目标 ZIP 会被替换。GLB 含媒体最多 32 MiB，清单最多 64 KiB，整个包最多 33 MiB。

### 让作品决定互动

从[最小清单](desktop/README.md#导入自己的模型)开始。字段、取值范围与必填条件见 [JSON Schema](spec/manifest.schema.json)，宿主与参考引擎的类型见 [ports.ts](spec/ports.ts)。距离默认用 DIP，时间用毫秒，比例按当前角色尺寸换算。

| 要定义的内容 | 放在什么位置 |
| --- | --- |
| 跟随、贴随、固定 | `position`。只有 `follow` 能追赶。固定位置使用屏幕宽高比例。角色始终贴在指针上的 `attach` 没有可用的相对点击或绕圈坐标。 |
| 什么情况播什么 | `events` 只要求 `idle`。同名的 `eventOptions` 可以调优先级、取消、重播和朝向。组合条件写进 `rules`，用唯一的 `id` 标识。 |
| 手势怎样算成立 | `recognition` 决定点击、拖动、长按、滚轮、摇晃和环绕的识别方式。以 `orbit` 为例，默认 2.4 秒内累计 720°。可改角度、方向、半径、采样间隔、单步最大转角、一致性、按键限制和重新触发间隔。不同规则可以各用一个 `when.orbit`。 |
| 命中图中某个部位 | `when.region` 用角色参考方框的比例定义矩形或椭圆，中心 `(0.5, 0.5)`。指定唯一的 `node` 后，中心相对于这个动画节点的投影。`recognition.clickPosition` 选择按下或松开时的画面，延迟确认的单击继续使用该快照。 |
| 片段的用途和显示 | `clipLabels` 和 `clipOptions.<片段>.hint` 供玩家阅读。`interrupt`、`interruptDistance`、`sound` 和 `cursor` 控制打断、声音和指针。 |
| 动画合成 | `clipOptions` 的 `bones` 或 `nodes` 选一个分支集合。单次动作可覆盖基础动作的一部分，也可指定独立层 `layer` 1 到 4。层号越大覆盖越晚。要让角色边跑边招手，只给招手选择上身分支。 |
| 运动和姿态 | `motion.follow` 选择 `radius` 或 `trail`。`speedMode` 明确使用速度上限还是响应系数。`transition` 管理过渡和走跑混合，`gait` 管理共享步相，`feedback` 调整转向和加速度反馈。`context` 控制菜单或输入活动时的缩放和淡出，是否启用避让由玩家决定。 |
| 每段动画怎样采样 | `motion.clips.<片段>` 可设 `clock`、`holdAtMs`、`holdButton`、`reenterMs`、`loopFromMs`、`overlayMs` 等。循环可用全局时间、步相或滚轮，单次动作可选 `step` 或 `frame`。步相不可用时回退到片段时间。共享步态按 Hz 限制步频，要同时限制倍率可设 `gait.useRateLimits`。 |
| 细节和道具 | `motion.drivers` 把速度、视线、音量等信号映射为节点变换。`screenYaw` 是当前视角下的朝向角，单位为弧度。左右切换的边界可用 `source: "side"` 和 `threshold` 指定。弹簧的 `impulses` 在进入或退出指定片段时施加速度。片段的 `reflectX`、`exitShrink` 可分别控制局部翻转和离场收缩。顶层 `prop` 配置可从托盘唤出的独立道具。 |

### 处理冲突和计时

- 默认按输入时间计算静止。设 `recognition.idleClock` 为 `frame` 时，按模拟帧累积静止时间，超过阈值的首帧进入长时静止。默认任意按键按住都会阻止进入，可用 `inactiveBlockedBy` 指定按键，空数组表示不阻止。`idleResetOn` 指定哪些操作重新计时。键盘活动单独重置 `quietMs`。
- 拖动默认在移动或松开时判断。设 `recognition.dragClock` 为 `frame`，只在每帧仍按住时检查是否越过拖动距离。如果一次移动和松开发生在两帧之间，超出距离的操作既不算拖动，也不算点击。设 `entryPriorityUntil` 为 `frame` 可以保留动作的入场优先级直到第一次显示。
- 投影跟随的 `motion.follow.leash` 可填角色尺寸比例，也可写 `{"length":12,"referenceSize":185}`，表示角色 185 DIP 时移动超过 12 DIP 才更新追踪方向。菜单缩放时跟着按比例换算。`leashTolerance` 可留出避免临界抖动的余量。
- `motion.clips.<片段>.lockRadius` 指定动作中容许的额外偏移距离，单位为 DIP。`motion.follow.lockRadiusClock` 默认用当前输入处理后的动作，设为 `frame` 后，先按上一帧的姿势更新位置，再应用新动作的限制。暂停超过 200 ms 后以当前动作为准。在半径跟随或启用额外偏移的情况下，距离不足 `snapDistance`（默认 0.03 DIP）时直接到位，填 0 可保留亚像素移动。
- `when.event` 设为 `frame` 时，每次播放更新在移动计算完成后发出一次信号。此时 `beforeMoveDistance` 和 `beforeMoveRadiusRatio` 分别是这一帧移动前指针到角色中心的距离（DIP）和相对于角色半径的倍数。`distance` 和 `chasing` 反映移动后的位置和追赶状态。只在有参考区域的帧信号中读取移动前的值。每帧判断单次动作时要有额外条件，避免反复重启。
- 一条规则可用 `event`、`pressed`、`metric`、`state`、`region`、`playing`、`finished`、`schedule` 等条件，配合 `all`、`any`、`not`、`hold`、`count`、`sequence`。瞬时事件适合单次播放。循环需要持续条件。
- 同一播放层先按 `priority`，再按 `order`，较大者优先。相同时按声明顺序，规则在预设之前。希望顺序不影响结果时，显式设置不同的优先级或 `order`。`activePriority` 管播放中的保护，`restart` 管重复触发，`cancelOn` 指定何时取消。显式空数组可以取消预设附带的取消策略。
- 不含 `clip` 的规则可用 `setState` 或 `cancelClips`，独立于动作竞争。所有条件读取同一份旧状态。多条胜出规则同时写入时，只有排序最靠前的一条更新状态。单次动作自然结束才发出 `animationEnd` 和 `finished`，被打断不会误报完成。
- 瞬时按键不会补发。持续条件用 `retry` 选择丢弃 `drop`、被播放中的动作挡住时重试 `active` 或保持条件成立就重试 `whileTrue`。循环规则首次胜出才执行入口副作用，继续播放时不会每帧重新抽签。
- `schedule` 用 `idleMs`、`quietMs`、`timeMs` 或 `stateMs` 计时。`quietMs` 还考虑键盘活动。`afterMs` 给出等待区间，两端相同即固定等待。加 `durationMs` 形成持续窗口，`repeatMs` 是从结束到下次开始的间隔。可单独设第一次的等待和时长。用 `blockedBy` 列出需要避开的持续信号，如 `["systemBusy"]`。等待期间计时继续，恢复时仍在窗口内可以播放，已经过期则跳过，从恢复时开始计算下次间隔。单次计时信号设 `defer: true` 后等到实际胜出才开始算下次间隔。`choices` 与主 `clip` 一起构成随机候选。

### 音效、光标和系统信号

在 `clipOptions.<片段>.sound` 里写音符，或用 `{"file":"voice.wav","gain":0.8,"cooldownMs":450,"overlap":true}`。WAV 使用 PCM16，单声道或双声道，8–96 kHz，最长 8 秒。声音默认受玩家的静音设置控制。

全局 `cursor` 和片段的 `cursor` 都可以填 `system`、`amber`、`crosshair` 或 `{"file":"star.png","hotspot":[8,8]}`。热点按 32 × 32 计，默认在中心。玩家选择「跟随作品」后，优先使用当前最高层明确指定的样式。指针和道具使用可见的正方形 PNG，边长 16–128 像素。

把清单引用的文件和 GLB 放在同一目录。文件名以小写字母开头，主体只用小写字母、数字和连字符，含扩展名不超过 48 个字符，不使用系统保留名。最多 32 个文件，每个不超过 1 MiB。导入和打包会把引用的媒体嵌入 GLB 副本的命名 `bufferView`，不改原文件。已有同名内嵌资源时优先读取它，要替换可用新文件名。不要把散装媒体直接添加到 ZIP。

- `systemBusy` 在 Windows 观察等待和应用启动指针，在 Mac 观察应用启动通知。`busyTimeoutMs` 和 `busyReleaseMs` 控制启动等待时长。
- `volumeChanged` 观察默认输出设备，首次读数只初始化 `volume`。后续变化超过 `volumeThreshold` 才触发。设备没有输出音量读数时，该信号不可用。
- `typing` 表示可能有键盘活动。Windows 用系统最近输入时间和鼠标活动判断，Mac 用按键事件计数。没有按键内容，不能用来识别某个键。
- `propPresent`、`propHeld`、`propDistance`、`propSpeed` 描述从托盘或菜单栏扔出的道具。普通玩具动画可以直接放入 GLB，和桌面上可单独拖动的道具分开配置。

### 检查互动

把下面五行保存为 `trial.jsonl`。用琴音努努检查擦币被右键打断后，再靠近是否仍会藏币。

```jsonl
{"t":0,"x":1100,"y":1000}
{"t":7000,"expect":{"clip":"polish","state":"擦币"}}
{"t":7050,"events":[{"kind":"rightDown"}],"expect":{"clip":"punchRight","state":"平静"}}
{"t":7100,"events":[{"kind":"rightUp"}]}
{"t":8100,"x":1162,"expect":{"clip":"idle","state":"平静"}}
```

```sh
npm run --silent work -- replay ../examples/nunu-desktop trial.jsonl --seed 9 --fps 60 --size 96
```

首行提供坐标，后续可只写变化项。按 `t` 递增，空档会自动补帧。每个事件可带 `x`、`y`、`t`、`buttons` 和 `value`。同一行的事件按时间排序。最后一个样本对齐本帧时间，较早的样本保留相对时间差，最早到前一帧。只改坐标时会自动补一个移动样本，若已提供移动事件则不会重复补。按键掩码中左、右、中键分别为 1、2、4。模拟显示器大小为 4096 × 2160 DIP。可用 `context` 切换 `menu`、`typing`、`clear` 外观，`prop` 布尔值模拟显示或收起道具，`events` 单独提供输入信号。

| 要模拟的操作 | 输入 |
| --- | --- |
| 标准滚轮、横向滚轮 | `wheel`、`wheelX`，`value` 为逻辑增量。Windows 原始包用 `wheelWin`、`wheelWinX`，一格的幅度为 120。 |
| 高精度触控板 | `wheelPrecise`、`wheelPreciseX`。在 `wheelUnits: "steps"` 下，46 个精细单位折算一格。旧作品保留 `legacy`。 |
| 系统音量 | `volumeInit` 初始化，再以 `volumeChanged` 提交 0 到 1 的读数。 |
| 忙碌、打字 | `systemBusy` 的 `value` 取 1 或 0，`typing` 表示一次键盘活动。 |

默认每条输入产生一行 JSON。`clip` 是主动作，`base` 和 `layers` 展示底层与叠加动作。`decisions` 给出信号、点击快照、测量值、命中的规则、受冷却或其他动作阻挡的规则、最终选择以及前后状态。`expect` 可以只比较关心的字段，失败时报告路径并返回非零状态。

- 用固定的非零 `--seed` 复现同一次选择。用 `--all` 查看补出的每一帧。若轨迹来自其他程序，可用 `-` 代替文件名读取标准输入。
- 加 `--frames <新目录> --side 384 --volume 70`，输出角色和道具的 PNG 以及触发的 WAV。使用空目录，避免覆盖已有帧。
- 先确认 `inspect` 中有播放入口，再检查一条预期触发和一条预期不触发的轨迹。最后在「怎么玩」或目标桌面上检查触感。单独试播不会验证手势、动作竞争和系统设备信号。


## 事件引擎与示例作品

完整仓库的 `review/` 包含独立事件引擎和校验工具。在该目录执行以下命令。

```sh
npm ci --ignore-scripts
npm run build
node dist/engine/example.mjs
```

- `dist/engine/` 包含独立运行时、类型声明、示例程序和许可文件。
- `npm run fixtures` 按 `examples/works.json` 打包两份示例，写入 `dist/samples/`。重建琴音努努请看 `art/nunu/BUILD.md`。
- `npm run schema` 会更新 `spec/manifest.schema.json`。两份示例清单都可以作为自定义规则的参考。

在完整仓库的 `desktop/` 目录单独生成作品包。两份示例的媒体已经嵌入 GLB，打包不会收集目录中的说明文件。

```sh
npm run work -- pack ../examples/nunu-desktop release/works/Kotone-Nunu-Cursor.zip
npm run work -- pack ../examples/midnight release/works/Midnight-Cursor.zip
```

## 用 GitHub Actions 发布

PR 合入 `main` 后，维护者在 **Actions → Release Any2Cursor → Run workflow** 中选择 `main`，或在完整仓库中执行以下命令。

```sh
gh workflow run release.yml
```

- 工作流从完整 Git 历史中查找三段纯数字版本。首次为 `1.0.0`，此后取最高版本并递增末位，无需填写版本、修改 package.json 或预先创建 Git 标签。旧预览版不参与编号。
- 发布任务串行排队，使用本次运行对应的提交。重新运行时优先使用该提交已有的版本，若提交没有版本且不包含最新正式版，则停止发布，避免旧代码成为最新版。
- 用 `gh workflow run release.yml --ref 分支名 -f verify_only=true` 可以单独构建和检查界面。此模式跳过发布和打标签。运行记录内可以下载两个系统的原生窗口截图。
- 默认使用 Apple 芯片的 Mac 检查界面。若 GitHub 提示 ARM64 运行机容量不足，可在新一次运行中勾选 Intel Mac，或在原命令后加 `-f intel_mac=true`。只验证时需同时保留 `-f verify_only=true`。此选项只切换检查界面的运行机，应用的目标架构不变。
- 发布前在 Mac 上挂载两个 DMG，检查 UDRO 格式、架构、签名及「应用程序」链接。复制本机架构的应用，推出镜像后启动。在 Mac 和 Windows x64 上检查首次打开、载入琴音努努和切换到 Midnight 后的文字对齐、按钮位置、预览和 Windows 鼠标进程。截图仅保存在运行记录中。
- 四个应用包、两个作品包和创作 Skill 通过校验后，发布任务才会为本次提交创建缺失的 Git 标签。已有标签不会移动。
- 仓库需允许 GitHub Actions 和 GitHub 官方动作。工作流使用本次运行的 `GITHUB_TOKEN`，无需配置个人令牌或签名密钥。
- 只读构建任务在 Ubuntu 上交叉编译 Windows 和 macOS 的 x64、ARM64 应用，分别打包琴音努努、Midnight 和 `Any2Cursor-Creator.zip`，生成 `SHA256SUMS.txt`。只有发布任务申请 `contents: write`。Windows 包没有发布者签名，macOS 包使用临时签名，未经 Apple 公证。
- 同名草稿会沿用已有标题和说明。新版本使用 `scripts/release/notes.md` 生成下载链接和签名提示。上传后再次核对标签指向和八个附件的大小、SHA-256，全部符合才公开。
- 中途失败时，在 Actions 的原运行记录中选择 **Re-run failed jobs**。若构建产物已过期，选择 **Re-run all jobs**。重跑会复用草稿中校验相符的附件，替换同名的损坏或未完成附件。遇到额外附件、多个同名草稿或标签移动时会停止。已公开的版本会跳过，修订时请用新标签。

### 本地检查发布包

创作 Skill 独立分发。发布检查需要 Python 3.10+，只用标准库。新增或移除 Skill 文件时同步更新 `scripts/release/creator.py` 的文件列表。在仓库根目录可以单独打包，指定一个尚不存在的输出文件。

```sh
python3 scripts/release/creator.py pack Any2Cursor-Creator.zip
python3 scripts/release/creator.py verify Any2Cursor-Creator.zip
```

完整构建时先按上文安装两份依赖和跨平台工具链。以下命令只在本机生成文件，不创建标签或发布版本。

```sh
node --test scripts/release/*.test.mjs
node scripts/release/build.mjs 1.0.0
```

只取 `desktop/release/publish/` 中的文件。需要在 Linux x86_64 上准备工具时，可运行 `bash scripts/release/toolchain.sh /tmp/any2cursor-tools`，目标目录需尚未存在。把 `ZIG`、`RCODESIGN` 分别指向该目录下的 `ziglang/zig` 和 `rcodesign`。


## 验证

- 在 `desktop/` 执行 `npm test`。这会运行 Rust 测试、C 平台接口模拟和打包检查。也可以执行 `cargo fmt --all --check` 和 `cargo clippy --all-targets --locked -- -D warnings`。对含平台桥接的构建，在 `cargo clippy` 上指定 `--lib --features native --target` 及表中的完整目标名。
- 完整仓库的 `review/` 提供事件引擎的参考实现。安装该目录的 npm 依赖后，执行 `npm test --prefix review` 和 `npm run integration --prefix desktop`。后者以相同的作品和鼠标样本驱动两套实现，逐帧核对事件、位移、转向、步态和动作时间。
- Windows 可在 `desktop/` 运行 `zig cc -O2 tests/windows-cursor.c -luser32 -lgdi32 -o out/cursor-test.exe`，再运行 `.\out\cursor-test.exe`。它仅创建私有光标，不改系统方案。
- 在完整仓库中，可在 GitHub Actions 的 Release Any2Cursor 工作流选中验证选项，或执行 `gh workflow run release.yml --ref <分支> -f verify_only=true`。验证模式只构建和检查，不创建标签或 Release。任务使用 GitHub 托管的 macOS 和 Windows 环境启动本次构建，窗口截图保存到 `Panel-*` 产物，保留 7 天。
- 在目标系统上核对透明窗口、跨屏、光标恢复和暂停行为。

以下 Rust 工具可以直接读取外部作品，无需运行桌面程序。在 `desktop/` 中将路径换成要检查的作品。`profile` 测 300 帧的运行逻辑与软件光栅耗时，结果不包含窗口合成、GPU 或真实输入延迟。`replay` 接受每行一条的 JSON，输出时间、动作、位置和状态。在作品和尺寸后可依次指定图像边长、音量和帧率，例如 `96 0 0 120`。用环境变量 `A2C_TRACK_NODES=Head,Foot.L,Foot.R` 可记录绘制帧的节点位置及运动状态。可选的像素和音频输出格式见 [replay.rs](desktop/examples/replay.rs)。

```sh
cargo run --locked --release --example profile -- ../examples/nunu-desktop 96 158
echo '{"t":0,"x":700,"y":500}' | cargo run --locked --release --example replay -- ../examples/nunu-desktop 96
```
