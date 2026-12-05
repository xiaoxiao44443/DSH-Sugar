# 小砂糖桌宠：完整图集与原版节奏

更新：2026-12-06。当前 `pets/sugar_joy` 使用两张完整动作图集，按旧桌宠的简明整体画法一次生成：A 为 phone / coding / thinking，B 为 idle / asking / working，各六列三行。没有追加新人物基准或逐部位修图。包 ID、状态映射和已保存选择保持不变。

## 绘制依据与归档

三份参考分别是新人设的身份／服装／颜色、旧 `paopao03_sleep` 的小尺寸手绘风格、已批准启动图的顺向发丝笔触。保留浅银紫长发、冷白皮肤和中深紫衣物；用清楚线条、分开的发束、有限色块与少量高光表现，不在编码时重新着色。

本轮完整原图和实际提示词保存在 `C:/Users/xiao/.codex/visualizations/2026/11/06/01a1b1a0-ec46-7091-bf5a-644b6c7b940c/pet-joy/original-method`：`atlas-a.png`、`atlas-b.png`、`atlas-a.prompt.txt`、`atlas-b.prompt.txt`。两图均为 1774 × 887 RGBA。

安装过的 V4 六动画及此前本文件原件保留于 `C:/Users/xiao/.codex/visualizations/2026/11/06/01a1b1a0-ec46-7091-bf5a-644b6c7b940c/pet-joy/idle-palette-v5/installed-v4-backup`。更早图集和 V1 原件在 `pet-joy/v2-redraw/`；未采用的 V5 候选在 `pet-joy/idle-palette-v5/`、`motion-v5/`、`phone-v5/`、`coding-v5/`，均未覆盖归档。

## 状态与节奏

每状态六帧连续循环，每帧时长与旧 `paopao03_sleep` 原文件一致，没有额外长停顿。

| 状态 | 图集／行 | 动作 | 单帧（ms） | 一圈（ms） | 字节数 |
| --- | --- | --- | ---: | ---: | ---: |
| idle | B / 1 | 抱鲨鱼贴脸、摆脚尖、放松回位。 | 159 × 6 | 954 | 995728 |
| phone | A / 1 | 持紫色手机滚屏，眼神和手腕跟随。 | 118 × 6 | 708 | 990244 |
| coding | A / 2 | 双手交替敲键，头部跟随动作。 | 86 × 6 | 516 | 990744 |
| thinking | A / 3 | 托腮、转移视线思考、眨眼回位。 | 145 × 6 | 870 | 986842 |
| asking | B / 2 | 摊掌向外示意，歪头与手腕配合后收回。 | 119 × 6 | 714 | 1031566 |
| working | B / 3 | 持笔记本落笔、写短划、提笔回位。 | 99 × 6 | 594 | 994380 |

## 固定裁切与编码

最终均为 384 × 384、RGBA、6 个不同绘制帧、loop=0。Pillow WebP 使用 lossless=True、method=4、exact=True。

源图按固定六列三行网格裁分，索引从 0 开始，单元均取 296²，y=round(row × 887 / 3)。A 的 x=round(column × 1774 / 6)；B 的实际人物排布列距为 288px，因此统一使用 x=28+288×column，使窗口位于透明间隙内，避免前一格发梢串入下一格。B 的18格均有透明边距，最后一列完整保留头饰、发尾与鞋。每状态六帧使用同一等比缩放和画布偏移；可见人物高约 336px、坐姿落点约 356px、横向中心约 192px。没有逐帧锁定鞋底，保留抬脚与其他自然动作。

| 状态 | 单元等比缩放 | 画布偏移 x,y |
| --- | --- | --- |
| idle | 296 → 362 | 15,10 |
| phone | 296 → 354 | 14,12 |
| coding | 296 → 348 | 17,16 |
| thinking | 296 → 349 | 19,13 |
| asking | 296 → 358 | 14,16 |
| working | 296 → 349 | 20,16 |

完整 source、网格、缩放、偏移、实际 duration 与 SHA-256 见 `packed/verification.json`。包装脚本 `pack.py` 只裁分、等比缩放、排放透明画布并编码；没有重着色、算法抠色、光流、形变或补帧。

## 验证

- 六文件解码均为 384²、6 帧、无限循环，时长与旧 sleep 原文件逐帧一致，各状态六个帧哈希不同。
- 36 帧 alpha 与缩放源帧逐像素一致，黑／白底合成 RGB 也逐像素一致；无损编码没有改变绘制帧颜色。
- 一轮 112px／300px 深浅底六相与跨状态对照，检查人物尺寸、发尾／道具完整性、动作和配色。
- Chromium 按 112px、300px 实际播放所有状态约三圈，均观察到六个不同视觉帧；尺寸切换和图片解码完成后再量测。

| 状态 | 112px paint 数／跨度（ms） | 300px paint 数／跨度（ms） |
| --- | ---: | ---: |
| idle | 19 / 2861.4 | 19 / 2855.1 |
| phone | 19 / 2118.0 | 19 / 2117.8 |
| coding | 20 / 1630.1 | 20 / 1629.6 |
| thinking | 19 / 2604.6 | 19 / 2604.8 |
| asking | 20 / 2249.0 | 19 / 2130.1 |
| working | 20 / 1874.3 | 20 / 1880.5 |

