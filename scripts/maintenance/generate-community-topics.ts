/**
 * 手动触发「每日社区话题」生成。
 *
 * 现在统一走 study-api BFF（Supabase Edge Functions 已下线）：
 *   POST {STUDY_API_URL}/pg/functions/v1/generate-daily-community-topics
 *
 * 用法：
 *   STUDY_API_URL=http://127.0.0.1:3340 TOPC_TOKEN=<你的登录 token> \
 *     npx tsx scripts/maintenance/generate-community-topics.ts
 */

const studyApiUrl = (process.env.STUDY_API_URL || "http://127.0.0.1:3340").replace(
  /\/+$/,
  "",
);
const token = process.env.TOPC_TOKEN || "";

if (!token) {
  console.error("缺少 TOPC_TOKEN（登录后从浏览器 localStorage 的会话里取 token）");
  process.exit(1);
}

async function generateTopics() {
  console.log(`Calling BFF: ${studyApiUrl}/pg/functions/v1/generate-daily-community-topics`);

  const response = await fetch(
    `${studyApiUrl}/pg/functions/v1/generate-daily-community-topics`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({}),
    },
  );

  if (!response.ok) {
    const errorText = await response.text();
    console.error("Error calling function:", response.status, errorText);
    throw new Error(`Function call failed: ${response.status}`);
  }

  const result = await response.json();
  console.log("Function result:", JSON.stringify(result, null, 2));

  if (result.success) {
    console.log(`\n✅ Successfully created ${result.pathsCreated} learning paths!`);
    if (Array.isArray(result.errors) && result.errors.length > 0) {
      console.log("\n⚠️  Some errors occurred:");
      result.errors.forEach((err: string) => console.log(`  - ${err}`));
    }
    if (Array.isArray(result.pathIds) && result.pathIds.length > 0) {
      console.log(`\n📚 Created path ids: ${result.pathIds.join(", ")}`);
    }
    return 0;
  }

  console.error("Function returned error:", result.error);
  return 1;
}

generateTopics()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
