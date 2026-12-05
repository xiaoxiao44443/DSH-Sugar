# 小砂糖首版桌宠原画归档（已替换）

本页保留 2026-12-05 首版的完整提示词与包装参数，供回查过度约束动作、描边不一致及通用文具回退的原因，不代表当前生产资产。当前素材见 [小砂糖桌宠素材](joy-pet-assets.md)，后续动作与配色提示词见 [动作重绘记录](joy-pet-motion-v2-prompts.md)，文具见 [缎带信笺](joy-stationery-assets.md)。

本页记录新默认桌宠「小砂糖」的六状态原画、实际编码参数及复现规则。生产文件位于 [pets/sugar_joy](../../app/src/main/assets/pets/sugar_joy/)，清单名称为 `zh: 小砂糖`、`en: Sugar`、`ja: シュガー`。经典小砂糖继续使用 `sugar`，两套素材独立保留。桌宠选择、状态触发与接入约定见 [桌宠制作指南](../desktop-pets.md)。

## 人物与画风基准

唯一批准的人物和画风主图为原画归档中的 `pet-joy/idle-master-handdrawn.png`。保持新 App 图标的人物身份与抱小鲨鱼的坐姿：银紫长发、紫眼睛、冷粉白肤色、带鲸鱼徽章的紫色大蝴蝶结、白色头饰、现有发饰、紫白服装与鞋。动作需要腾出手时，小鲨鱼可安稳放在腿上或身侧；不换睡衣，不改变服装和配饰设计。

绘画语言沿用 [泡泡桌宠原画提示词](paopao-original-generation-prompts.md) 的 `softly inked Japanese chibi doodle`，约 2.2 头身：细柔、有粗细变化和少量断续感的深紫笔线（fine variable / broken-pen outlines）、克制的颗粒（restrained grain）、柔和的赛璐璐色块（gentle cel colors）、有限明暗和少量小高光。颗粒只在人物着色范围内。旧睡衣款只提供小尺寸桌宠的线条和颜色感觉，不提供这套人物的服装设计。

面部和轮廓在 112 px 下仍须清楚。避免粗矢量贴纸式描边、塑料高光、密集蕾丝和高精度丝绸渐变。全身高度、落地点、头部角度和发型轮廓在一个状态内保持稳定，只让状态指定的手指、手腕、眼睑轻微变化。原画可以保留细小的手绘线条差异，但不能靠全身缩放或位移制造动画。

## 六状态交付与循环节奏

以下为生产 WebP 实测值。全部为 **384 × 384、RGBA、6 个不同帧、无限循环（WebP `loop=0`）**；帧顺序按原画图集上排从左到右、再下排从左到右。时长单位为毫秒。

| 状态文件 | 动作 | 六帧时长 | 一轮 | 文件字节数 |
| --- | --- | --- | ---: | ---: |
| `idle.webp` | 坐着抱鲨鱼贴近脸颊，温柔眨眼 | 900 / 200 / 80 / 90 / 80 / 250 | 1600 | 992080 |
| `phone.webp` | 看紫色手机，指尖轻点；鲨鱼靠在腿旁 | 140 / 140 / 140 / 140 / 140 / 140 | 840 | 335588 |
| `coding.webp` | 膝上小电脑交替敲键，短暂眨眼 | 110 / 110 / 110 / 110 / 110 / 110 | 660 | 333144 |
| `thinking.webp` | 一手扶鲨鱼，另一手指尖轻触脸颊，抬眼思考 | 250 / 180 / 160 / 120 / 180 / 350 | 1240 | 891504 |
| `asking.webp` | 一手扶鲨鱼，另一手轻摊，期待回复 | 170 / 170 / 170 / 170 / 170 / 170 | 1020 | 912524 |
| `working.webp` | 膝上记录板轻写、勾选；鲨鱼安稳靠在身侧 | 130 / 130 / 130 / 130 / 130 / 130 | 780 | 896806 |