实际播放页：`packed/review.html`；原始浏览器记录：`packed/browser-playback-112.json`、`packed/browser-playback-300.json`；截图：`packed/six-states-browser-review-112.png`、`packed/six-states-browser-review-300.png`。各状态目录另存深浅底六相对照。浏览器绘制跨度受调度影响，动画实际时长以 WebP duration 为准。

## 当前两条完整提示词

均使用内置 imagegen，每张整体图集一次生成。以下是实际调用原文。

### 图集 A

```text
Use case: illustration-story. Production-ready hand-drawn sprite atlas for the Android desktop pet Sugar.
References: image 1 is the NEW CHARACTER identity, outfit and colors. Image 2 is the OLD PET's small-size hand-drawn art style. Image 3 supplies the flowing hair's directional ink/brush strokes, not its adult proportions or splash decorations.
Preserve the new girl's silver-lavender long hair, violet eyes, cold white skin, large violet bow with whale medallion, white lace headpiece, gold star/pearl and infinity hair ornaments, purple-white frilled dress, purple shoes and small blue shark plush.
Translate to softly inked Japanese chibi doodle, full body, 2.2 heads high, clean dark-violet broken-pen outlines, restrained grain, rich flat cel colors and small glints. At desktop-pet size her face and silhouette must read. Hair has flowing separated locks with visible tapered directional pen strokes and light brush marks, and naturally pointed curl ends; keep a moderate width. Preserve pale hair and cold white skin with medium/deep violet fabric. Keep the same material colors and lighting throughout the sheet.
A strict landscape 2:1 games animation sprite atlas, 6 equal columns and exactly THREE horizontal rows = 18 separate drawings. Each cell square, evenly spaced with AIR around all figures; neat identical registration and scale, anchored feet or sitting bottom, fill 80–85% of each cell. All rows have precisely SIX cels. Animate left to right. Each row is one full seamless cyclic action of the SAME character: key pose, anticipation, contact, opposite pose, follow-through, returning. Draw distinct coherent successive hand, elbow, eyelid, prop and hair poses. No motion blur or ghost trails.
Pure transparent alpha outside all figures, no scenery, backgrounds, opaque or checkered paper, grids, labels, numbers, speech balloons or words. Props are parts of the figure, no free-floating icons. The shark rests securely on her lap or beside her when both hands are busy. Draw connected lively gestures that loop naturally, without long frozen poses.

ROW 1 all six PHONE: sitting, hold a small purple smartphone to read; swap thumb positions to scroll, eyes and wrist follow, return.
ROW 2 all six CODING: sitting behind a little purple laptop, alternate fingers pressing keys and head dipping in successive frames, gaze stays on screen, hands actively type throughout.
ROW 3 all six THINKING: finger to chin, looks left and up, concentrates, blinks, returns; the other arm cradles the shark.
```

### 图集 B

```text
Use case: illustration-story. Production-ready hand-drawn sprite atlas for the Android desktop pet Sugar.
References: image 1 is the NEW CHARACTER identity, outfit and colors. Image 2 is the OLD PET's small-size hand-drawn art style. Image 3 supplies the flowing hair's directional ink/brush strokes, not its adult proportions or splash decorations.
Preserve the new girl's silver-lavender long hair, violet eyes, cold white skin, large violet bow with whale medallion, white lace headpiece, gold star/pearl and infinity hair ornaments, purple-white frilled dress, purple shoes and small blue shark plush.
Translate to softly inked Japanese chibi doodle, full body, 2.2 heads high, clean dark-violet broken-pen outlines, restrained grain, rich flat cel colors and small glints. At desktop-pet size her face and silhouette must read. Hair has flowing separated locks with visible tapered directional pen strokes and light brush marks, and naturally pointed curl ends; keep a moderate width. Preserve pale hair and cold white skin with medium/deep violet fabric. Keep the same material colors and lighting throughout the sheet.
A strict landscape 2:1 games animation sprite atlas, 6 equal columns and exactly THREE horizontal rows = 18 separate drawings. Each cell square, evenly spaced with AIR around all figures; neat identical registration and scale, anchored feet or sitting bottom, fill 80–85% of each cell. All rows have precisely SIX cels. Animate left to right. Each row is one full seamless cyclic action of the SAME character: key pose, anticipation, contact, opposite pose, follow-through, returning. Draw distinct coherent successive hand, elbow, eyelid, prop and hair poses. No motion blur or ghost trails.
Pure transparent alpha outside all figures, no scenery, backgrounds, opaque or checkered paper, grids, labels, numbers, speech balloons or words. Props are parts of the figure, no free-floating icons. The shark rests securely on her lap or beside her when both hands are busy. Draw connected lively gestures that loop naturally, without long frozen poses.

ROW 1 all six IDLE: cuddles the little shark to her cheek and happily swings her toes, smiles, relaxes the hug and returns.
ROW 2 all six ASKING: one arm supports the shark, the free hand opens a palm toward the viewer, friendly questioning face, a small head tilt and wrist turn, then returns.
ROW 3 all six WORKING: holds a small task notebook with one hand and actively writes with a pencil in the other; touch paper, make short strokes, lift and return, with a small following head motion.
```
