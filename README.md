# Roadmap Timeline

轻量级、零后端依赖的 **7 天横向工作日排期时间轴**（支持 PC + 手机端响应式 + GitHub 私有仓库免费云端同步）。

在线体验：[https://mzfl-bh.github.io/roadmap-timeline/](https://mzfl-bh.github.io/roadmap-timeline/)

## 核心功能

1. **左侧待排期池 + 右侧 7 天横向时间轴**：随时把新想法回车收进左侧池子，拖到右侧任意日期即完成排期，拖回池子即取消排期（带 4 秒撤销条）。
2. **统计卡聚焦高亮**：点击顶部「待办 / 进行中 / 已完成 / 池子待定 / P0 高优」，命中卡片亮框浮起、其余自动变淡，一眼锁定重点。
3. **PC & 手机双端顺手操作**：桌面端支持按住空白区左右拖滑平移与边缘自动滚屏；手机端切换为「7 天时间轴 / 待排期池」双 Tab + 横滑日期条 + 一键「移期」底部面板。
4. **公私分离，零成本免费同步**：前端托管在公开的 GitHub Pages，真实 `tasks.json` 放在你自己的 **私有 GitHub 仓库**，通过浏览器本地保存的 Fine-grained Token 直接读写，不经过任何第三方服务器。

## 其他人如何使用（3 步免费白嫖）

1. 打开在线地址：[https://mzfl-bh.github.io/roadmap-timeline/](https://mzfl-bh.github.io/roadmap-timeline/)（也可直接 Fork 本仓库）。
2. 在你的 GitHub 账号下新建一个 **Private 私有仓库**（例如 `my-roadmap-data`），里面放一个初始 `tasks.json`（可直接复制仓库里的 `tasks.example.json`）。
3. 创建一个 Fine-grained PAT（仅勾选该私有仓库的 `Contents: Read and write` 权限），在网页右上角点「云端同步」填入仓库名与 Token，即可在手机和电脑之间免费双向同步。

> 小技巧：支持通过 URL 参数预填仓库信息（不包含 Token），例如 `?owner=你的用户名&repo=你的私有库`，方便手机收藏直达。

## 本地运行

```bash
python3 -m http.server 18765
# 浏览器打开 http://127.0.0.1:18765/
```

本地同目录下若存在 `tasks.json` 会优先读取；未配置时自动降级为 `tasks.example.json` 公开示例数据。