`idle`、`thinking`、`asking`、`working` 使用无损 WebP；`phone`、`coding` 使用 WebP quality 94，保留透明通道。以后修改节奏时需检查编码后的实际帧数和 ANMF 时长，避免编码器合并帧造成循环停顿。

## 原画归档与统一包装

下表中的路径均相对于原画归档目录 `pet-joy/`，不是应用运行时路径。保留这些文件名便于找到原图和完整生成记录，无需依赖某台机器的缓存目录。六张原画均通过内置图像生成工具独立生成，参考同一份 `idle-master-handdrawn.png`。

| 状态 | 采用原画 | 原始提示词文件 | 同组缩小尺寸 | 放入 384² 画布的左上角偏移 |
| --- | --- | --- | --- | --- |
| idle | `idle/sheet-clean-alpha.png` | `idle/prompt.txt`；另见 `idle/cleanup-prompt.txt` | 512² → 364² | (-1, 15) |
| phone | `phone/phone-sheet-v1.png` | `phone/phone-handdrawn-sheet.prompt.txt` | 512² → 361² | (12, 16) |
| coding | `coding/coding-sheet-v1.png` | `coding/coding-handdrawn-sheet.prompt.txt` | 512² → 358² | (9, 20) |
| thinking | `thinking/sheet.png` | `thinking/prompt.txt` | 512² → 365² | (10, 14) |
| asking | `asking/handdrawn-sheet.png` | `asking/prompt.txt` | 512² → 372² | (5, 14) |
| working | `working/handdrawn-sheet.png` | `working/prompt.txt` | 512² → 351² | (17, 17) |

每张原画为 **1536 × 1024、3 列 × 2 行**，固定裁成六个 512 × 512 方格。按整组人物轮廓确定一次缩放与平移，再将同一变换应用到六帧。最终目标为可见人物高度约 **336 px**、鞋底或坐姿底线约 **y=356**、左右中心约 **x=192**；包含道具的最大宽度控制在约 356 px，发尾、鞋和蝴蝶结完整保留。原画提示词中的百分比是生成构图目标，最终以这组包装坐标为准。

允许的程序处理只有固定网格裁分、整组等比缩小、透明画布平移和动画编码。不能逐帧按包围盒裁边或自动重新居中，不能非等比拉伸、光流变形、补间 morph、算法抠图或重着色。测量可见边界时可以忽略极低 alpha 的不可见像素；此阈值仅用于测量，不能写回成透明度蒙版。缩小时保持软透明边缘，优先使用预乘 alpha 的 Lanczos 重采样。

idle 初次 `idle/sheet.png` 在深底有灰白雾边，因此未作为生产源。随后用内置图像编辑单独清理背景，采用 `idle/sheet-clean-alpha.png`；完整清理提示词附在本页末尾。没有用脚本改变原图透明度。清理版本的笔线和色彩比主图及 thinking 略强，这是实际原画的差异，后续统一重画时应对照主图审阅。

## 气泡与便签复用

这次新增的是六状态人物动画，没有新增专属气泡或便签。运行时仍按现有资源回退规则组合：

- [DesktopPets](../../app/src/main/kotlin/app/dsh/sugar/DesktopPets.kt) 尝试查找 `pet_bubble_sugar_joy` 与 `pet_bubble_sugar_joy_below`。当前没有这两个专属资源，分别回退到 [sugar_pet_bubble.9.png](../../app/src/main/res/drawable-xxhdpi/sugar_pet_bubble.9.png) 和 [sugar_pet_bubble_below.9.png](../../app/src/main/res/drawable-xxhdpi/sugar_pet_bubble_below.9.png)。上下置、文字排版与九宫格伸展继续使用原实现。
- [PetNoteTheme.forPack](../../app/src/main/kotlin/app/dsh/sugar/PetNoteTheme.kt) 对未注册的 `sugar_joy` 返回 `sugar` 主题，复用经典小砂糖便签的正文色、墨色、强调色，以及 `note_sugar_mark`、`note_sugar_clip`、`note_sugar_mic`、`note_sugar_confirm` 和对应纸面。无需复制一套仅改名的资源。

