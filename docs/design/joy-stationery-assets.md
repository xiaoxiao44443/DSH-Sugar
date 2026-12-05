# 小砂糖配套文具：缎带信笺

这套文具服务于 `sugar_joy`，包括上下两张独立气泡、回答便签纸面和四枚便签图标。人物配色参考为原画归档 `pet-joy/v2-redraw/master-v3.png`。运行规则与尺寸约束见 [桌宠制作指南](../desktop-pets.md)，六状态人物动画另见 [小砂糖桌宠素材](joy-pet-assets.md)。

## 设计与采用版本

主题是「缎带信笺」：冷白纸张采用平直纸边、轻切角和小折角，左侧短紫缎带穿过上下两枚纸槽并系上鲸徽蝴蝶结，右下鲸尾页签搭在纸边，角落只保留少量珍珠。正文区完全留白。

这套设计从纸张轮廓、装订方式和页签结构上区别于晚安鲸梦的波浪手帐气泡，也区别于鲸雨散步的圆角雨票。早期只将月牙换成蝴蝶结的圆波浪方案未采用。气泡「上置／下置」仍表示相对人物的位置：上置尾尖朝下，下置尾尖朝上；两张分别生成，蝴蝶结、鲸尾、高光和珍珠始终正向，不能翻转整图获得另一侧。

文具沿用新人物的细柔紫线、紫白配色与有限明暗。纸面边线较旧款轻，实际 Android dp 尺寸下的可辨识度需与原生渲染一起验收，不能只看放大原画。没有月牙、睡眠符号、波浪枕形轮廓、大阴影或外发光。

## 生产文件

| 文件 | 作用 | 规格 |
| --- | --- | --- |
| [pet_bubble_sugar_joy.9.png](../../app/src/main/res/drawable-xxhdpi/pet_bubble_sugar_joy.9.png) | 上置气泡，尾尖向下 | RGBA，386 × 146，33,096 字节 |
| [pet_bubble_sugar_joy_below.9.png](../../app/src/main/res/drawable-xxhdpi/pet_bubble_sugar_joy_below.9.png) | 下置气泡，尾尖向上 | RGBA，386 × 146，32,054 字节 |
| [note_sugar_joy_mark.xml](../../app/src/main/res/drawable/note_sugar_joy_mark.xml) | 选中标记 | 紫色小鲸与白色腹部；20 × 20 viewport |
| [note_sugar_joy_clip.xml](../../app/src/main/res/drawable/note_sugar_joy_clip.xml) | 靠人物的收起饰件 | 鲸徽蝴蝶结、短缎带与珍珠；17 × 30 viewport |
| [note_sugar_joy_mic.xml](../../app/src/main/res/drawable/note_sugar_joy_mic.xml) | 语音按钮 | 清楚的麦克风轮廓与小星点；24 × 24 viewport |
| [note_sugar_joy_confirm.xml](../../app/src/main/res/drawable/note_sugar_joy_confirm.xml) | 确认按钮 | 勾形、鲸尾笔尖与小珠点；24 × 24 viewport |

两张气泡的 SHA-256：

```text
pet_bubble_sugar_joy.9.png
 a769f5eaf401e2e635df7f949c75f5c55825ba5c676fd3784bd7943d347a7f0c
pet_bubble_sugar_joy_below.9.png
 4ba7d4b45fa806c7dfd31d531905a4e49718b7a8d97d47d25748d48b98690b62
```

## 九宫格几何与包装

沿用泡泡系列标准模板，单位均为 xxhdpi 源图像素，四边顺序为 **左、上、右、下**。外圈 1 px 专门存 Android 九宫格标记，实际画布为 **384 × 144**。

| 方向 | 固定边宽 | 内容内边距 | 中央可拉伸范围（净画布坐标） |
| --- | --- | --- | --- |
| 上置 | 114 / 48 / 48 / 54 | 69 / 27 / 42 / 45 | x ∈ [114,336)，y ∈ [48,90) |
| 下置 | 114 / 66 / 48 / 36 | 69 / 45 / 42 / 27 | x ∈ [114,336)，y ∈ [66,108) |

