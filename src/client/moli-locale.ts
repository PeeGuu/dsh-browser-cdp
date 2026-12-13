/**
 * src/client/moli-locale.ts — the Moli channel's panel copy.
 *
 * Same reason as `obscura-locale.ts`: the locale ratchet
 * (tests/locale-guard.test.ts) counts hard-coded CJK literals per client file
 * and only lets that number shrink, so a new zh string inline in
 * `src/client/index.ts` turns the guard red. A file whose name carries `locale`
 * is the guard's own definition of "this IS the dictionary".
 *
 * Both languages live together here so a key can never exist in one and not the
 * other — the parity test reads them as one object.
 */

/** Singleton default label for a moli row (mirrors host MOLI_LABEL). */
export const MOLI_LABEL = 'Moli（受管）'

export const MOLI_COPY_EN = {
	linksAddMoli: 'Add Moli (managed)',
	linksAddMoliExists: 'The Moli link already exists — local-only, one per machine',
	linksMoliPathHint: 'moli.exe path — empty = auto-detect (PATH → %LOCALAPPDATA%\\Programs\\moli → Program Files)',
	linksMoliStorageHint: 'profile dir (cookies/IndexedDB) — empty = <stateDir>/moli-profile; without one Moli stores in %TEMP%',
	linksMoliLayout: 'layout',
	linksMoliLayoutHint: 'mock = no layout/paint: screenshot, screencast and coordinate clicks answer -32000. lazy = layout on demand (recommended for pixel work). realtime = keep layout live (experimental).',
	linksMoliLayoutMock: 'mock',
	linksMoliLayoutLazy: 'lazy',
	linksMoliLayoutRealtime: 'realtime',
	badgeMoli: 'MOLI·headless',
	linksMoliNoDownload: 'probe only — install moli yourself (the plugin never runs its curl | sh installer)',
} as const

export const MOLI_COPY_ZH = {
	linksAddMoli: '添加 Moli（受管）',
	linksAddMoliExists: 'Moli 连接已存在——仅限本机，一台机器只允许一条',
	linksMoliPathHint: 'moli.exe 路径——留空 = 自动检测（PATH → %LOCALAPPDATA%\\Programs\\moli → Program Files）',
	linksMoliStorageHint: 'profile 目录（cookie/IndexedDB）——留空 = <stateDir>/moli-profile；不传会落到 %TEMP%',
	linksMoliLayout: '布局',
	linksMoliLayoutHint: 'mock = 无布局/不渲染：截图、截屏、坐标点击一律返回 -32000。lazy = 按需布局（要像素能力就选它）。realtime = 保持布局常开（实验性）。',
	linksMoliLayoutMock: 'mock',
	linksMoliLayoutLazy: 'lazy',
	linksMoliLayoutRealtime: 'realtime',
	badgeMoli: 'MOLI·无头',
	linksMoliNoDownload: '只探测不代下载——moli 由你自行安装（插件不会替你跑 curl | sh）',
} as const