以后新增专属气泡或便签时，应同时核对设置预览和原生浮窗；人物素材更新本身不应改变这些回退规则。

## 验证记录与后续验收

已从六个生产文件解码核对尺寸、RGBA 通道、6 帧、无限循环、实际逐帧时长和完整 RGBA 数据；每个状态均有 6 个不同帧。检查真实透明通道和浅色、深色背景合成，不能只看图像工具的棋盘格预览或 alpha 为零处残留的 RGB。

原画交付逐帧在浅底、深底和 112 px 小尺寸审阅；idle/thinking 及 phone/coding 另有真实 Chromium 动画播放与解码记录。asking/working 保留浅深底接触表及可播放 WebP 预览。审阅关注脸和道具能否辨认、发梢鞋底是否完整、背景是否有灰雾或白边、最后一帧回到第一帧是否跳位。生成帧的细笔线存在小幅变化；例如 coding 低透明边缘的头顶高度变化约 3 px，缩至 112 px 不足 1 px，脚底仍固定。不能把“保持轮廓”理解为六帧所有非动作像素完全相同。

归档中的证据文件包括：

- idle/thinking：各目录的 `review.txt`、`contact-112px.png`、`preview-white.webp`、`preview-dark.webp`；根目录 `idle-thinking-verification.json`、`browser-playback.json`、`encode-idle-thinking.py`。
- phone/coding：各目录的 `review-112-light-dark.png`、`review-300-light-dark.png`；根目录 `phone-coding-delivery.txt`、`phone-coding-validation.json`、`phone-coding-review.html`、`phone-coding-browser-review.png`、`pack-phone-coding.ps1`、`check-phone-coding.cjs`。
- asking/working：各目录的 `metrics.json`、`review.png`、`frame-source-1.png` 至 `frame-source-6.png`、`frame-1.png` 至 `frame-6.png`；根目录 `asking-working-preview.html`。

重新生成或重新编码后，应再次执行上述检查，并在应用中验证状态切换、背景暂停和气泡/便签组合。单独的文件与浏览器验证不代替 Android `AnimatedImageDrawable` 的运行时验收。新增或更新文件时同步更新本页的尺寸、时长、源文件名和包装参数。

## 六份独立生成提示词

下列内容逐份保留采用版本的完整原始提示词。每次附上同一批准主图 `idle-master-handdrawn.png`；不要改用更早的细腻插画或过于平涂的试稿。提示词中的目标约束仍需通过上面的解码和视觉验收确认。

### idle

来源：`idle/prompt.txt`。

```text
Use case: illustration-story.
Asset type: a production transparent six-cel animation atlas for an Android desktop pet.
Input image 1 is the APPROVED CHARACTER AND ART STYLE MASTER. Preserve this exact silver-lavender-haired girl, her face identity, very pale cool pink-white skin, purple whale-emblem bow, maid headband, hair clips, purple-and-white dress and shoes, and her little blue-violet smiling shark plush. This is not a redesign.
Style: softly inked Japanese chibi doodle, about 2.2 heads high, thin soft irregular dark purple broken-pen outlines, restrained hand-drawn grain, rich flat cel colors with small glints and modest soft shading. Match the attached master closely. Do not turn into thick vector contours or glossy highly rendered anime. No intricate new lace or high-detail hair.
Atlas geometry: exactly THREE equal columns and TWO equal rows, six separate equal SQUARE cels on a 1536x1024 landscape canvas. Read left-to-right across top row then bottom row. Each cel has one complete seated girl and her shark. Identical scale, body proportions, seated pose registration, camera and floor baseline across ALL six cels. Figure occupies about 86% of cell height, centered, soles at 94% cell height; generous transparent margin on every side. Complete bow, all hair tips, full shoes and dress visible. Do not stretch, shift or bounce the whole silhouette. Keep the outer hair outline, bows, clothes, dress hem and shoes the same in every cel; animate only explicitly requested tiny local actions. In particular the hair must not morph between frames.
Background: genuinely transparent alpha outside the drawings including between hair locks. No white matte, haze, ground shadow, checkerboard, colored rectangle, scenery, panel divider, frame, text, letters, numbers, speech balloons, motion lines, extra icons or watermark.
Action: IDLE, happy affectionate girl sitting in exactly the master pose, both arms hugging the small smiling shark closely to her cheek. Retain the master's joyful mouth and cheeks. Six-phase gentle blink loop: cel 1 eyes happily open/narrow smile with violet irises visible; cel 2 same held open gaze; cel 3 lids halfway down; cel 4 fully closed happy curved lids; cel 5 opening halfway; cel 6 back to the exact cel 1 expression. Smile, shark expression and whole body pose stay almost unchanged. No talking, head turns, squash, outfit changes or full body motion. It should be a small believable blink, with stable drawing suitable to playback at 112 pixels.
```

