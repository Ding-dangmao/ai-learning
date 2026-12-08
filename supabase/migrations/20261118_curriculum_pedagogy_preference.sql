-- One book → one curriculum track; user picks pedagogy when starting the planner.
ALTER TABLE public.curriculum_tracks
  ADD COLUMN IF NOT EXISTS pedagogy_options jsonb DEFAULT '[]'::jsonb NOT NULL;

COMMENT ON COLUMN public.curriculum_tracks.pedagogy_options IS
  'When non-empty, learner must pick preferred_pedagogy on enroll (e.g. ["theory","pseudocode","practice"]).';

ALTER TABLE public.curriculum_enrollments
  ADD COLUMN IF NOT EXISTS preferred_pedagogy text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'curriculum_enrollments_preferred_pedagogy_check'
  ) THEN
    ALTER TABLE public.curriculum_enrollments
      ADD CONSTRAINT curriculum_enrollments_preferred_pedagogy_check
      CHECK (
        preferred_pedagogy IS NULL
        OR preferred_pedagogy IN ('theory', 'pseudocode', 'practice')
      );
  END IF;
END $$;

-- Collapse Redis triple cards → single track.
UPDATE public.curriculum_tracks
SET status = 'archived', updated_at = now()
WHERE slug IN ('redis-byor-theory', 'redis-byor-pseudocode', 'redis-byor-practice')
  AND status <> 'archived';

DO $$
DECLARE
  v_book_id text := '808e2a94-5621-4912-8ea7-25c720b74c20';
  v_book_title text := 'Build Your Own Redis with C/C++';
  v_track_id uuid;
  v_node_id uuid;
  v_step_titles text[] := ARRAY[
    'Redis 心智模型与从零动机',
    '套接字与 TCP 字节流',
    'TCP 服务器与客户端',
    '请求-响应协议设计',
    '并发 IO 模型',
    '事件循环实现',
    '最小键值服务器',
    '哈希表与渐进式扩容',
    '序列化与有序结构',
    '定时器、TTL 与线程池'
  ];
  v_step_focus text[] := ARRAY[
    'Redis 是什么、为何从零实现、网络/数据结构学习目标',
    'TCP 字节流、请求-响应、socket 原语与网络分层',
    '监听/接受/读写、sockaddr、最小 C/S 通路',
    '粘包拆包、长度前缀、读写返回值与协议测试',
    '线程并发局限、事件驱动、非阻塞 IO 与 readiness',
    '连接状态、缓冲、poll 循环、流水线与调试',
    '命令解析、处理、序列化响应，串起协议与状态机',
    '链式哈希、侵入式结构、渐进 rehash、get/set/del',
    '序列化格式、AVL、有序集合接口与秩查询',
    '超时与堆、TTL 过期、生产者-消费者线程池'
  ];
  v_chapter_groups text[] := ARRAY[
    '01. Introduction',
    '02. Socket Programming',
    '03. TCP Server and Client',
    '04. Request-Response Protocol',
    '05. Concurrent IO Models',
    '06. Event Loop|6b. Event Loop',
    '07. Key-Value Server',
    '08. Hashtables|8b. Hashtables',
    '09. Data Serialization|10. Balanced Binary Tree|11. Sorted Set',
    '12. Timer and Timeout|13. Cache Expiration with TTL|14. Thread Pool'
  ];
  i int;
  v_ch_titles text[];
  v_ch_label text;
  v_topic text;
  v_outline jsonb;
  v_refs jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM public.curriculum_tracks WHERE slug = 'redis-byor') THEN
    UPDATE public.curriculum_tracks SET
      title = '从零构建 Redis',
      subtitle = '同一套 01～14 章骨架；开启时选择偏理论 / 伪代码 / 偏实践',
      description = '管理员编排的能力型学习规划（教材：Build Your Own Redis）。按 10 个节点推进。开启规划时选择教学偏好：偏理论、伪代码或偏实践；之后每个节点的前置教程按该偏好生成。',
      objective = '沿着 Build Your Own Redis 完成从套接字到 TTL/线程池的完整心智模型与能力闭环；教学形态由你在开启规划时选择。',
      pedagogy = NULL,
      pedagogy_options = '["theory","pseudocode","practice"]'::jsonb,
      status = 'published',
      cover_emoji = '📕',
      sort_order = 10,
      estimated_hours = 20,
      difficulty = 'intermediate',
      updated_at = now()
    WHERE slug = 'redis-byor';
    RETURN;
  END IF;

  INSERT INTO public.curriculum_tracks (
    slug, title, subtitle, description, objective, difficulty,
    estimated_hours, status, cover_emoji, sort_order, pedagogy, pedagogy_options
  ) VALUES (
    'redis-byor',
    '从零构建 Redis',
    '同一套 01～14 章骨架；开启时选择偏理论 / 伪代码 / 偏实践',
    '管理员编排的能力型学习规划（教材：Build Your Own Redis）。按 10 个节点推进。开启规划时选择教学偏好：偏理论、伪代码或偏实践；之后每个节点的前置教程按该偏好生成。',
    '沿着 Build Your Own Redis 完成从套接字到 TTL/线程池的完整心智模型与能力闭环；教学形态由你在开启规划时选择。',
    'intermediate',
    20,
    'published',
    '📕',
    10,
    NULL,
    '["theory","pseudocode","practice"]'::jsonb
  ) RETURNING id INTO v_track_id;

  FOR i IN 1..10 LOOP
    v_ch_titles := string_to_array(v_chapter_groups[i], '|');
    v_ch_label := array_to_string(v_ch_titles, ' / ');

    INSERT INTO public.curriculum_nodes (
      track_id, order_index, title, description, objective, tip
    ) VALUES (
      v_track_id,
      i - 1,
      v_step_titles[i],
      '教材：' || v_ch_label || '。焦点：' || v_step_focus[i],
      '完成本步对应教材范围的理解/实现目标（具体形态跟从你开启规划时选择的偏好）。',
      '生成教程前确认已选好偏理论 / 伪代码 / 偏实践。'
    ) RETURNING id INTO v_node_id;

    v_topic := format(
      E'围绕《%s》章节 %s，写一节教程。\n焦点：%s\n（教学形态由学习者报名偏好注入：偏理论 / 伪代码 / 偏实践。）',
      v_book_title,
      v_ch_label,
      v_step_focus[i]
    );

    v_outline := to_jsonb(ARRAY[
      v_step_titles[i],
      v_step_focus[i],
      '教材章节：' || v_ch_label
    ]);

    v_refs := jsonb_build_array(
      jsonb_build_object(
        'bookgraph_book_id', v_book_id,
        'title', v_book_title,
        'chapter_titles', to_jsonb(v_ch_titles),
        'note', 'BYOR Redis · 偏好由报名时选择'
      )
    );

    INSERT INTO public.curriculum_prereqs (
      node_id, order_index, title, summary, topic_prompt,
      knowledge_outline, estimated_minutes, source_refs
    ) VALUES (
      v_node_id,
      0,
      v_step_titles[i] || ' · 教程',
      '按开启规划时选择的教学偏好生成本节点教程（锚定教材章节）。',
      v_topic,
      v_outline,
      45,
      v_refs
    );
  END LOOP;
END $$;
