# Any2Cursor

一款适用于 Windows 和 macOS 的 3D 桌面鼠标桌宠工具。

Any2Cursor 封装了鼠标追踪、事件识别、实时渲染和动画控制等底层能力，支持不同造型、不同骨骼结构的 3D 模型。

你可以使用现成的作品，也可以亲手制作模型和动画，赋予它独特的互动方式，打造属于自己的鼠标桌宠。

[![琴音努努追着指针跑，停下来让你摸头，再挥手打招呼](media/companions.gif)](media/any2cursor.mp4?raw=true)

**[看 26 秒动作演示](media/any2cursor.mp4?raw=true)** · [使用指南](desktop/README.md) · [和 Agent 一起做桌宠](#和-agent-一起做桌宠) · [历史版本](https://github.com/CharAznable98/any2cursor/releases)

## 下载

先选一个应用，再下载喜欢的角色。每个应用都小于 5 MB，两个系统共用同一份角色作品包。

- **Windows 10 / 11**　[Intel 或 AMD · x64](https://github.com/CharAznable98/any2cursor/releases/latest/download/Any2Cursor-Windows-x64.exe)　｜　[ARM64](https://github.com/CharAznable98/any2cursor/releases/latest/download/Any2Cursor-Windows-arm64.exe)
- **macOS 13 及以上**　[Apple 芯片](https://github.com/CharAznable98/any2cursor/releases/latest/download/Any2Cursor-macOS-arm64.dmg)　｜　[Intel](https://github.com/CharAznable98/any2cursor/releases/latest/download/Any2Cursor-macOS-x64.dmg)
- **角色作品包**　[琴音努努 · Kotone Nunu](https://github.com/CharAznable98/any2cursor/releases/latest/download/Kotone-Nunu-Cursor.zip)　｜　[黑猫 · Midnight](https://github.com/CharAznable98/any2cursor/releases/latest/download/Midnight-Cursor.zip)

**Windows** 直接打开下载的 `.exe`。**Mac** 打开 `.dmg`，把 Any2Cursor 拖到「应用程序」，再从那里打开。

把角色 ZIP **直接拖进窗口，无需解压**。鼠标移到窗口外，角色就会跟上来。再导入一个角色，就能在「作品库」里切换。

<details>
<summary>首次打开时遇到系统安全提示？</summary>

Windows 应用没有发布者签名，Mac 应用采用临时签名，未经 Apple 公证。请先确认文件来自本仓库的[正式发布页](https://github.com/CharAznable98/any2cursor/releases/latest)。

- 在 Windows 上，SmartScreen 可能会提示「Windows 已保护你的电脑」。确认信任后，点「更多信息」查看「仍要运行」选项。
- 在 Mac 上，尝试打开一次后，到「系统设置 → 隐私与安全性」，找到 Any2Cursor 的提示。确认信任后，点「仍要打开」。

</details>

## 试试这些动作

![琴音努努会眯眼、抱币、招手和转晕，黑猫会抬爪、扑抓、眯眼和翻倒](media/interactions.webp)

**琴音努努**　点她的头，她会眯眼笑。点黄色上衣，她会抱起布币。在她身旁点左键出左拳，按右键出右拳，按下滚轮招手。想把她转晕，松开按键，在 2.4 秒内沿同一方向绕她两圈。

**黑猫 Midnight**　按左键或右键抬起对应的爪子，按中键伸出双爪。滚动滚轮会翻跟头，轻轻晃动鼠标会打呼噜，快速来回晃会转晕。放下鼠标和键盘一会儿，看看它会挑哪件玩具。

**点击会穿过角色，下面的窗口也会收到操作。** 点「怎么玩」，可以在预览区试试鼠标操作，也可以选一个动作单独试播。

## 暂停和退出

按 **Ctrl + Alt + Shift + A** 暂停或继续。Mac 用 **Control + Option + Shift + A**。

关掉面板后，角色会留在桌面。要重新打开面板或退出应用，点 Windows 系统托盘或 Mac 菜单栏里的 Any2Cursor 图标。

## 和 Agent 一起做桌宠

有一个点子就能开始。你也可以发参考图、3D 模型或已有的作品 ZIP。Agent 会先和你商量想看到的效果，沿用满意的部分，补齐造型、动画和互动，再回放检查，打包成能直接导入的作品。

**安装到当前项目**　把这段话发给 Codex 或其他支持 Agent Skills 的助手。

```text
请按这份 README 中「给 Agent 的安装说明」，把 any2cursor-creator 安装到当前项目并确认可以调用。
https://raw.githubusercontent.com/CharAznable98/any2cursor/main/README.md
```

<details>
<summary>给 Agent 的安装说明</summary>

1. 下载同一正式版的 [Any2Cursor-Creator.zip](https://github.com/CharAznable98/any2cursor/releases/latest/download/Any2Cursor-Creator.zip) 和 [SHA256SUMS.txt](https://github.com/CharAznable98/any2cursor/releases/latest/download/SHA256SUMS.txt)。核对 ZIP 的 SHA-256，匹配后解压到临时目录。已有可信的源码副本时，也可直接使用 [skills/any2cursor-creator](skills/any2cursor-creator/)。
2. 将整个 `any2cursor-creator` 文件夹复制到项目根目录下的 Skill 目录。Codex 用 `.agents/skills/`，Claude Code 用 `.claude/skills/`。目录已存在时先比对，相同则复用，有本地改动时保留并告知用户。
3. 以 Codex 为例，检查 `.agents/skills/any2cursor-creator/SKILL.md`，同级应有 `agents/`、`references/` 和 `scripts/`。在助手的 Skill 列表中确认 `any2cursor-creator` 可用。若需要重新加载，提示用户在当前项目新开会话。安装 Skill 无需安装建模或构建工具。

</details>

**开始创作**　在同一个项目里，试着这样对 Codex 说。

```text
$any2cursor-creator 我想做一颗胆小的小行星，身边有一圈碎石。
先和我讨论它受惊时会怎么动，等我确认后再做。
```

选好方向后，可以接着说「让碎石挡住脸，留条缝偷看。按中键才触发，鼠标经过时别吓到它。先给我看段小样」。满意后让 Agent 打包，把**作品 ZIP** 直接拖进 Any2Cursor。Skill 装在助手里，无需导入播放器。

## 换成自己的角色

将带动画的 `model.glb` 和 `manifest.json` 放在同一目录，点「导入作品」选择这份配置文件。角色如何移动、点击哪里会有反应、触发哪段动画，都由作品的配置文件决定。修改配置后重新导入即可。

[准备自己的作品](desktop/README.md#导入自己的模型) · [播放偏好](desktop/README.md#播放偏好) · [琴音努努的全部玩法](art/nunu/README.md)

<details>
<summary>发版规范</summary>

正式版从 `1.0.0` 开始，按 `1.0.1`、`1.0.2` 依次递增。应用版本号和 Git 标签一致，只用三段数字。

PR 合入 `main` 后，维护者在 [GitHub Actions](https://github.com/CharAznable98/any2cursor/actions/workflows/release.yml) 启动发布。工作流自动计算版本并创建标签。同一提交重跑时沿用原版本，跳过已公开的版本。历史版本保留，上方下载链接始终指向最新正式版。

</details>

## 许可与致谢

Any2Cursor 软件采用 [EESPL 2.0](LICENSE)。琴音努努的造型参考了毛绒娃娃和ひかく（@Hikaku_illust）的《努努图鉴》。[黑猫 Midnight](examples/midnight/README.md) 的角色与原始动作来自 [Cat Cursor](https://github.com/brocketdesign/cat-cursor)。角色素材的权利归各自权利人所有。
