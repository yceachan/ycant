# ycant 分支约定

## 长期分支

- `main` 是稳定主线，供源码用户更新和正式发布。只接受通过 `git merge --ff-only` 合入的已验证改动。禁止直接在 `main` 上开发、提交或改写历史，小修和文档改动也遵守此约定。
- `feat/daily-writing` 是日常开发分支，承担编辑器功能迭代、缺陷修复、构建维护和文档更新。每轮合入后保留并复用，下一轮从这里开始。

独立的大功能或并行修复按需创建短期 `feat/<主题>` 或 `fix/<主题>` 分支。并行开发使用 `~/worktrees/ycant/<harness>/<branch>` 下的独立 worktree。确认提交已进入主线后再清理短期分支。

## 日常开发与合入

开工前在 `main` 上用 `git pull --ff-only` 同步上游，切回开发分支执行 `git rebase main`。所有修改和提交都在开发分支完成。

交付前再次同步主线，在开发分支整理本轮未发布的提交，并在变基后验证受影响的行为。

```sh
git switch main
git pull --ff-only
git switch feat/daily-writing
git rebase -i main
# 验证通过后合入
git switch main
git merge --ff-only feat/daily-writing
git switch feat/daily-writing
```

提交无需整理时可用 `git rebase main`。快进合并失败时，回到开发分支重新变基并验证。短期分支沿用同一合入流程，完成后回到 `feat/daily-writing`。