尾尖处于靠左的固定区域，沿用浮窗约 24 dp 的人物对齐位置。短缎带与蝴蝶结在左上固定角内；鲸尾页签在右下固定角内，下置鲸尾略搭出纸边但仍完整保留在画布中。中间纸边保持平直，拉伸区不放重复纹样。上下两款的左右文字内边距相同，垂直内边距总和也相同，换边不改变文字可用高度。

含外圈标记的 PNG 坐标从 0 开始。上边和左边写纯黑不透明伸展标记，下边和右边写内容标记，其他边界像素全部透明：

| 方向 | 上边 x 黑段 | 左边 y 黑段 | 下边 x 黑段 | 右边 y 黑段 |
| --- | --- | --- | --- | --- |
| 上置 | 115…336 | 49…90 | 70…342 | 28…99 |
| 下置 | 115…336 | 67…108 | 70…342 | 46…117 |

采用原图均为 **2048 × 768 RGBA**，按 **3/16** 整体等比缩成 384 × 144，再添加标记圈。使用预乘 alpha 的 Lanczos 重采样保留透明边缘；不做阈值抠图、修色、重描边、改变局部几何或整图翻转。曾出现的半透明灰雾由内置图像编辑工具清理，不能用清除低透明度像素来代替原画修正。

## 回答便签接入

[PetNoteTheme](../../app/src/main/kotlin/app/dsh/sugar/PetNoteTheme.kt) 为 `sugar_joy` 注册专属纸面颜色和四枚矢量图，正文为 `#41364F`、墨色为 `#624781`、强调色为 `#9974BD`。选中淡色底、语音状态和禁用态继续走现有逻辑。

[PetPackPaperDrawable](../../app/src/main/kotlin/app/dsh/sugar/PetPackPaperDrawable.kt) 的 `JOY` 分支绘制切角信纸、小折角、穿纸槽的紫缎带和接在页边的鲸尾页签；纸面从 `#FCFAFF` 轻变到 `#F0E8F8`，边线 `#AD96C6`，缎带 `#DBCBEA` / `#9271B2`。纹样留在装订边和页脚，中央交给选项文字。窄纸面不绘制页脚鲸尾，避免挤占内容。

便签继续使用原生矢量与 Drawable 系统，直接编辑可缩放路径，不把整张便签 UI 烘焙为图片。没有修改 `DesktopPetAnswerNote`、`PetAnswerPreview`、桌宠状态、默认选择、窗口几何、按钮点击区或滚动行为。其余主题仍走原绘制分支。

专属资源名称会被现有 `DesktopPets` 自动发现；设置预览和原生浮窗都读取同一对气泡。无需为这套素材新增 JS、CSS 切片、媒体路由或布局分支。经典 `sugar` 的气泡和便签保持原资源。

## 原画与验证归档

以下路径相对于长期原画归档根目录，不依赖某台机器的用户目录：

| 内容 | 归档路径 |
| --- | --- |
| 最终上置源图 | `pet-joy/revision-2/bubble-note/ribbon-upper-binding-v2.png` |
| 最终下置源图 | `pet-joy/revision-2/bubble-note/ribbon-lower-bookmark.png` |
| 包装脚本 | `pet-joy/revision-2/bubble-note/package-bubbles.py` |
| 净画布 | 同目录 `upper-384.png`、`lower-384.png` |
| 与旧款同尺寸、浅深底对照 | 同目录 `bubbles-comparison-light-dark.png` |
| 短长句、更新时间与 230 / 384 / 600 px 宽度拉伸 | 同目录 `bubbles-short-long-stretch.png` |
| 九宫格参数与生产校验 | 同目录 `bubble-metadata.json`、`production-validation.json` |
| 便签设计说明与图标尺寸审阅页 | 同目录 `note-design.txt`、`note-icons-review.html` |

最终 2 张九宫格和 4 枚矢量资源已通过 **aapt2 compile**。逐像素验证外圈黑段、透明段、内容边距与画布尺寸，并核对归档输出和生产文件字节一致。真实 RGBA 合成下的浅、深背景都无先前的灰雾；短句、长句、更新时间行及不同宽度的拉伸检查已完成。上下款线重统一，装饰正立，正文留白成立。

