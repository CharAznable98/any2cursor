# 琴音努努制作说明

~~~bash
cd review
npm ci
node build.mjs --nunu
~~~

生成的编辑器位于 `review/dist/Any2Cursor-Kotone-Nunu.html`。此页面打开时显示琴音努努，也可切换到黑猫 Midnight。

## 模型结构

| 可调整的部分 | 位置 |
|---|---|
| 面部轮廓、腮红、刘海缺口、双辫、衣服裁片和布币 | nunu.py |
| 参数曲面、布片厚度、圆角、滚边、绣线与缝线 | sewing.py |
| 短绒、针织和格纹纹理 | cloth.mjs |
| 24 个关节、三段式辫子权重、表情切换和十七段动作 | tailoring.py |
| 桌面小模型的裁片采样间距与材质合批 | compact.py |
| 接缝阴影、法线贴图切线、轮廓茸毛与单文件 glTF 写入 | occlude.cpp、pack.py |
| Blender 灯光、摄影棚、木板与几何节点毛发 | studio.py、table.py、groom.py |
| 离线查看、事件触发、转台录像 | viewer.html、viewer.css、viewer.mjs、bundle.mjs、film.py |

裁片坐标的单位为 0.4 毫米，X 向画面右侧，Y 从发顶向下，Z 朝向观众。导出后转为以米计的 glTF 坐标，原点落在脚底，Y 向上。每块裁片都有真实厚度或表面曲率。绣眼和嘴角沿脸部曲面布置，表情由关节控制备用绣片的显隐。角色与事件的对应关系只在作品清单里设置。

| 模型 | 顶点 | 三角面 | 网格 | 材质贴图 |
|---|---:|---:|---:|---:|
| 精细 GLB | 205,091 | 277,097 | 46 | 5 张 512 × 512 |
| 桌面 GLB | 28,408 | 49,718 | 7 | 5 张 256 × 256 |

精细模型按裁片拆开并有稀疏的三角形绒毛。走路和跑步都从同一侧脚掌落地开始，按支撑期的位移制作。校验脚本会把支撑脚投影到侧向跟随的运动方向，检查地面漂移。

桌面模型沿裁片网格重新采样，保留袖口、外套色带的边界和眼部刺绣的轮廓，合并同材质部分。两份模型都保留了骨骼、动作、UV、顶点色与法线。Blender 在独立的曲线对象上生成高密度绒毛，模型修改器可单独调整毛长、半径和密度。

## 从裁片重新生成

直接看成品无需安装构建工具。下面的命令在 Linux 上使用 Python 3.12、NumPy 2.3.5、SciPy 1.17.0、Matplotlib 3.10.8、C++17、Node.js 24、Blender 4.3.2 验证。要重建浏览器预览，请先在 review 中安装锁文件里的依赖。录制与浏览器测试另外使用 Python Playwright、Chromium 和带 libx264 的 FFmpeg。可用 CHROMIUM、BLENDER 和 THREADS 环境变量指定可执行文件或线程数。

在 art/nunu 中执行，生成模型会更新 `examples/nunu-desktop/model.glb`。两种精度共用该目录下的清单。精细模型写入 `build/detail/`，Blender 工程和预览也只在本地生成。

~~~bash
bash make.sh models
bash make.sh blend
bash make.sh preview
bash make.sh verify
bash make.sh pictures
bash make.sh movie
~~~

- **models** 生成织物贴图，烘焙短距离遮挡，生成桌面版和精细版。build/tailor.glb 供 Blender 读取。
- **blend** 转换坐标、设置动画与摄影棚，保存并重新打开 build/Kotone-Nunu.blend。
- **preview** 用 Khronos 校验器及项目清单校验器检查两个模型，生成 build/Kotone-Nunu.html 与预装作品的编辑器。
- **verify** 检查表情交接和动画循环，复查 Blender 贴图与动作，再用 Chromium 测试触发、下载和手机尺寸布局。
- **pictures** 生成木桌俯拍、三视图与抱币效果图。按需降低 SPP 或分辨率可缩短本地试渲染时间。
- **movie** 从精细 GLB 逐帧录制约 23 秒的无声转台视频。开头先出左拳和右拳，再播放跑步、摔倒、招手、摸头、抱币与转晕，末尾截取打盹动作后回到待机。

两只拳头各有独立控制骨 `Mitt.L` 和 `Mitt.R`，分别跟随左右袖子。原来的 22 个关节保留原有顺序。每次出拳持续 0.6 秒。在 30 fps 的第 0–18 帧内，先收手下沉，随后迈步、拧肩、伸拳，第 6 帧达到最大距离，另一只手护在胸前。左右动作共用运动曲线，沿局部 +Z 前伸，头、绣字、衣服和辫子保持原始朝向。

作品的预设事件把左键单击、右键按下、中键按下分别映射到 `punchLeft`、`punchRight`、`wave`。左键点到黄衫时优先抱币，点中其余角色区域时摸头。用编辑器里的「自定义规则」调整这两个区域条件。命中时点击仍会传给下方应用。

`follow` 使用 30 fps 下的 14 帧步态循环。`fall` 时长 2.2 秒，根骨绕局部 X 轴向前俯，双手在第 13 帧撑地，第 15 帧脸部受压，辫子随后落下。回弹后抬头，双手撑起，再站稳。这里以第 0 帧为起点。生成时按骨骼权重计算发辫和身体的最低点，使接地高度随姿势变化。两种精度共用同一组动作。触发条件写在[作品清单](../../examples/nunu-desktop/manifest.json)中。

外观参考毛绒娃娃照片与ひかく（@Hikaku_illust）的《努努图鉴》。模型使用程序生成的布料与绣线。

## 交付与核对

调用 `python3 guide.py` 可从实际渲染的三视图和动画帧生成 A4 单页动作图鉴。运行 `python3 archive.py` 可生成美术合集和独立桌面包。合集内也保留这份作品 ZIP，解压外层后可直接导入。加 `--source` 只收集从裁片重建所需的源码与示例。生成的压缩包都会重新打开，检查 CRC，并逐项对比源文件内容。

从仓库根目录运行 `node art/nunu/verify_idle.mjs` 可检查桌面端 30 秒静止与唤醒序列。该命令调用 Rust 测试，需要 Cargo。

若已用桌面应用或命令行导出作品，可运行 `CURSOR_ZIP=../../desktop/release/works/Kotone-Nunu-Cursor.zip python3 archive.py`。打包前会核对模型字节与清单内容，确保合集内外的作品 ZIP 具有相同的校验和。单独制作美术包无需安装桌面依赖。

完整包里的角色模型与实时动画直接提供给查看页和编辑器。离线页不请求远程资源。若要继续修改，先看 [使用说明](使用说明.md) 中的操作与帧区间。