### phone

来源：`phone/phone-handdrawn-sheet.prompt.txt`。

```text
Use case: identity-preserve. Asset type: a production SIX-FRAME transparent animation sprite sheet for the DSH Sugar Android desktop companion.
The ONLY authoritative visual reference is attached idle-master-handdrawn.png. Preserve this exact new girl's identity, clothes, headgear, face style, proportions, seated silhouette and silver-lilac/purple palette. Do NOT change into pajamas.
Style: the approved softly inked Japanese chibi doodle, about 2.2 heads, delicate variable dark-purple broken-pen contours, restrained grain inside colored areas, rich flat cel colors with limited soft shading and small glints. The result must feel like the reference's warm handmade drawing. NO thick vector sticker lines, polished digital vector curves, 3D rendering or extremely detailed silky illustration. Skin remains cool pink-white, not yellow.
Layout: strict LANDSCAPE 3:2 atlas, exactly THREE equal columns by TWO equal rows = six SQUARE cells. Each cell has exactly one COMPLETE seated character. Frames 1,2,3 across the top, then 4,5,6 below, no labels. Use one constant scale and registration, each sprite fills about 85% of its square height, centered horizontally, fixed soles/sitting-bottom baseline at 92% cell height. Full headgear, hair tips and shoes stay within every cell with transparent air on all sides. Do not draw panel borders, gutters, a grid, floor or background. Transparent alpha outside the figure, including between every sprite.
Invariants: repeat the same base drawing in all six cels. Lock head angle and head center, hair curl silhouette/strands, bow/whale medallion, white scalloped maid headdress, whale/infinity/star hair clips, facial structure, heart collar clasp, purple-white dress, lace scallops, socks/shoes and body ground anchor. No whole-character bobbing, scaling, rotation, drifting or breathing. No redesign of clothes or random texture/hair changes between frames. Only the specified tiny hand motion and eyelids animate. No free-floating decorations, sparkles, text, motion lines, watermarks, outer white border or opaque checkerboard.
PHONE action: compact seated front three-quarter pose closely based on the reference. Her blue-lavender shark plush rests snug beside her lap on viewer right. She holds a small clearly recognizable purple smartphone vertically at chest level, BELOW the face, in her right hand; left index fingertip taps the screen. Face remains unobscured; a little focused closed-mouth smile and gaze slightly down toward the phone. The large fluffy hair and knees remain in place.
Make SIX successive subtly different animation cels of ONE SMALL TAP, not six different poses:
1 finger just above phone screen;
2 finger approaches a tiny amount;
3 fingertip gently contacts screen;
4 same contact with a brief gentle blink;
5 eyes reopen, fingertip releases;
6 finger returns near the exact frame 1 position.
Only hand/fingertip and blink eyelids vary. Phone position, shark shape/position, face proportions, head, hair, feet, outfit and silhouette are completely stable. The loop must feel quiet and safe to repeat at small 112px display size.
```

### coding

来源：`coding/coding-handdrawn-sheet.prompt.txt`。

