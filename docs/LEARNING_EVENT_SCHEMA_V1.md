# Learning Event Schema v1

统一学习事件是 Learner DNA 画像计算入口。现有业务表（`learning_sessions`、`behavior_logs`、`progress_tracking`、`prompt_logs`、`work_outputs`）仍保存完整业务数据；事件表只保存画像所需事实，并支持幂等去重。

## 写入方

| 角色 | 允许事件 | 说明 |
|------|----------|------|
| 客户端 hooks | 除服务端信任事件外的全部 | 通过 `emitLearningEvent` → `ingest-learning-event` |
| Edge / 服务端 | `project_evaluated` 等 | 可带 `score`；客户端伪造分数字段会被剥离 |

## 幂等

- 客户端生成 `event_id`（UUID）
- 表约束：`UNIQUE (user_id, event_id)`
- 重复写入返回 `deduped: true`，不双计

## 事件类型与必填 payload

| event_type | 建议 payload | context |
|------------|--------------|---------|
| learning_started | — | path_id, step_id, session_id |
| content_viewed | — | path_id, step_id |
| content_completed | duration_seconds, active_seconds | path_id, step_id |
| question_answered | success, attempts | path_id, step_id, knowledge_key |
| task_attempted | attempts, difficulty | path_id, step_id |
| task_completed | success, attempts, hints_used, duration_seconds, difficulty | path_id, step_id, knowledge_key |
| task_failed | attempts, hints_used | path_id, step_id |
| hint_requested | — | path_id, step_id |
| example_viewed | — | path_id, step_id |
| knowledge_revisited | — | knowledge_key |
| project_submitted | skill_tags | project_id, path_id |
| project_evaluated | score, skill_tags（仅服务端） | project_id |
| goal_updated | — | — |
| recommendation_impressed / clicked / dismissed | topic | recommendation_id |
| active_time_tick | active_seconds | session_id, path_id, step_id |

## schema_version

当前固定为 `1`。破坏性变更时递增，ingest 按版本校验。
