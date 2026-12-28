# 08　独立分发与作品加载

[下载应用和示例](https://github.com/CharAznable98/any2cursor/releases) · [使用指南](../desktop/README.md) · [构建说明](../BUILD.md)

## 下载与体积

每个平台只需安装一次主程序。作品 ZIP 可以在 Windows 和 Mac 之间直接互换。更新应用前退出程序，替换 `.exe` 或整个 `.app`。已导入的作品与用户偏好在应用目录之外。

| 交付物 | 内容 | 适用范围 |
| --- | --- | --- |
| `Any2Cursor-Windows-{x64,arm64}.exe` | 单个程序，内含鼠标进程入口和许可 | Windows 10 / 11 |
| `Any2Cursor-macOS-{arm64,x64}.dmg` | 未压缩的只读镜像，含临时签名的 `.app` 和「应用程序」快捷方式 | macOS 13+ |
| `Kotone-Nunu-Cursor.zip` 等作品 | 根目录的 `model.glb` 和 `manifest.json` | 两个系统通用，可独立更新 |
| `Any2Cursor-Core-Source.zip` | 桌面程序、原生适配层、编辑器、标准、测试和打包工具 | 可独立构建，未附模型或网页编辑器 |
| `works/` | 作品副本、索引和本地偏好 | 不随导出的作品分发 |

Windows EXE、macOS DMG 和镜像内的 `.app`各自不超过 **5,000,000 字节**。Windows 通过当前程序的绝对路径启动独立的鼠标进程，重命名程序后仍可运行。macOS 对应用及资源进行本地签名。

[构建](../desktop/build/package.mjs)只复制指定文件。[复核](../desktop/build/verify.mjs)逐个对比镜像内的文件和签名后的原件，检查格式、架构、签名页与体积，防止意外带入浏览器引擎、作品或旧产物。Windows 包无发布者签名，Mac 包未经公证。构建完整性不能替代发布者身份验证。

## 加载路径

1. 用户把 ZIP 拖进应用，或选择 GLB，可同时选择 JSON。选择器、拖入和命令行共用 [Rust 导入器](../desktop/src/library.rs)。仅提供 GLB 时，以首个有效片段生成待机设置并进入编辑器。
2. [ZIP 读取器](../desktop/src/archive.rs)只允许根目录下两个固定名称，检查中央目录、本地头、重复项、压缩方法、字节数和 CRC。读取时限制解压后长度，条目名不参与拼接磁盘路径。ZIP 上限 33 MiB，模型 32 MiB，清单 64 KiB。
3. [GLB 解析器](../desktop/src/model.rs)检查容器、场景结构、缓冲区、动画通道、蒙皮、形态和图像预算。模型必须自包含，拒绝外部 URI 和扩展。[清单校验](../desktop/src/manifest.rs)读取内置的 [JSON Schema](../spec/manifest.schema.json)，之后检查片段与骨骼引用，编译状态、条件和受限表达式。
4. 新作品通过校验并保存成功后才替换当前作品。旧作品的动画、音效和设备缓存在切换时失效。导出只包含作品数据，不写入系统指针偏好、登录项、应用名单或文件路径。

## 首次打开

主程序与作品独立发布。应用首次启动时显示导入页，接受本地 ZIP、GLB 或 GLB 与 JSON 的组合。加载成功后，应用将作品保存在用户目录中。以后启动会恢复上次选择，无需重新导入。主程序不下载模型或清单。

## 作品库与迁移

```text
works/
  desktop.json                 本机偏好、当前条目标识与作品索引
  models/<sha256>.glb          模型内容
  manifests/<sha256>.json      清单内容
```

- 每个条目使用本机 UUID。导入时先匹配模型和标准化后的清单摘要。旧版使用的 JSON 字段顺序可能不同，因此再次导入同一文件时，也检查模型和原始清单的摘要。匹配成功后复用原条目。编辑过的方案不再匹配原始文件摘要，同名作品也不会相互覆盖。
- 面板设置和互动编辑在点击「应用到桌面」后更新当前条目。另行打开文件按导入处理。作品库不是每次编辑的版本历史，重要修改前可先导出原作品。
- 当原作品被本地修改，再导入原始 ZIP 时会重新得到原始方案，修改后的条目还在。多个方案共用模型，删除前需要确认。移除当前条目会立即停止相应显示与监听。
- 模型和清单先写入临时文件，再重命名。最后一次 `desktop.json` 的原子替换同时提交偏好、索引和当前选择。只在提交后回收旧索引不再引用的资源。异常断电可能留下未被引用的资源文件，不影响旧索引引用的数据。
- 兼容旧的 `{model, json, prefs}`。启动读取时不改写原文件，第一次成功保存后迁入作品库。旧安装若从未将内置样例写入用户目录，请导入一次独立作品。程序不会猜测或替换旧模型。需要降回老程序时，请先备份整个 `works/`，老程序不认识新的多作品索引。
- 当前资源损坏时，其他可读条目可以继续使用。若索引本身无法解析，在成功导入替代作品之前会将原索引复制到 `desktop-backup-<uuid>.json`。这是一份故障备份，不能替代日常导出。
- 通常所在目录为 Windows 的 `%APPDATA%\Any2Cursor\works` 与 macOS 的 `~/Library/Application Support/Any2Cursor/works`。


## 独立构建和发布

在 `desktop/` 执行 `npm ci --ignore-scripts` 和 `npm run source` 可导出独立主工程。按[构建说明](../BUILD.md)准备 Rust 目标与平台工具链。单独制作作品时，在 `desktop/` 执行下列命令，或在控制面板选择「导出作品 → 作品 ZIP」。

```sh
npm run work -- pack ../examples/nunu-desktop release/Kotone-Nunu-Cursor.zip
npm run work -- check release/Kotone-Nunu-Cursor.zip
```

可将示例目录替换成自己的作品目录。打包命令只取模型和清单，写入后重读并核对内容。完整仓库的发行工作流单独生成四个应用包、三个作品包和校验和。
