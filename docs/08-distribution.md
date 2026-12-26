# 08　独立分发与作品加载

[安装使用](../desktop/README.md) · [构建命令](../BUILD.md) · [桌面架构](07-desktop.md) · [作品标准](03-packages.md)

## 下载与体积

用户只需一个对应系统和处理器的应用包，再按喜好选择作品。解压应用，保留作品 ZIP，直接拖到面板或点击「导入作品」。更新应用时先从托盘或菜单栏退出，再替换整个应用目录。无需改动作品库或修改应用内的文件。

| 交付物 | 内容 | 适用范围 |
|---|---|---|
| `Any2Cursor-Windows-{x64,arm64}.zip` | Win32 主程序、鼠标助手、WebView2 加载器、本地界面与许可 | 需要系统安装 Microsoft Edge WebView2 运行时 |
| `Any2Cursor-macOS-{arm64,x64}.zip` | 带本地临时签名的 AppKit 应用、界面和许可 | 使用系统 WebKit |
| `Kotone-Nunu-Cursor.zip` 等作品 | 根目录下的 `model.glb` 和 `manifest.json` | 两个系统通用，各自独立更新 |
| `Any2Cursor-Core-Source.zip` | 主工程源码、标准、文档与工具 | 按需本地生成，无需模型即可构建 |
| `works/` | 索引、作品副本、大小、帧率、屏幕、暂停和光标偏好 | 用户目录，只在本机保存 |

每个应用包有两道相同的硬上限。ZIP 文件最多 **5,000,000 字节**，解压后的所有普通文件合计也最多 **5,000,000 字节**。包含加载器、输入助手、图标、签名和许可。作品、用户数据、操作系统组件和运行时生成的缓存不计入交付包。这个数值不代表内存占用。

[打包脚本](../desktop/build/package.mjs)仅复制指定文件。[校验脚本](../desktop/build/verify.mjs)检查架构、PE 或 Mach-O、Mac 签名页和资源封印、Windows 资源摘要、WebView2 加载器摘要、界面引用、ZIP 内容和解压总量。超出[体积上限](../desktop/build/budget.mjs)会中断构建。发布资产核对还会再次检查应用 ZIP 大小。Windows 在启动前按内置摘要检查本地页面、鼠标助手和加载器，混用不同版本的文件可能导致启动失败。Windows 应用没有发布者签名，Mac 应用未经 Apple 公证。

## 加载路径

1. [读入选择](../review/files.mjs)支持一个 ZIP，或一个 GLB 和可选的 JSON。裸 GLB 使用第一段动画作为待机并打开编辑器。ZIP 不加密，不允许路径、链接、额外文件或重复项。
2. [归档适配器](../desktop/src/archive.mjs)在内存中检查条目、实际解压长度及 CRC，不将压缩包路径传给文件系统。ZIP 上限 33 MiB、GLB 上限 32 MiB、清单上限 64 KiB。
3. 桌面校验与作品 CLI 共用模型预算、glTF 检查、规则编译和片段引用检查。新作品在[角色视图](../desktop/ui/overlay.mjs)准备好后才提交。暂停时只保存通过校验的作品，恢复时再解码绘制。
4. [本地作品库](../desktop/src/library.mjs)按内容摘要复用模型，同时保留独立的互动清单。当前索引在所有资源写入成功后提交。重启重新校验本机副本，不依赖原始 ZIP 所在路径。
5. 升级不改写已有作品的互动。琴音努努使用 10 个片段、6 个预设事件和 5 条规则。新包使用 `clearance`、`stride` 和追赶指标，旧主程序无法解释这些字段。请先更新主程序，再导入配套作品。

## 作品库与迁移

```text
works/
  desktop.json                 本机偏好、当前条目标识与作品索引
  models/<sha256>.glb          模型内容
  manifests/<sha256>.json      清单内容
```

- 每个条目使用本机 UUID。模型摘要与标准序列化后清单的摘要都相同时，重复导入会复用已有条目。相同标题不会触发覆盖。清单的键顺序有变化时，摘要也可能变化。
- 在面板调整位置或对当前作品点「应用到桌面」会更新该条目。编辑器另行打开文件后再应用会按导入处理。作品库不是每次编辑的版本历史，重要修改前可先导出原作品。
- 当原作品被本地修改，再导入原始 ZIP 时会重新得到原始方案，修改后的条目还在。多个方案共用模型，删除前需要确认。移除当前条目会立即停止相应显示与监听。
- 模型和清单先写入临时文件，再重命名。最后一次 `desktop.json` 的原子替换同时提交偏好、索引和当前选择。只在提交后回收旧索引不再引用的资源。异常断电可能留下未被引用的资源文件，不影响旧索引引用的数据。
- 兼容旧的 `{model, json, prefs}`。启动读取时不改写原文件，第一次成功保存后迁入作品库。旧安装若从未将内置样例写入用户目录，请导入一次独立作品。程序不会猜测或替换旧模型。需要降回老程序时，请先备份整个 `works/`，老程序不认识新的多作品索引。
- 当前资源损坏时，其他可读条目可以继续使用。若索引本身无法解析，在成功导入替代作品之前会将原索引复制到 `desktop-backup-<uuid>.json`。这是一份故障备份，不能替代日常导出。
- 通常所在目录为 Windows 的 `%APPDATA%\Any2Cursor\works` 与 macOS 的 `~/Library/Application Support/Any2Cursor/works`。

## 独立构建和发布

在 `review/` 和 `desktop/` 分别运行 `npm ci --ignore-scripts`。在 `desktop/` 中运行 `npm run source` 生成独立源码 ZIP，或按[构建说明](../BUILD.md)使用 `npm run package -- --all` 和 `npm run verify -- --all` 构建四个应用包。主程序不扫描示例目录。

作者可通过控制面板「导出作品」分享，或在 `desktop/` 用以下命令独立制作作品。该操作不需要编译平台窗口。

```sh
npm run work -- pack ../examples/nunu-desktop release/Kotone-Nunu-Cursor.zip
npm run work -- check release/Kotone-Nunu-Cursor.zip
```

没有示例目录时，用自己的素材目录替换第一个路径。打包只取两个固定名称的文件，重读验证模型与清单，再打印 SHA-256。