```text
Use case: identity-preserve. Asset type: a production SIX-FRAME transparent animation sprite sheet for the DSH Sugar Android desktop companion.
The ONLY authoritative visual reference is attached idle-master-handdrawn.png. Preserve this exact new girl's identity, clothes, headgear, face style, proportions, seated silhouette and silver-lilac/purple palette. Do NOT change into pajamas.
Style: the approved softly inked Japanese chibi doodle, about 2.2 heads, delicate variable dark-purple broken-pen contours, restrained grain inside colored areas, rich flat cel colors with limited soft shading and small glints. The result must feel like the reference's warm handmade drawing. NO thick vector sticker lines, polished digital vector curves, 3D rendering or extremely detailed silky illustration. Skin remains cool pink-white, not yellow.
Layout: strict LANDSCAPE 3:2 atlas, exactly THREE equal columns by TWO equal rows = six SQUARE cells. Each cell has exactly one COMPLETE seated character. Frames 1,2,3 across the top, then 4,5,6 below, no labels. Use one constant scale and registration, each sprite fills about 85% of its square height, centered horizontally, fixed soles/sitting-bottom baseline at 92% cell height. Full headgear, hair tips and shoes stay within every cell with transparent air on all sides. Do not draw panel borders, gutters, a grid, floor or background. Transparent alpha outside the figure, including between every sprite.
Invariants: repeat the same base drawing in all six cels. Lock head angle and head center, hair curl silhouette/strands, bow/whale medallion, white scalloped maid headdress, whale/infinity/star hair clips, facial structure, heart collar clasp, purple-white dress, lace scallops, socks/shoes and body ground anchor. No whole-character bobbing, scaling, rotation, drifting or breathing. No redesign of clothes or random texture/hair changes between frames. Only the specified tiny hand motion and eyelids animate. No free-floating decorations, sparkles, text, motion lines, watermarks, outer white border or opaque checkerboard.
CODING action: same compact seated pose and head scale as the reference, knees/feet forward. A small dark-lilac LAPTOP sits on her lap, open and clearly recognizable even at 112px. Screen is low enough that the ENTIRE FACE remains visible; tiny hands rest on its keyboard. Her blue-lavender shark plush sits snugly beside her on viewer right, against the skirt. A little focused closed-mouth smile, eyes look slightly down toward laptop. Retain the reference clothes and full flowing hair around the seated body.
Make SIX successive subtly different cels of ONE SMALL TYPING CYCLE, not six different poses:
1 both tiny hands poised on keyboard;
2 left fingertips press slightly, right hand remains;
3 left releases as right fingertips press;
4 right releases with a brief gentle blink;
5 eyes reopen and left fingertips make a final light tap;
6 both hands return near the exact frame 1 position.
Only small hands/fingertips and blink eyelids vary. Laptop and shark positions, face proportions, head angle/height, hair curls, clothing scallops and feet remain exactly stable. No head dipping, nodding, bouncing laptop, floating body or dramatic motion. Seamless restrained loop readable at 112px.
```

### thinking

来源：`thinking/prompt.txt`。

```text
Use case: illustration-story.
Asset type: a production transparent six-cel animation atlas for an Android desktop pet.
Input image 1 is the APPROVED CHARACTER AND ART STYLE MASTER. Preserve this exact silver-lavender-haired girl, her face identity, very pale cool pink-white skin, purple whale-emblem bow, maid headband, hair clips, purple-and-white dress and shoes, and her little blue-violet smiling shark plush. This is not a redesign.
Style: softly inked Japanese chibi doodle, about 2.2 heads high, thin soft irregular dark purple broken-pen outlines, restrained hand-drawn grain, rich flat cel colors with small glints and modest soft shading. Match the attached master closely. Do not turn into thick vector contours or glossy highly rendered anime. No intricate new lace or high-detail hair.
Atlas geometry: exactly THREE equal columns and TWO equal rows, six separate equal SQUARE cels on a 1536x1024 landscape canvas. Read left-to-right across top row then bottom row. Each cel has one complete seated girl and her shark. Identical scale, body proportions, seated pose registration, camera and floor baseline across ALL six cels. Figure occupies about 86% of cell height, centered, soles at 94% cell height; generous transparent margin on every side. Complete bow, all hair tips, full shoes and dress visible. Do not stretch, shift or bounce the whole silhouette. Keep the outer hair outline, bows, clothes, dress hem and shoes the same in every cel; animate only explicitly requested tiny local actions. In particular the hair must not morph between frames.
Background: genuinely transparent alpha outside the drawings including between hair locks. No white matte, haze, ground shadow, checkerboard, colored rectangle, scenery, panel divider, frame, text, letters, numbers, speech balloons, motion lines, extra icons or watermark.
Action: THINKING, seated at same scale as master, little smiling shark upright on her lap supported gently by one arm; other hand rests with one fingertip on her cheek just beside the chin. Both shoes and skirt still fully visible. She has a gentle thoughtful small closed-mouth smile and slightly upward-looking violet eyes. Six-phase restrained continuous thinking loop: cel 1 thoughtful gaze slightly upward, fingertip resting at cheek; cel 2 eyes track a tiny amount upward, finger lifts a tiny amount; cel 3 fingertip lightly taps chin, eyelids slightly narrow; cel 4 soft brief blink with finger at chin; cel 5 eyes reopen and finger relaxes; cel 6 returns to cel 1. Only small eyelid/pupil/fingertip movement, no head rocking, no changed hand count, no body bouncing, no camera motion. Her supporting hand and plush placement are stable.
```

