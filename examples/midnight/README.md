# Midnight

[下载黑猫作品包](https://github.com/CharAznable98/any2cursor/releases/latest/download/Midnight-Cursor.zip) · [使用指南](../../desktop/README.md)

把下载的 ZIP 拖进 Any2Cursor，移动鼠标就能带着黑猫跑。左键和右键分别抬起左爪、右爪，按中键举起双爪。滚动滚轮会翻滚，轻轻晃动鼠标会打呼噜，快速来回晃会转晕。

试试调节电脑音量，叫声气泡会跟着变化。想听见声音，记得在播放设置里调高作品音量。

放下鼠标和键盘十几秒，看看它挑了哪件玩具。也可以从系统托盘或菜单栏选择「扔出或收起毛线球」，用左键把球甩出去，右键点球收起。

### 换一种玩法

在 [manifest.json](manifest.json) 中找到「玩玩具」规则。将该规则的 `clip` 改为 `playFish`，删去同一条规则中的 `choices`，黑猫每次就只玩小鱼。要恢复随机选择，将另外三段动画的名字放回 `choices` 即可。修改后重新导入作品。

黑猫的角色设计和原始动作来自 [brocketdesign 的 Cat Cursor](https://github.com/brocketdesign/cat-cursor/tree/320436985a25f86e9e4518ab54f4dce4d7f83117)。本作品将其转换为 GLB 和 Any2Cursor 的互动配置。原角色与动作的权利归原作者所有，项目的软件许可不授予这些素材的再分发权。