上述是素材与资源编译检查，不等于 Android 运行时验收。整合时仍需用原生预览核对 64 / 112 / 192 dp、上下气泡、短长句、两项与六项便签、单选与多选、左右贴边、录音/转写/确认和小尺寸图标清晰度。构建与设备验证由应用整合步骤完成；单独的文具制作不改安装状态。

## 完整采用提示词

所有气泡生成与编辑均使用内置 imagegen。以下保留信笺方案的完整提示词链；最初圆波浪气泡不是最终方案。生成提示中的像素目标用于约束绘图，最终采用原图及上面的包装/验证结果是交付依据。

### 1. 上置信笺初稿

颜色与鲸徽身份参考：`pet-joy/v2-redraw/master-v3.png`；输出 `ribbon-upper-v1.png`。

原提示词文件：`ribbon-upper-prompt.txt`。

```text
Use case: ui-mockup. Produce ONE finished transparent stationery speech-bubble asset for a petite Android desktop companion. This is a NEW DESIGN: a RIBBON LETTER CARD, not a cloud, pillow, sleep bubble or scalloped speech balloon.
Reference image is COLOR/MOTIF ONLY: silver-lavender/purple-white, soft hand ink, a whale emblem and ribbon. Do not draw a person.
Composition: very wide horizontal card, canvas2048x768 (8:3) intended to reduce to384x144. At final dimensions the cold-white paper is a FLAT, mostly rectangular letter sheet from x8..377,y12..115. Its four corners have small refined diagonal chamfers / folded-paper corners, NOT round pillow bulges; top and bottom center are absolutely straight, left/right centers absolutely straight. Outline is a single fine soft medium-lavender stroke #A38ABC, about1.4 final pixels, with subtle hand-ink variation. A very slight lavender paper thickness only along the bottom; no thick frame, no double border, no cloud scallops or wavy contour.
It is the UPPER version displayed above a character: one small folded-paper triangular speech tail points DOWN in the fixed left area x74..96, tip nearx74,y136. Tail feels like a small folded corner of the letter and joins the lower border cleanly. No other tail.
Unique decoration: near the left upper binding, a compact lilac ribbon passes through two tiny paper slits and ties into a lovely upright bow with a tiny white whale medallion. Keep entire bow/short ribbon ends within x11..54,y18..43. It visibly belongs to the paper edge, not a replacement for a crescent in a rounded bubble. At the lower-right fixed corner add a recognizable SMALL violet WHALE-TAIL page tab, x350..372,y95..112: two curved tail flukes and a tiny stem, not a star or heart. A pair of little off-white pearl dots by the upper-right folded corner echoes the character headpiece. No other clutter.
The writing zone x69..342,y27..99 is completely empty flat cool-white #FCFAFF. No handwriting, ruled lines, pattern, texture or gradients in the writing zone. All texture limited to tiny ribbon/ink. Nine-patch safety: meaningful decorations only inside left114/right48/top48/bottom54 fixed bands; x114..336 top/bottom spans and y48..90 left/right spans plain straight so they can extend without distortion.
Soft Japanese hand-drawn stationery, tasteful restrained detail, delicate lines, gentle cel color. True RGBA transparency outside paper including every margin, no fog, no background color, no checkerboard, no glow or large white rim. No sleep motifs, no moon, no Z, no stars, no rounded/scalloped pillow outline, no text, no UI screenshot, no watermark. One upper bubble, ready to reduce mechanically.
```

### 2. 上置固定角与尾尖调整

输入 `ribbon-upper-v1.png`；输出 `ribbon-upper-v2.png`。

原提示词文件：`ribbon-upper-adjust-prompt.txt`。

