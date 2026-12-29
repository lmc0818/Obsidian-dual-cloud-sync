export type SyncMode =
  | 'bidirectional'
  | 'send-only'
  | 'send-overwrite'
  | 'receive-only'
  | 'receive-restore'
  | 'upload-list-only';

export interface SyncModeDefinition {
  readonly id: SyncMode;
  readonly label: string;
  readonly cta: string;
  readonly rules: ReadonlyArray<readonly [string, string]>;
  readonly warning: string;
  readonly destructive: boolean;
}

/** Shared by the mirror planner and the confirmation modal so wording never drifts. */
export const SYNC_MODES: readonly SyncModeDefinition[] = [
  {
    id: 'bidirectional',
    label: '双向同步',
    cta: '开始双向同步',
    rules: [
      ['本地存在的文件', '→ 按真实目录上传新增与修改'],
      ['云端存在、本地不存在', '→ 下载并写入本地对应目录'],
      ['同一路径两边不一致', '→ 保留双方版本，生成冲突副本'],
    ],
    warning: '云端保持与本地完全一致的真实目录和文件名，可在百度/夸克网盘直接查看使用；冲突副本位于 .dual-cloud-sync-conflicts/ 与云端同名目录，不静默覆盖。',
    destructive: false,
  },
  {
    id: 'send-only',
    label: '仅发送',
    cta: '仅发送并同步',
    rules: [
      ['本地存在的文件', '→ 创建或更新云端真实文件'],
      ['云端存在、本地不存在', '→ 保留云端，不做删除'],
      ['同一路径两边不一致', '→ 保留云端版本，本地变更另存云端冲突副本'],
    ],
    warning: '只推送本地变更，不修改或删除本地文件，也不会删除云端文件。适合把本机笔记推送到云端。',
    destructive: false,
  },
  {
    id: 'send-overwrite',
    label: '仅发送：覆盖云端变更',
    cta: '覆盖云端并发送',
    rules: [
      ['本地存在的文件', '→ 以本地为准更新云端文件'],
      ['云端存在、本地不存在', '→ 删除云端对应文件'],
      ['同一路径两边不一致', '→ 以本地为准，云端旧版本留作冲突副本'],
    ],
    warning: '⚠ 可能删除云端多余文件。被覆盖的云端版本会保存到 .dual-cloud-sync-conflicts/，不会静默丢失。',
    destructive: true,
  },
  {
    id: 'receive-only',
    label: '仅接收',
    cta: '仅接收并同步',
    rules: [
      ['云端存在的文件', '→ 下载或更新本地文件'],
      ['本地存在、云端不存在', '→ 保留本地，不做删除'],
      ['同一路径两边不一致', '→ 保留本地版本，云端版本留作冲突副本'],
    ],
    warning: '只拉取云端变更，不向云端上传文件，也不删除本地文件。适合新设备首次拉取。',
    destructive: false,
  },
  {
    id: 'receive-restore',
    label: '仅接收：还原本地变更',
    cta: '还原本地并同步',
    rules: [
      ['云端存在的文件', '→ 以云端为准覆盖本地'],
      ['已有同步记录、云端已删除', '→ 删除本地对应文件'],
      ['同一路径两边不一致', '→ 以云端为准，本地旧版本留作冲突副本'],
    ],
    warning: '⚠ 可能删除本地多余文件。被覆盖的本地版本会保存到 .dual-cloud-sync-conflicts/；从未同步过的本地新文件不会被删除。',
    destructive: true,
  },
  {
    id: 'upload-list-only',
    label: '上传真实文件 · 远端仅清单',
    cta: '上传并查看云端清单',
    rules: [
      ['本地新增或改动的笔记', '→ 上传真实目录和真实文件到云端'],
      ['云端已有、本地没有的文件', '→ 只列入清单，不自动下载正文'],
      ['清单中想看的文件', '→ 点「下载此文件」按需取回本地'],
    ],
    warning: '上传仍保持真实目录与文件，可脱离 Obsidian 直接阅读；拉取只展示远端文件清单，正文需逐个点选下载，不会自动占满本地空间。',
    destructive: false,
  },
];

export const DEFAULT_SYNC_MODE: SyncMode = 'bidirectional';

export function isSyncMode(value: unknown): value is SyncMode {
  return typeof value === 'string' && SYNC_MODES.some((mode) => mode.id === value);
}

export function getSyncModeDefinition(id: SyncMode): SyncModeDefinition {
  return SYNC_MODES.find((mode) => mode.id === id) ?? SYNC_MODES[0];
}
