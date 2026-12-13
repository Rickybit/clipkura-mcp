import { Info } from 'lucide-react';
import type { VaultStats } from '../../../src/types';

/** Shown while the vault holds only the bundled sample data. */
export function SampleNotice({ stats }: { stats: VaultStats | null }) {
  if (!stats || stats.sampleItems === 0) return null;
  return (
    <div className="sample-notice" role="note">
      <Info size={14} aria-hidden="true" />
      <span>
        サンプルデータ（{stats.sampleItems}件）を表示しています。自分のアイテムを追加するか、データを取り込むと、サンプルは自動で削除されます。
      </span>
    </div>
  );
}