```text
Use case: precise-object-edit. Edit the attached ribbon-letter speech card, preserving the exact2048x768 canvas and its new flat clipped-corner paper / ribbon-through-slits / whale-tail bookmark design. Change exactly TWO placements to make this work as a nine-patch:
1) Move the downward paper speech tail to the RIGHT by110 source pixels, so its left vertical stem is near source x390 (finalx73), and its right joining point is near source x500(finalx94). Its top joins the same straight bottom edge and its tip stays the same height. Restore the old tail location to the straight horizontal paper edge; there must be only ONE tail.
2) Make the complete upper-left bow plus its two short ends and paper slots smaller, roughly65% of its current size, with full bounds source x75..290,y100..230. This keeps it in final left corner x14..54,y19..43 and prevents stretching. Preserve visible slots with a ribbon genuinely threaded through the paper; keep white whale medallion upright and tiny but readable.
Everything else stays EXACTLY: flat paper boundaries, clipped/folded corners, thin lavender line weight, white paper, upper-right pearls, bottom-right whale-tail bookmark and transparent background. No wave/cloud/pillow contour, no new decoration. Preserve real RGBA alpha, no fog or white halo.
```

### 3. 上置尾尖对齐

输入 `ribbon-upper-v2.png`，旧雨款仅提供尾尖横向位置；输出 `ribbon-upper-v3.png`。

原提示词文件：`ribbon-upper-tail-prompt.txt`。

```text
Use case: precise-object-edit. Image1 is the edit target. Keep this ribbon-letter card entirely unchanged EXCEPT the position of the small downward triangular tail along its lower edge. Move that triangle horizontally to the right so the tail tip sits at ONE FIFTH of the full image width (20% from the left), matching the horizontal tail-tip position in reference image2. Currently it sits much too far left under the bow. The new tail must be visibly to the RIGHT of the bow, under blank paper. One triangle only; erase the old tail by restoring the straight paper border. Keep its height and shape, and preserve all other pixels/design, exact canvas, white paper, ribbon, whale-tail bookmark, fine violet strokes and real transparent alpha. Do not move the bow or any other object.
```

### 4. 清理外部半透明背景

输入 `ribbon-upper-v3.png`；输出 `ribbon-upper-clean.png`。

原提示词文件：`ribbon-upper-cleanup-prompt.txt`。

```text
Use case: background-extraction. Edit the attached ribbon-letter card. Remove ALL visible gray/purple fog, shadow haze, checkerboard-like speckles and translucent rectangle OUTSIDE the actual clipped-corner paper-and-tail silhouette. Every background pixel outside the paper, tail and edge antialiasing must be genuinely transparent alpha=0, including entire wide margins and corners. A large glow or shadow is NOT part of the art; remove it. Keep only natural1px antialiasing immediately against the thin paper edge. No white rim.
Preserve the original flat white paper, exact shape and position of its four clipped corners, exact tail at one fifth of width, bow/slots/whale medallion, pearl pair, whale-tail bookmark, thin soft lavender line, colors and exact2048x768 canvas. Do not redraw, thicken the outline, move decorations, recolor or add texture. The card must composite cleanly on both white and nearly black backgrounds, with the outside fully invisible. Output transparent RGBA.
```

### 5. 穿纸缎带结构

输入 `ribbon-upper-clean.png`；输出 `ribbon-upper-binding-v1.png`。

原提示词文件：`ribbon-upper-binding-prompt.txt`。

```text
Use case: precise-object-edit. Edit this approved clipped-corner ribbon-letter upper speech card. Preserve the exact2048x768 canvas, paper contour, downward tail location, thin light lavender lines, empty white center, whale-tail bookmark and top-right pearls.
ONLY refine the left binding: make a visible SHORT VERTICAL violet ribbon threaded through TWO tiny horizontal paper slots, with one slot ABOVE the bow and the second BELOW it. Ribbon is visible between the slots behind the upright bow, not just two tabs to left/right. At final384x144 equivalent, keep this entire assembly within x13..58,y15..45. Bow may be a little larger/readable but cannot enter x69+ writing zone or y48+ stretch zone. Keep its white-whale medallion, gentle small highlights and soft lilac colors. Ribbon, bow and paper read as one stationery construction.
Critically preserve TRUE transparent alpha outside the paper. Remove all remaining external glow/shadow/fringe: no white aura or gray halo on a black background. Only a single naturally antialiased thin violet edge should touch alpha=0. No broad haze or blurred edge. This is a UI asset not a photographic presentation. Do not change any other geometry or artwork; no thickening or darkening outlines.
```

