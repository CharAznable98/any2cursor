# 用证据验证作品并交付

按要做的任务取用。下面的 Bash 命令适用于 Any2Cursor 1.0.5 和 1.0.6。先确定目标播放器版本。源码里的 `BUILD.md`、`desktop/README.md`、`spec/manifest.schema.json` 和该版真实导入器是判断依据。独立的 Skill 包不含播放器工具和示例。

## 准备工作区

先定位本次加载的 `SKILL.md`。仅讨论创意时无需准备工具。制作时优先复用与播放器同版的工具。缺少时从[正式发布页](https://github.com/CharAznable98/any2cursor/releases)选择对应标签的源码，无需编译桌面应用。不要在用户的模型压缩包内运行安装、构建或脚本。将输入留在 `original/`，可编辑工程和制作脚本放 `source/`，导出副本放 `work/`，另设 `checks/`、`review/`、`delivery/`。

以下从 Any2Cursor 源码根目录开始。独立安装时先把 `SKILL` 设为当前 `SKILL.md` 所在目录的绝对路径，例如创作项目下的 `.agents/skills/any2cursor-creator`。`PROJECT` 换为这件作品的独立工作目录。命令中的输出名称用于首次运行，复查时另取新名字。

~~~sh
A2C="$PWD"
SKILL="${SKILL:-$A2C/skills/any2cursor-creator}"
PROJECT="${PROJECT:-$HOME/Any2Cursor-Projects/my-new-work}"
mkdir -p "$PROJECT"/{original,source,checks,review,delivery}
TOOLS="${CARGO_TARGET_DIR:-$A2C/desktop/target}/release/examples"
cargo build --manifest-path "$A2C/desktop/Cargo.toml" --locked --release \
  --example work --example render --example replay
cd "$PROJECT"
~~~

需要兼容源码的稳定 Rust 工具链，仓库发布构建用 1.101.0。设置了自定义 target 目录或目标三元组时，按真实生成位置更新 `TOOLS`。Windows 的工具有 `.exe` 后缀。也可在 `desktop/` 用 `npm run --silent work -- inspect 路径` 等命令，底层同样会调用 Cargo。

辅助脚本用 Python 3.10+。[复核脚本](../scripts/finish.py) 和 [作品复制工具](../scripts/work_copy.py) 只用标准库，保持脚本在同一个目录。看板和演示在隔离环境中安装 `Pillow>=10.4`，视频另需带 libx264 的 FFmpeg。Blender 导出脚本使用 Blender 自带 Python，已在 Blender 4.3.2 测试。若缺少某项，先用环境内其他可用的制作工具，明确未完成的检查，不冒称已验证。

## 模型与素材

按 [素材盘点](inventory.md) 处理原件。要从作品 ZIP 复制时让 `work_copy.py` 创建 `work/`。直接用现成 GLB 时保留原字节，手动建立 `work/` 并放入模型、清单和所需媒体。新制模型才使用 [Blender 导出](../scripts/export_glb.py) 或等效工具。以下示例将活动场景中的 Action 写入全新文件。多对象同名轨道用 `--mode NLA_TRACKS`，单条时间轴用 `--mode SCENE`。脚本保留源文件，不负责自动制作缺失的动作和材质。

~~~sh
blender -b --factory-startup --disable-autoexec "$PROJECT/source/character.blend" \
  --python-exit-code 1 -P "$SKILL/scripts/export_glb.py" -- "$PROJECT/work/model.glb" --mode ACTIONS
"$TOOLS/work" inspect work/model.glb
python3 "$SKILL/scripts/contact_sheet.py" work/model.glb review/poses --tools "$TOOLS" --side 160
~~~

[动作看板](../scripts/contact_sheet.py) 第一行是固定角度的六个时刻，第二行是同一姿势的六个角度。默认姿势取时长的 40%。使用 `--clip @0 --pose 0.25 --yaw 90` 聚焦一段，可重复 `--clip`。编号与真实名称见输出目录 `inventory.json`。按动作实际关键时间补帧，例如前扑接地时刻，别只看自动挑选的帧。

**原始动作看板不加载清单。** 对依赖层、视角或实时驱动的作品，先运行完整作品回放再判断视觉问题。两种检查都不能替代实际桌面上的触感。

| 目标 | 要求或检查方法 |
| --- | --- |
| 模型 | 单场景、自包含 GLB 2.0，无扩展，含媒体 ≤ 32 MiB。不要使用外部 URI、Draco、稀疏访问器或运行时材质插件 |
| 动画与骨架 | 1–64 段片段，每段大于 0 且不超过 30 秒。最多 512 节点，每套蒙皮最多 128 个关节。检查形态键、蒙皮权重、局部朝向和接触帧 |
| 贴图 | 内嵌 PNG 或 JPEG，最多 8 张，每边 ≤ 4096 像素，合计像素不超过 24 × 1024 × 1024。贴图与道具媒体分开核对 |
| 配置 | `manifest.json` 为 UTF-8，≤ 64 KiB。清单引用实际片段，检查每个手势、时钟和层 |
| 作品媒体 | 清单引用的 PNG / WAV 与模型同目录。PNG 为可见的正方形，边长 16–128。WAV 为 PCM16、单或双声道、8–96 kHz、最长 8 秒。文件名用小写字母开头，主体用小写字母、数字、连字符，含后缀 ≤ 48 字符。最多 32 个，每个 ≤ 1 MiB |
| 成品 | ZIP ≤ 33 MiB，根目录只有 `model.glb` 与 `manifest.json`。打包器把引用的媒体嵌入 GLB 副本。替换已嵌入的同名媒体时使用新文件名并更新引用 |

这里列出常见限制，完整校验交给原工具。若外观和用途不同，不照搬示例的阈值。

## 写能发现错误的输入轨迹

1. 按创作记录，为每项承诺设计一个应发生和一个不应发生的场景，必要时再测抢占、取消、恢复、重复与边界。先独立写预期，再看实际回放。不能把实际输出直接抄成所有预期。
2. 每个独立场景单独写一个 JSONL。首行给 `t`、`x`、`y`，单位毫秒和 DIP。模拟屏幕是 4096 × 2160。后续按时间写变化项。`events` 用原始信号，例如 `leftDown` 与 `leftUp`，不要直接伪造识别后的 `leftClick`。手势的按下、松开、判定窗口两侧和稳定期都要覆盖。
3. 对于按部位触发的规则，先跑一条首帧获得实际角色中心。输入 `x,y` 是指针坐标，输出 `x,y` 是角色中心。按命中时刻和尺寸重新计算。对于连续反馈，比较位置、方向、速度或层，不能只断言片段名没变。特殊姿势、色彩、接触和形变还要看实际帧。
4. 下例对应 [互动与配置](behavior.md) 的示意清单，假定 `notice` 持续 1 秒。分别存为 `checks/hit.jsonl`、`checks/miss.jsonl`。实际测试要使用当前作品的动作、信号、时间和位置。长时段内都不允许发生的事，另用 `--all` 检查区间，不要只看结束帧。

~~~jsonl
{"t":0,"x":1100,"y":1000,"expect":{"clip":"rest"}}
{"t":300,"events":[{"kind":"leftDown"}],"expect":{"clip":"rest"}}
{"t":360,"events":[{"kind":"leftUp"}],"expect":{"clip":"notice"}}
{"t":800,"expect":{"clip":"notice"}}
{"t":1750,"expect":{"clip":"rest"}}
~~~

~~~jsonl
{"t":0,"x":1100,"y":1000}
{"t":300,"events":[{"kind":"rightDown"}],"expect":{"clip":"rest"}}
{"t":360,"events":[{"kind":"rightUp"}],"expect":{"clip":"rest"}}
{"t":800,"expect":{"clip":"rest"}}
~~~

### 怎样看分层动作

在上述版本的回放里，`base` 是基础片段。`clip` 取第 0 层覆盖动作，没有覆盖时取基础片段。独立的第 1–4 层不改变它。`layers` 列出实际活动的覆盖层与独立层。局部动作出现时主动作可以完全不变。

例如，基础片段为 `wind`，只有第 1 层在播 `openBox`，可写 `"expect":{"base":"wind","layers":[{"layer":1,"clip":"openBox"}]}`。恢复时检查 `"layers":[]` 和基础动作的时钟。对象允许只写关注的字段，数组的长度与顺序要完全匹配。还有其他活动层时一并列出，或用独立脚本按层号检查全帧记录。

### 连续运动还可以测节点

基础时钟连续，不能保证手、脚或附件没有跳一下。需要量化时，使用原生逐帧接口 `A2C_TRACK_NODES=节点名,另一节点名 "$TOOLS/replay" work 96 0 70 60`。节点名须唯一。给每帧写入一行含 `t`、`x`、`y` 的 JSON，事件是原生信号字符串数组。重绘时从输出的 `nodes` 读取节点原点位置，前两项是绝对 DIP。对齐时间，减去角色中心后比较局部运动。测脚底滑动时保留绝对屏幕坐标。

这个接口和 `--json` 的输入输出不同。输入需要自行补帧，输出每行描述后须读完 `wav` 指定的字节，再读取像素或下一行。上例设像素边长为 0，省去像素数据。参照目标版本的 `desktop/examples/replay.rs`，不要直接按文本逐行读取带声音的输出。

## 运行、定位与交付

~~~sh
"$TOOLS/work" inspect work --size 96 > review/effective.json
"$TOOLS/work" check work --strict
"$TOOLS/replay" --json work checks/hit.jsonl --size 96 --fps 60 --seed 9 --volume 70 \
  --frames review/keyframes --side 256 > review/hit.jsonl
python3 "$SKILL/scripts/finish.py" work delivery/MyWork.zip --tools "$TOOLS" \
  --case checks/hit.jsonl --case checks/miss.jsonl --absent checks/miss.jsonl notice
python3 "$SKILL/scripts/preview.py" delivery/MyWork.zip checks/hit.jsonl \
  review/replay.mp4 --tools "$TOOLS" --fps 60
~~~

- `finish.py` 要求每份用例含行为断言。检查源目录，回放全部输入，暂存 ZIP 严格检查，逐一在 ZIP 上复跑，比较含中间帧在内的整段回放记录，最后写入新目标并打印 SHA-256。已有输出不会被替换。两份结果相同只说明打包前后一致，玩法是否正确还要靠预先写下的预期和画面核对。
- `expect` 只在对应输入时刻断言。要排除中途短暂误播，可追加 `--absent 用例路径 片段名`，逐帧检查该用例的基础动作和全部叠加层。用例也要在 `--case` 中列出，名称取自 `work inspect` 的 `clips[].name`。把不该触发的整个时间窗录进去，包含可能延迟的反应。需要检查部分时段、声音或状态时，另看 `replay --json 作品 轨迹 --all` 在相关时间段的结果。
- 要求不改模型字节时，给 `finish.py` 追加 `--same-model original/input.zip` 或 `--same-model original/model.glb`。同时核对工作副本和成品 ZIP 的 GLB。新增外部媒体打包时会嵌入模型，若与保留要求冲突要说明。这个开关不检查其他清单项，另做结构化差异对比和旧功能回归。
- 对有明确改动范围的任务，可另加 `--changes original/input.zip /events/leftClick /events/rightDoubleClick /clipOptions/notice/hint`。这要求删除旧入口、新增入口和更新提示这三处都发生变化，不能多也不能少。也可用原清单 JSON 代替 ZIP，省略全部路径表示清单结构和值都不改。路径按 JSON Pointer 书写，数组下标从 0 起，键名中的 `~`、`/` 写为 `~0`、`~1`。新增或删除整个对象时填写该对象路径，修改已有对象时填写变动的叶子。此检查只核对变化位置，仍须核对新值和面向玩家的文字是否真的正确。
- 若失败，先保留失败轨迹与实际结果。预期不符时可在诊断副本暂去 `expect` 查 `decisions`，修正后重跑原断言。不要通过放宽预期掩盖问题。
- 默认回放只输出输入行，`--all` 还输出中间帧。局部点击和手势按真实尺寸重算轨迹，针对相关场景测 72、96、260 DIP 和 30、60、120 FPS。对随机行为用不同非零种子重现分支。输入时刻影响帧边界，尽量在稳定区间断言，再单独检查临界值。
- [互动小样](../scripts/preview.py) 生成带指针标记的无声软件回放，紫点是输入位置，圆环是按下提示。含按键的轨迹会显示 L、M、R 三个指示，分别是左、中、右键，实心表示按住，短暂描边表示刚刚按过。可用 `--no-buttons` 隐藏。它使用实际角色姿势、位置和道具，镜头自动适配轨迹。做演示时用几秒连续输入，按帧提供平滑的坐标，稀疏坐标会跳变。临时帧会占磁盘，长时间待机用普通回放做逻辑验收。需要听音效时复查导出的 WAV 或实际桌面。演示若要体现声音，将回放导出的实际 WAV 按对应时间混入视频并检查同步，勿把无声预览当成音效验收。
- 打开样片检查中间帧和动作衔接，再核对终包。桌面可用时在临时作品库检查实际大小、跟随手感、点击穿透、系统信号和道具。只有离线回放时明确范围，不能宣称已经在 Windows 或 macOS 真机验收。
- 按用户要求交付。需要完整作品时交付可直接导入的 ZIP，演示和可编辑源文件单独提供。源工程按需保留贴图、建模脚本、绑定与动作、清单、创作记录、测试输入和重建说明。不要把草稿、缓存、无关素材、机器路径或临时日志装进作品。附简短玩法说明，有未满足项直说。
