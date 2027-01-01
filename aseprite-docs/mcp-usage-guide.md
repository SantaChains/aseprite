画像素画/精灵/动画时，只用 mcp__aseprite-unified__* 工具（无头 batch 后端，工具自己会运行 headless Aseprite 干活），产物放 try/ 下，file 参数一律给绝对路径。

禁止：
- 不要用 Start-Process / 双击 / 命令行启动 Aseprite GUI 或任何 Aseprite 程序；
- 不要用 computer-use、屏幕截图、鼠标点击/键盘输入等桌面操作；
- 不要把 live_status 当作画图前置步骤（默认无头模式不需要连接实时编辑器）；
- 不要自己调 gamefx-mcp（已移除）。

标准流程：
1. create_sprite({file, width, height, colorMode, background}) —— 小尺寸起步（16/24/32）。
2. 配色：color_ramp / get_palette / apply_palette_preset；pixel_map 里用单字符 key 映射 #rrggbbaa（'.' 和空格=不动，#00000000=擦除）。
3. 画图：优先 pixel_map({file, palette, rows, layer?, frame?, x?, y?})；粗略形状用 draw_rectangle / draw_circle / draw_line / fill_area / draw_pixels；大批量用 rowsFile/jsonFile；多帧用 frames:[{frame, rows}] + createFrames:true 一次画完。
4. 自查：view_sprite({file, scale?, critique?}) 看结果；read_pixels 回读（按 palette 里的 hex 值比对，key 名每次会重排）；get_sprite_info 查尺寸/图层/帧（RGB/GRAY 默认不返回 palette，需要才传 includePalette:true；INDEXED 才有 palette）。
5. 动画：add_frame({file, durationMs}) / add_frames；set_frame_duration({file, frame, durationMs, all?}) 单位毫秒；导出 GIF 用 export_image({file, output:"...gif"})，精灵表用 export_spritesheet。
6. 图层与导出：add_layer / set_layer_properties / export_layer / export_tag / export_image / export_spritesheet；质量检查用 lint_sprite / get_bounds / compare_frames / get_color_stats。
7. 隐藏域工具不在 tools/list 里也能直接按名字调用：gen_noise / gen_displace / gen_quantize / gen_cable（fxd C++）、tilemap、文字、slices、export_bta / export_godot / export_ldtk 等。run_lua 默认关闭，尽量别用。
8. 只有用户明确要求在已打开的 Aseprite 窗口里实时编辑时，才考虑 live 模式（先问用户，由用户自己开 Aseprite 并连接桥；不要自行启动窗口或用桌面操作代替）。
9. 使用 MCP 发现缺陷要记入 aseprite-docs/bugs.md，不要只留在对话里。