### asking

来源：`asking/prompt.txt`。

```text
Use case: illustration-story, production hand-drawn 2D desktop-pet animation sprite atlas.
Use the attached approved character as the ONLY identity and style reference. Keep this exact silver-lavender-haired girl and blue little shark plush, including her purple/white outfit, heart shoes, large purple bow with whale medallion, white frilled headpiece, star/pearl chain, crossed hair pins, whale clip and gold infinity clip. Cool pink-white skin, violet eyes. Match softly inked Japanese chibi doodle, about 2.2 heads, dark purple broken-pen outlines, restrained fine grain INSIDE the character only, rich flat cel colors, limited gentle shading and tiny glints. Soft hand-drawn linework, neither thick vector sticker nor detailed glossy anime painting.

Output EXACTLY 6 animation cels in a precise 3 COLUMN x 2 ROW sheet. Whole canvas 1536x1024, each cell 512x512 square; no gutters or drawn grid. Reading order row 1 left to right, then row 2 left to right. Same registered character height and seated base in all six frames: whole figure including hair, bow and shoes fills about 88% cell height, centered x=50%, shoe soles at y=94%. Leave transparent air around the complete silhouette. Do not crop any hands, hair tips, shoes or bow. Do not shift, zoom, rotate, float or bob the whole figure.

Animation ASKING / waiting for a reply: seated like the reference, knees and shoes visible in front, shark supported in her lap on viewer-right by one hand. The other hand on viewer-left makes a very small gentle palm-up asking gesture. The face has expectant upward-looking violet eyes and a small friendly smile. Head angle, face proportions, hair silhouette and accessory locations stay fixed across all frames; only the free hand/wrist and eyelids animate. No unrelated hair flicker or costume changes.
Cel 1 palm softly open at mid-chest height; eyes open expectantly.
Cel 2 wrist raises slightly, a tiny finger relaxation.
Cel 3 wrist turns outward just a few degrees; same face.
Cel 4 natural brief blink, free hand steady.
Cel 5 eyes reopen; wrist starts returning.
Cel 6 fingers return almost to cel 1, seamless cyclic hand gesture.
Keep the shark's position and all static body shapes unchanged. Six distinct coherent drawings, subtle movement, no motion blur or morphing.

CRITICAL TRANSPARENCY: This is a raw sprite atlas, not a presentation sheet. Background and every pixel between/around sprites must be FULLY TRANSPARENT alpha=0, including all corners and gaps. Do not render a purple/gray mist, vignette, colored light, fog, glow, ground shadow, paper texture, matte or backdrop. Grain belongs only inside colored character shapes. No checkerboard, grid, frame, rectangle, labels, numbers, captions, question marks, speech balloons, floating stars or decorative symbols. Just six isolated complete figures on true alpha transparency.
```

### working

来源：`working/prompt.txt`。

