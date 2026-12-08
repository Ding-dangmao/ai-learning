-- Build Your Own Redis — three pedagogy tracks live under 学习规划 (curriculum),
-- not 书籍学习. Same 10-step chapter spine; only teaching morphology differs.

DO $$
DECLARE
  v_book_id text := '808e2a94-5621-4912-8ea7-25c720b74c20';
  v_book_title text := 'Build Your Own Redis with C/C++';
  v_track_id uuid;
  v_node_id uuid;
  v_slug text;
  v_title text;
  v_subtitle text;
  v_desc text;
  v_emoji text;
  v_sort int;
  v_style text;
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
  -- Pipe-separated chapter titles per step (avoid jagged 2D arrays).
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
  v_topic text;
  v_outline jsonb;
  v_refs jsonb;
  v_ch_titles text[];
  v_ch_label text;
BEGIN
  FOR v_slug, v_title, v_subtitle, v_desc, v_emoji, v_sort, v_style IN
    SELECT * FROM (VALUES
      (
        'redis-byor-theory',
        '从零构建 Redis · 偏理论',
        '同一套 01～14 章骨架，讲清原理与取舍',
        '管理员编排的能力型学习规划。按 10 个节点推进：每个节点先生成偏理论教程（概念、机制、复杂度与设计取舍，少写可运行代码），再完成该节点的理解目标。教材锚定 Build Your Own Redis。',
        '📘',
        10,
        'theory'
      ),
      (
        'redis-byor-pseudocode',
        '从零构建 Redis · 伪代码',
        '同一套章节骨架，用结构化伪代码讲清流程',
        '管理员编排的能力型学习规划。按 10 个节点推进：每个节点先生成伪代码形态教程（语言无关算法与协议流程），再完成该节点的理解目标。教材锚定 Build Your Own Redis。',
        '🧩',
        11,
        'pseudocode'
      ),
      (
        'redis-byor-practice',
        '从零构建 Redis · 偏实践',
        '同一套章节骨架，跟教材 C/C++ listing 动手',
        '管理员编排的能力型学习规划。按 10 个节点推进：每个节点先生成偏实践教程（优先教材代码摘录、可编译片段与小练习），再完成该节点的实现目标。教材锚定 Build Your Own Redis。',
        '🛠️',
        12,
        'practice'
      )
    ) AS t(slug, title, subtitle, description, cover_emoji, sort_order, style)
  LOOP
    IF EXISTS (SELECT 1 FROM public.curriculum_tracks WHERE slug = v_slug) THEN
      CONTINUE;
    END IF;

    INSERT INTO public.curriculum_tracks (
      slug, title, subtitle, description, objective, difficulty,
      estimated_hours, status, cover_emoji, sort_order
    ) VALUES (
      v_slug,
      v_title,
      v_subtitle,
      v_desc,
      '沿着 Build Your Own Redis 教材完成从套接字到 TTL/线程池的完整心智模型与能力闭环（本档教学形态：' ||
        CASE v_style
          WHEN 'theory' THEN '偏理论'
          WHEN 'pseudocode' THEN '伪代码'
          ELSE '偏实践'
        END || '）。',
      'intermediate',
      20,
      'published',
      v_emoji,
      v_sort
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
        CASE v_style
          WHEN 'theory' THEN
            '能用自己的话讲清本步机制、复杂度与设计取舍，并指出常见误区。'
          WHEN 'pseudocode' THEN
            '能写出本步核心流程的结构化伪代码，并说明输入/输出与不变量。'
          ELSE
            '能对照教材完成可编译/可试验的最小实现片段，并做完一个小练习。'
        END,
        CASE v_style
          WHEN 'theory' THEN '少堆代码，多讲「为什么」。'
          WHEN 'pseudocode' THEN '伪代码要完整，不强求可编译。'
          ELSE '优先引用教材 listing，勿编造未出现的 API。'
        END
      ) RETURNING id INTO v_node_id;

      v_topic := CASE v_style
        WHEN 'theory' THEN
          format(
            E'【规划档位=偏理论】围绕《%s》章节 %s，写一节偏理论教程。\n焦点：%s\n要求：以概念、机制、复杂度与设计取舍为主；可用短示意，不要大段可运行 C/C++；讲清「为什么这样设计」与常见误区。',
            v_book_title,
            v_ch_label,
            v_step_focus[i]
          )
        WHEN 'pseudocode' THEN
          format(
            E'【规划档位=伪代码】围绕《%s》章节 %s，写一节伪代码形态教程。\n焦点：%s\n要求：用清晰伪代码/结构化步骤描述协议与算法（可 ```pseudo）；对照教材思想但不强求可编译；至少 1 个伪代码块，说明输入/输出与不变量。',
            v_book_title,
            v_ch_label,
            v_step_focus[i]
          )
        ELSE
          format(
            E'【规划档位=偏实践】围绕《%s》章节 %s，写一节偏实践教程。\n焦点：%s\n要求：跟随教材 C/C++ listing；输出 Markdown fenced code（c/cpp）；优先引用知识储备中的教材代码摘录；至少 1 个可动手片段 + 1 个小练习；禁止编造未在教材出现的 API。',
            v_book_title,
            v_ch_label,
            v_step_focus[i]
          )
      END;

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
          'note', 'BYOR Redis · ' ||
            CASE v_style
              WHEN 'theory' THEN '偏理论'
              WHEN 'pseudocode' THEN '伪代码'
              ELSE '偏实践'
            END
        )
      );

      INSERT INTO public.curriculum_prereqs (
        node_id, order_index, title, summary, topic_prompt,
        knowledge_outline, estimated_minutes, source_refs
      ) VALUES (
        v_node_id,
        0,
        v_step_titles[i] || ' · 教程',
        '生成本节点的' ||
          CASE v_style
            WHEN 'theory' THEN '偏理论'
            WHEN 'pseudocode' THEN '伪代码'
            ELSE '偏实践'
          END || '教程（锚定教材章节）。',
        v_topic,
        v_outline,
        45,
        v_refs
      );
    END LOOP;
  END LOOP;
END $$;
