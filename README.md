# Any2Cursor

给 Windows 和 macOS 桌面添一个会跟着鼠标散步、跑步的 3D 小伙伴。你可以让它在屏幕一角陪你，也可以换上自己的模型，决定点击、滚动和绕圈时它会做什么。

![琴音努努追着鼠标跑，向前扑倒后爬起来，挥手打招呼，最后被摸了摸头](docs/chase.gif)

## 下载

**[下载最新正式版](https://github.com/CharAznable98/any2cursor/releases/latest)** · [历史版本](https://github.com/CharAznable98/any2cursor/releases)

先选与你的电脑匹配的**应用包**，再下载一个喜欢的**作品 ZIP**。已有作品或带动画的 GLB 模型时，只需下载应用。每个应用包下载、解压后都不超过 5 MB，作品可以在 Windows 和 Mac 上共用。

应用可直接运行，无需另装浏览器组件。升级时，先退出旧应用再替换应用文件，作品库和设置会保留。

| 你的电脑 | 应用包 |
| --- | --- |
| Windows 10 / 11，Intel 或 AMD 处理器 | [Windows x64](https://github.com/CharAznable98/any2cursor/releases/latest/download/Any2Cursor-Windows-x64.zip) |
| Windows 10 / 11，ARM 处理器 | [Windows ARM64](https://github.com/CharAznable98/any2cursor/releases/latest/download/Any2Cursor-Windows-arm64.zip) |
| macOS 13 及以上，Apple 芯片 | [Mac · Apple 芯片](https://github.com/CharAznable98/any2cursor/releases/latest/download/Any2Cursor-macOS-arm64.zip) |
| macOS 13 及以上，Intel 处理器 | [Mac · Intel](https://github.com/CharAznable98/any2cursor/releases/latest/download/Any2Cursor-macOS-x64.zip) |

- **[琴音努努](https://github.com/CharAznable98/any2cursor/releases/latest/download/Kotone-Nunu-Cursor.zip)**会追着鼠标跑，追急了还会摔跤。
- **[味噌](https://github.com/CharAznable98/any2cursor/releases/latest/download/Miso-Cursor.zip)**会跟着鼠标走，按左键时会抬爪。
- **[胡椒](https://github.com/CharAznable98/any2cursor/releases/latest/download/Pepper-Cursor.zip)**喜欢待在固定位置，试试让鼠标围着它转两圈。

Windows 应用没有发布者签名，Mac 应用使用临时签名且未经 Apple 公证。SmartScreen 或 Gatekeeper 可能阻止启动。

## 让角色出现在桌面上

1. **解压应用包。** Windows 完整解压后运行 `Any2Cursor.exe`。Mac 把 `Any2Cursor.app` 拖到「应用程序」后打开。
2. 把作品 ZIP 拖进面板，或点「导入作品」选择文件。作品 ZIP 无需解压。
3. 点「怎么玩」，选一个动作试播，再把鼠标移到面板外。关掉面板后角色会继续陪你。在 Windows 系统托盘或 Mac 菜单栏可以重新打开面板或退出。

![控制面板中可预览角色动作，调整移动方式、角色大小、跟随速度和停留距离](docs/desktop.png)

## 和琴音努努玩

**点击会穿过桌面角色，下方窗口也会收到操作。** 建议先在「怎么玩」里试播，或在「编辑互动」的预览区试试。

| 鼠标操作 | 琴音努努的反应 |
| --- | --- |
| 缓慢移动、加速、突然折返 | 小步走、跑起来、回头再追 |
| 左键点她的头或身体 | 留在原地让你摸头，鼠标移远后重新跟上 |
| 左键点胸前的黄色上衣 | 抱起布币 |
| 左键点角色外 | 出左拳 |
| 按右键 | 出右拳 |
| 按一下滚轮（中键） | 挥手打招呼，跑动中也能招手或出拳 |
| 松开按键，2.4 秒内同向围着她转两圈 | 转晕 |

放下鼠标约 6.5 秒，她会偷偷擦布币。这时把指针凑近，她会把布币藏起来。继续让她独处，她还会伸懒腰、打盹。

快速折返时，留意她的转头和发辫。想改变她追上来的速度和停下时的惯性，可以在「编辑互动 → 动态」中调整。已安装旧版作品时，导入新版琴音努努 ZIP 即可使用新动作。

调大琴音努努时，她会自动停得远一点，给指针留出位置。可以在「跟随」里调整「最小停距」。

如果她总追着鼠标跑，让你绕不成圈，可以先把「移动方式」改成「固定」。

## 工作时让她让一让

按 **Ctrl + Alt + Shift + A**（Mac 用 **Control + Option + Shift + A**）可随时暂停或继续。暂停时会恢复系统指针。

在「日常偏好」里，可以调整打字时淡出、使用菜单时缩小、全屏自动暂停和指定应用暂停。想听她的音效，把默认静音的「音效音量」调高即可。

## 换角色或做自己的作品

在「作品库」里可以随时切换角色。作品和设置保存在本机，下次打开会恢复上次的选择。

想用自己的角色，点「导入作品」选择带动画的 `.glb` 文件。在「编辑互动」里选择待机动画，用「快捷绑定」选好走跑、点击和空闲动作。点「添加到当前作品」，预览满意后点「应用到桌面」。想分享给朋友，点「导出作品 → 作品 ZIP」。

[使用指南](desktop/README.md) · [制作作品](docs/03-packages.md) · [自定义互动](docs/06-rules.md) · [调整跟随和骨骼回弹](docs/09-motion.md)

## 发版规范

- 正式版从 `1.0.0` 开始，之后依次为 `1.0.1`、`1.0.2`。应用版本号和 Git 标签完全一致，只用三段数字。
- 以合入 `main` 的 PR 为发版单位。合并后，维护者在 [GitHub Actions](https://github.com/CharAznable98/any2cursor/actions/workflows/release.yml) 启动发布，系统按已有版本递增末位，无需手动打标签。
- 同一提交重跑沿用原版本，已发布的文件不会被覆盖。每版单独保留，下载区的链接始终指向最新正式版。

## 许可

Any2Cursor 软件采用 [EESPL 2.0](LICENSE)。第三方组件和角色素材的权利归各自权利人所有。