### 6. 上置装饰限制在固定角

输入 `ribbon-upper-binding-v1.png`；采用输出 `ribbon-upper-binding-v2.png`。

原提示词文件：`ribbon-upper-final-prompt.txt`。

```text
Use case: precise-object-edit. Keep the attached ribbon-letter card EXACTLY unchanged except make the entire upper-left vertical ribbon + two slots + bow/whale medallion assembly about85% of its current size, keeping its top in place and its center near the same horizontal position. Its lowest pixel must be ABOVE the one-third-height line of the image (source y240, preferably y230); this is essential for nine-patch stretching. Keep the two slots clearly above/below the bow and preserve their design. Do not change paper, corners, tail, whale-tail tab, pearls, line weight, ink or color. Truly transparent alpha outside the card, absolutely no glow, haze, shadow rectangle or white fringe. Exact2048x768 canvas.
```

### 7. 独立下置信笺

参考采用上置源图，重新绘制上向尾尖和正立装饰；输出 `ribbon-lower-v1.png`。

原提示词文件：`ribbon-lower-prompt.txt`。

```text
Use case: ui-mockup. Draw ONE independently finished LOWER companion speech-card matching the attached approved UPPER ribbon-letter card. SAME precise design, colors and delicate line weight, true transparent alpha. This is the lower version displayed BELOW the character, so only its speech tail points UP; all bow/whale/pearls/bookmark remain upright. Do NOT flip the whole image.
Keep exact2048x768 canvas, ratio8:3. Use the attached paper design translated DOWN by96 source pixels (=18px at final384x144), preserving its width and body height. Thus at final size its straight paper body spans roughly y35..129, with the same clipped/folded corners. Keep the fine medium-lavender outline no darker/thicker than the reference. The paper center stays clean flat cool white.
Remove the downward tail from the bottom edge and draw a small UPWARD paper-fold triangular tail in the fixed left zone, tip at20% of full canvas width (matching the upper tail x), reaching final y14 and joining the straight upper paper edge near x81..98,y35. The bottom paper edge is continuous.
The short vertical lilac ribbon passes through a top slot and a bottom slot, tied with the same upright whale-medallion bow at the upper-left of the paper. Translate that complete assembly down18 final pixels; it must stay entirely ABOVE final y66 and left of x69. Keep the upper-right pearls, and the upright whale-tail bookmark attached at the lower-right paper edge, translated down18 final pixels. Do not resize or redesign decorations.
Nine-patch safe: top/bottom middle spans finalx114..336 are completely straight with no decorative pattern; left/right middle spans finaly66..108 plain. Empty writing area x69..342,y45..117. Entire card complete, no cropping.
TRUE RGBA alpha0 outside the actual paper/tail, including all margins and corners. No backdrop, checkerboard, vignette, gray fog, shadow haze, glow or white matte. Only immediate natural antialiasing against thin violet ink. No text, characters, labels, watermarks, moon, Z, wave/pillow border. One lower card only.
```

### 8. 下置鲸尾页签避开伸展区

输入 `ribbon-lower-v1.png`；采用输出 `ribbon-lower-bookmark.png`。

原提示词文件：`ribbon-lower-bookmark-prompt.txt`。

```text
Use case: precise-object-edit. Keep the attached LOWER ribbon-letter bubble EXACTLY unchanged except the small whale-tail bookmark at bottom right: move this complete purple whale-tail tab DOWN by32 source pixels (6 pixels at384px final width), same size and upright orientation. Its lowest part can slightly hang past the paper bottom like a real attached bookmark. It must remain connected to the paper edge, not float. Its top should now be below source y576, leaving the nine-patch stretch region completely plain. Preserve paper shape, upward speech tail, ribbon/bow/slots, pearls, fine violet outlines, white paper and exact2048x768 canvas. Background must be truly transparent RGBA outside the precise artwork, NO glow, fog, gray rectangle or white aura. Do not thicken/darken lines or move any other part.
```
