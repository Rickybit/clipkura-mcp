/** Prompts that walk an agent through ingesting a URL or building a project deliverable. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export function registerPrompts(server: McpServer): void {
  // --- Prompts ---------------------------------------------------------------

  server.registerPrompt(
    'ingest-url',
    {
      title: 'Fetch, Summarize, and Save URL to Vault',
      description:
        'Fetches an X post/thread or website, summarizes it cleanly in Japanese with tags and links, and saves it to ClipKura.',
      argsSchema: {
        url: z.string().describe('Target URL to fetch and save'),
        memo: z.string().optional().describe('Optional personal note or project intent'),
      },
    },
    ({ url, memo }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `次のURLを取得してClipKuraに整理・保存してください: ${url}`,
              memo ? `メモ・用途: ${memo}` : '',
              '',
              '手順:',
              '1. `vault_fetch_url` で内容を取得（Xスレッドの場合は引用・長文・外部リンクも含めて確認）。',
              '2. `alreadySavedInVault` や `linkedItemsAlreadyInVault` を確認し、重複があれば報告または `updateIfUrlExists: true` で更新。',
              '3. 日本語で簡潔かつ技術的要点（数値・ライセンス・制限・URL）を落とさない要約を作成。',
              '4. 関連する既存プロジェクト（`vault_list_projects`）と既存タグを参考に、`rawMetadata` も渡して `vault_save_item` で保存。',
              '5. メモに具体的な応用先（「〜で使う」「〜の参考に」等）があれば `pairedIdea` でアイデアも同時作成し紐付ける。',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'project-deliverable',
    {
      title: 'Build High-Precision Project Deliverable from Vault',
      description:
        'Loads a project context brief from ClipKura and grounds architecture/implementation/design decisions in saved knowledge.',
      argsSchema: {
        projectSlug: z.string().describe('Project slug (e.g. keyboard, garden-log, recipe-bot)'),
        task: z.string().describe('What you want to design, research, or implement'),
      },
    },
    ({ projectSlug, task }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `プロジェクト「${projectSlug}」の成果物を作成します。`,
              `今回のタスク: ${task}`,
              '',
              '手順:',
              `1. まず \`vault_get_project_context\` (projectSlug="${projectSlug}", focus="${task}") を呼び出し、決定事項・アイデア・参考ツイート・モデル候補・制約条件を読み込む。`,
              '2. 必要なら `vault_search` や `vault_get_item` で省略・切り詰められたアイテムの全文も確認する。',
              '3. 保管庫内の根拠（アイテムID `#123` やURL・ライセンス・ハード制約）を明示しながら、高精度な設計・実装・提案を作成する。',
              '4. 新しい設計決定が生まれたら `vault_record_decision` でプロジェクトへADRとして還元し、必要なら古い決定を `supersedesIds` で置き換える。',
            ].join('\n'),
          },
        },
      ],
    })
  );
}
