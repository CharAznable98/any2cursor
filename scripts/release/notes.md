一款适用于 Windows 和 macOS 的 3D 桌面鼠标桌宠工具。

Any2Cursor 封装了鼠标追踪、事件识别、实时渲染和动画控制等底层能力，支持不同造型、不同骨骼结构的 3D 模型。

在应用里导入、切换和预览作品，调整显示大小、音量和帧率。想制作自己的桌宠，可以在 [manifest.json](https://github.com/{{repository}}/blob/{{tag}}/desktop/README.md#导入自己的模型) 里设置跟随方式、点击区域、动画和音效。

**从旧版升级**　作品库和播放偏好会保留。应用里不再提供互动编辑器。以前在应用里改过互动，可以按[使用指南](https://github.com/{{repository}}/blob/{{tag}}/desktop/README.md#我的作品存在哪里)取出原配置，修改后重新导入。

## 先下载应用

| 电脑 | 选择一个应用包 |
| --- | --- |
| Windows 10 / 11 | [Intel 或 AMD（x64）](https://github.com/{{repository}}/releases/download/{{tag}}/Any2Cursor-Windows-x64.exe) · [ARM64](https://github.com/{{repository}}/releases/download/{{tag}}/Any2Cursor-Windows-arm64.exe) |
| macOS 13 及以上 | [Apple 芯片](https://github.com/{{repository}}/releases/download/{{tag}}/Any2Cursor-macOS-arm64.dmg) · [Intel](https://github.com/{{repository}}/releases/download/{{tag}}/Any2Cursor-macOS-x64.dmg) |

Windows 下载单个 EXE，Mac 下载对应芯片的 DMG。每个应用都小于 5 MB。

**签名提示**　Windows 应用没有发布者签名，SmartScreen 可能显示警告。Mac 应用采用临时签名，未经 Apple 公证，Gatekeeper 可能阻止启动。请保留系统安全保护。

## 选择作品

应用和作品分开下载。已有作品 ZIP 或配套的 GLB 模型和配置文件时，可以直接导入。想体验新动作，请下载并导入新版作品包。

- [琴音努努](https://github.com/{{repository}}/releases/download/{{tag}}/Kotone-Nunu-Cursor.zip)　快速折返时会回头，追急了会向前扑倒。在角色外按左键或右键出拳，按中键招手。点她摸头，点黄衫抱币。松开按键，在 2.4 秒内沿同一方向绕她两圈，她会转晕。
- [黑猫 Midnight](https://github.com/{{repository}}/releases/download/{{tag}}/Midnight-Cursor.zip)　左右键抬爪，滚动滚轮翻跟头，调节系统音量会冒出叫声气泡。放下鼠标和键盘十几秒，它可能会挑一件玩具。想和它一起玩，从托盘或菜单栏选「扔出或收起毛线球」，左键拖动后松手就能把球甩出去。

黑猫的角色与原始动作来自 [Cat Cursor](https://github.com/brocketdesign/cat-cursor)。

## 开始使用

1. Windows 直接双击下载的 `.exe`。Mac 双击 `.dmg`，把 Any2Cursor 拖到「应用程序」，再从那里打开。
2. 把作品 ZIP 拖进面板，或点「导入作品」选中它，无需解压作品。把鼠标移到面板外即可看到角色。
3. 关掉面板后角色会继续运行。按 Ctrl + Alt + Shift + A（Mac 用 Control + Option + Shift + A）可暂停或继续。可以从系统托盘或菜单栏退出。

点击会穿过角色，下方窗口也会收到操作。想先试试动作，点「怎么玩」进入预览。作品默认静音，在「播放设置」里调高音量就能听到音效。

[使用指南](https://github.com/{{repository}}/blob/{{tag}}/desktop/README.md) · [文件校验和](https://github.com/{{repository}}/releases/download/{{tag}}/SHA256SUMS.txt)