```text
Use case: illustration-story, production hand-drawn 2D desktop-pet animation sprite atlas.
Use the attached approved character as the ONLY identity and style reference. Same silver-lavender-haired girl, same blue-lavender little shark plush. Keep her purple/white layered frilled outfit, heart shoes, huge purple bow with whale medallion, white frilled maid headpiece, star-and-pearl chain, crossed hair pins, whale hair clip and golden infinity clip. Cool pink-white skin and violet eyes. Style: softly inked Japanese chibi doodle, about 2.2 heads high, dark purple broken-pen outlines, restrained fine grain inside painted shapes, rich flat cel colors, limited gentle shading and tiny glints. Soft line variation like the reference. Neither thick vector sticker nor detailed glossy anime painting.

Output EXACTLY SIX animation cels in a precise 3 COLUMN by 2 ROW atlas. Whole canvas 1536x1024, six equal 512x512 SQUARE cells. No gaps or visible grid. Read left-to-right on top row, then left-to-right on bottom row. One complete seated figure per cell. All six figures use identical registration, head angle, body scale and shoe baseline: centered at x=50%, whole figure including bow/hair/shoes about 88% of cell height, shoe soles at y=94%. Transparent air around all complete silhouettes, nothing clipped.

Animation WORKING / quietly making notes: same seated pose with knees and both shoes showing. The little shark is nestled securely against her lap on viewer-right, partly supported against her arm, still clearly visible. A small pale lavender task clipboard rests across her lap, held steady by one hand; her other hand uses a short dark-purple pencil to make a small check. No readable text on the board; at most a couple of tiny plain ruled strokes and a simple check mark. Focused gentle expression, small content smile, open violet eyes looking down toward the board. Keep the head, hairstyle, face proportions, accessories, skirt, feet, plush and clipboard completely registered and steady. Only the writing fingers/wrist, pencil tip and one slight eyelid blink move.
Frame 1 pencil tip touches board at the start of a small stroke.
Frame 2 wrist moves a few pixels to make the first short stroke.
Frame 3 completes a small check with a tiny upward pencil motion.
Frame 4 pencil lightly lifts, a soft blink.
Frame 5 eyes reopen, hand draws back toward starting point.
Frame 6 pencil returns almost to frame 1 for a seamless working loop.
Distinct coherent sequential hand poses, not six identical images. Do not redraw or change the hair silhouette/face in each cell; no whole-body floating, breathing zoom, shaking, camera motion, clothing flutter, motion blur or ghosting. The full skirt, all hair tips, head bow and shoes stay inside every cell.

Background is genuinely transparent RGBA with alpha 0 outside the figures, throughout the corners and all intercell spaces. No backdrop, paper, floor, cast shadow, checkerboard, vignette, mist or aura. Fine hand-drawn texture belongs only inside character colors. No labels, numbers, speech bubble, floating letters, stars, extra mascots, external decorative symbols or frame borders. Only six isolated sprites.
```

### idle 的透明背景修正

来源：`idle/cleanup-prompt.txt`。输入为 `idle/sheet.png`，输出采用 `idle/sheet-clean-alpha.png`，保持 3 × 2 网格和六段眨眼动作。

```text
Use case: background-extraction. Edit the attached six-frame sprite atlas. Precisely remove ALL translucent gray-white fog, glow, speckles, pale rectangular matte, ground shadows and cloudy halo outside the six character silhouettes. Make the entire background, gutters, margins and open spaces between separate hair locks genuinely fully transparent alpha=0. Keep fine natural anti-aliased edges ONLY directly against inked artwork, no white rim. This must composite invisibly onto a very dark background. Do not create any haze or white matte. Preserve ALL six original drawings, their exact positions, scale, eyes/blink stages, expressions, hair, colors, bright cool white skin, clothes, shark, dark purple hand-inked outlines and texture inside the subjects. Do not redraw or restyle the characters. Preserve exact 1536x1024 canvas and strict 3 columns by 2 rows of equal 512x512 square cells. Output transparent RGBA PNG.
```
