# 样式

全局样式入口是 `src/index.css`，它 `@import` 三份主题文件后接 Tailwind 指令。

| 文件 | 内容 | 是否被导入 |
|---|---|---|
| `stack-showcase.css` | 技术栈展示区的版式 | ✅ `index.css` |
| `ui-themes.css` | **主题令牌的唯一来源**：`html[data-ui-theme=...]` 下的 `--background` / `--brand-*` 等 | ✅ `index.css` |
| `theme-bridge.css` | 把主题令牌桥接到 shadcn 的变量名 | ✅ `index.css` |
| `content.css` | ReactMarkdown 与内容区特殊样式 | ✅ 由组件按需导入 |
| `content-styles.css` | 正文元素基础样式（标题、列表、代码块） | ✅ 由 `content.css` `@import` |

## 约定

1. **主题变量只写在 `ui-themes.css`**。不要在别处再开 `:root` 覆盖，否则会盖掉当前主题。
2. 能用 Tailwind 类就不要写自定义 CSS；确需新增时按用途放进上表对应的文件。
3. 新增文件必须被 `index.css` 或组件 `import` 到，否则不会生效——**不要留无人引用的 CSS**。
