import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const modals = readFileSync(new URL('../src/sync-modals.ts', import.meta.url), 'utf8');

test('sync confirm grid column count matches the number of grid children', () => {
  const gridRule = /\.dcs-sync-confirm-grid\s*\{([\s\S]*?)\}/.exec(css)?.[1];
  assert.ok(gridRule, 'confirm grid CSS rule is missing');
  const columns = /grid-template-columns:\s*([^;]+);/.exec(gridRule)?.[1] ?? '';
  const columnCount = columns.split(/\s+(?![^()]*\))/).filter(Boolean).length;
  const childCount = (modals.match(/div\(grid,\s*'dcs-sync-/g) ?? []).length;
  assert.equal(columnCount, 2, 'confirm grid should have exactly two columns');
  assert.equal(childCount, columnCount, 'each column must receive one direct child element');
});

test('sync task list initial render happens after continue button is declared', () => {
  const buttonIndex = modals.indexOf('const continueBtn =');
  const renderIndex = modals.indexOf("render('');");
  assert.ok(buttonIndex > 0, 'continueBtn declaration is missing');
  assert.ok(renderIndex > buttonIndex, 'initial render must not access continueBtn before initialization');
});

test('progress fill starts at zero width instead of auto-filling the track', () => {
  const fillRule = /\.dcs-sync-fill\s*\{([\s\S]*?)\}/.exec(css)?.[1];
  assert.ok(fillRule, 'progress fill CSS rule is missing');
  assert.match(fillRule, /width:\s*0\s*;/, 'fill must default to zero width at 0%');
});

test('hidden sync session can be revealed without restarting the flow', () => {
  assert.match(modals, /export interface InteractiveSyncSession/);
  assert.match(modals, /reveal\(\)\s*\{[\s\S]*holder\.modal\.open\(\)/);
  assert.match(modals, /onSession\?\.\(session\)/);
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /activeSyncSession\?\.isActive\(\)/);
  assert.match(main, /activeSyncSession\.reveal\(\)/);
  assert.match(main, /if \(manual && this\.activeSyncSession\?\.isActive\(\)\)/);
});

test('Baidu auth modal always opens a browser and guides users without AppKey', () => {
  const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
  assert.match(settings, /const BAIDU_CONSOLE_URL = 'https:\/\/pan\.baidu\.com\/union'/);
  assert.match(settings, /text: '前往开放平台'/);
  assert.match(settings, /if \(!appKey\) \{[\s\S]*void this\.openConsole\(\);/);
  assert.match(settings, /const openPromise = openExternalUrl\(url, \{ isMobileApp: Platform\.isMobileApp \}\);/);
  assert.match(settings, /new Notice\(method !== 'none'/);
});

test('remote list supports multi-folder and multi-file batch downloads', () => {
  const remoteList = readFileSync(new URL('../src/remote-list.ts', import.meta.url), 'utf8');
  const core = readFileSync(new URL('../src/remote-list-core.ts', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(core, /export function enumerateFolders/);
  assert.match(core, /export async function downloadSelectedRemoteFiles/);
  assert.match(remoteList, /全选文件夹/);
  assert.match(remoteList, /下载此文件夹/);
  assert.match(remoteList, /下载所选（/);
  assert.match(remoteList, /batchCancelled/);
  assert.match(main, /onDownloadBatch: async/);
  const remoteRule = /\.dcs-sync-thead\.dcs-remote-thead,\s*\.dcs-sync-task-row\.dcs-remote-row\s*\{([\s\S]*?)\}/.exec(css)?.[1];
  assert.ok(remoteRule, 'remote row CSS rule is missing');
  const columns = /grid-template-columns:\s*([^;]+);/.exec(remoteRule)?.[1] ?? '';
  assert.equal(columns.split(/\s+(?![^()]*\))/).filter(Boolean).length, 5, 'checkbox + path + size + status + action');
});

test('ribbon cloud icon opens an action chooser for sync or remote list', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const chooser = readFileSync(new URL('../src/cloud-action-modal.ts', import.meta.url), 'utf8');
  assert.match(main, /addRibbonIcon\('cloud', 'Dual Cloud Sync：选择同步或查看远端清单', openCloudRibbon\)/);
  assert.match(main, /openCloudRibbon\(\): void \{[\s\S]*resolveRibbonAction\(session\?\.isActive\(\)/);
  assert.match(main, /new SyncProgressNotice\(this\.syncStatusBar\)/);
  assert.match(main, /this\.syncStatusBar = this\.addStatusBarItem\(\)/);
  assert.match(main, /this\.syncStatusBar\.addEventListener\('click', openCloudRibbon\)/);
  assert.match(main, /openCloudActionModal\(\): void/);
  assert.match(main, /onSelect: \(action\) => \{[\s\S]*syncNow\(true\)[\s\S]*showRemoteListModal\(\)/);
  assert.match(chooser, /export type CloudAction = 'sync' \| 'remote-list'/);
  assert.match(chooser, /'立即同步'/);
  assert.match(chooser, /'查看远端文件清单'/);
  assert.match(chooser, /onSelectProvider\?: \(provider: ProviderId\)/);
  assert.match(chooser, /\['baidu', '百度网盘（官方 OpenAPI）'\]/);
  assert.match(chooser, /\['quark', '夸克网盘（Web API）'\]/);
  assert.match(main, /onSelectProvider: async \(provider\) =>/);
  assert.match(css, /\.dcs-action-card/);
  assert.match(css, /\.dcs-action-provider\s*\{/);
  const preview = readFileSync(new URL('../preview/settings-ui.html', import.meta.url), 'utf8');
  assert.match(preview, /onclick="openCloudActionModal\(\)"/);
  assert.match(preview, /id="cloud-action-modal"/);
  assert.match(preview, /id="cloud-action-provider"/);
  assert.match(preview, /setProviderFromAction\(\)/);
});

test('switching backend in the cloud action modal does not destroy the select mid-change', () => {
  const chooser = readFileSync(new URL('../src/cloud-action-modal.ts', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const onChange = /selector\.onchange = \(\) => \{([\s\S]*?)\n    \};/.exec(chooser)?.[1] ?? '';
  assert.ok(onChange, 'selector.onchange handler must exist');
  assert.doesNotMatch(onChange, /this\.close\(\)/, 'do not close the modal inside its own change event');
  assert.match(onChange, /setTimeout\(/, 'defer re-render until after the change event dispatches');
  assert.match(chooser, /if \(!this\.opened\) return;/);
  const callback = /onSelectProvider: async \(provider\) => \{([\s\S]*?)\n      \},/.exec(main)?.[1] ?? '';
  assert.ok(callback, 'host provider switch callback must exist');
  const successPath = callback.split('} catch')[0];
  assert.doesNotMatch(successPath, /openCloudActionModal/, 'success path must keep the modal open');
  assert.match(successPath, /await this\.saveSettings\(\)/);
  assert.match(callback, /catch \(error\)/, 'persist failure must be surfaced');
});

test('remote list uses a folder list with back-to-parent navigation', () => {
  const remoteList = readFileSync(new URL('../src/remote-list.ts', import.meta.url), 'utf8');
  const preview = readFileSync(new URL('../preview/remote-list.html', import.meta.url), 'utf8');
  assert.match(remoteList, /private visibleFolders\(\)/);
  assert.match(remoteList, /private breadcrumbs\(\)/);
  assert.match(remoteList, /const drawFolders = /);
  assert.match(remoteList, /text: '← 返回上一级'/);
  assert.match(remoteList, /parentOf\(folder\.path\) === this\.currentDir/);
  assert.match(remoteList, /parentOf\(entry\.path\) === this\.currentDir/);
  assert.match(remoteList, /text: '进入'/);
  assert.match(remoteList, /dcs-remote-crumbs/);
  assert.match(css, /\.dcs-remote-back\s*\{/);
  assert.match(css, /\.dcs-remote-folders\s*\{/);
  assert.match(css, /\.dcs-remote-folder-row\s*\{/);
  assert.match(preview, /function drawFolders\(\)/);
  assert.match(preview, /← 返回上一级/);
  assert.match(preview, /parentOf\(f\.path\)===currentDir/);
  assert.match(preview, /openBtn\.textContent='进入'/);
});

test('interactive sync flow and helper modals expose back navigation', () => {
  const modals = readFileSync(new URL('../src/sync-modals.ts', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
  const action = readFileSync(new URL('../src/cloud-action-modal.ts', import.meta.url), 'utf8');
  const preview = readFileSync(new URL('../preview/settings-ui.html', import.meta.url), 'utf8');
  assert.match(modals, /'← 返回上一步'/);
  assert.match(modals, /text: '返回上一步'/);
  assert.match(modals, /'← 返回入口'/);
  assert.match(modals, /if \(taskResult === 'back'\) continue;/);
  assert.match(modals, /onBack\?: \(\) => void/);
  assert.match(main, /onBack: \(\) => this\.openCloudActionModal\(\)/);
  assert.match(main, /取消并返回设置/);
  assert.match(settings, /text: '返回设置'/);
  assert.match(action, /export type CloudAction = 'sync' \| 'remote-list'/);
  assert.match(preview, /← 返回上一步/);
  assert.match(preview, /← 返回入口/);
  assert.match(preview, /取消并返回设置/);
});

test('remote list can return to the cloud action chooser', () => {
  const remoteList = readFileSync(new URL('../src/remote-list.ts', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const previewList = readFileSync(new URL('../preview/remote-list.html', import.meta.url), 'utf8');
  const previewSettings = readFileSync(new URL('../preview/settings-ui.html', import.meta.url), 'utf8');
  assert.match(remoteList, /onBackToAction\?: \(\) => void/);
  assert.match(remoteList, /'← 返回选择（同步 \/ 清单）'/);
  assert.match(remoteList, /this\.close\(\);\s*this\.onBackToAction\?\.\(\)/);
  assert.match(main, /onBackToAction: \(\) => this\.openCloudActionModal\(\)/);
  assert.match(css, /\.dcs-remote-back-action\s*\{/);
  assert.match(previewList, /← 返回选择（同步 \/ 清单）/);
  assert.match(previewList, /settings-ui\.html\?action=1/);
  assert.match(previewSettings, /get\('action'\) === '1'\) openCloudActionModal\(\)/);
});

test('remote folder list has a .. row and up/root buttons above the folders', () => {
  const remoteList = readFileSync(new URL('../src/remote-list.ts', import.meta.url), 'utf8');
  const preview = readFileSync(new URL('../preview/remote-list.html', import.meta.url), 'utf8');
  assert.match(remoteList, /dcs-remote-folder-nav/);
  assert.match(remoteList, /text: '⌂ 返回根目录'/);
  assert.match(remoteList, /text: '← 返回上一级'/);
  assert.match(remoteList, /dcs-remote-folder-thead/);
  assert.match(remoteList, /dcs-remote-folder-up/);
  assert.match(remoteList, /text: '\.\.'/);
  assert.match(remoteList, /text: '📁'/);
  assert.match(css, /\.dcs-remote-folder-thead,\s*\.dcs-remote-folder-row\s*\{/);
  assert.match(css, /\.dcs-remote-folder-row\.dcs-remote-folder-up/);
  assert.match(css, /\.dcs-remote-root\s*\{/);
  assert.match(preview, /folder-thead/);
  assert.match(preview, /folder-up/);
  assert.match(preview, /'⌂ 返回根目录'/);
  assert.match(preview, /upText\.textContent='\.\.'/);
  assert.match(preview, /back\.onclick=goUp/);
});

test('encrypted pairing section is shown only for the Baidu backend', () => {
  const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
  assert.match(
    settings,
    /if \(this\.plugin\.settings\.provider === 'baidu'\) this\.addPairingSection\(\);/,
  );
  const preview = readFileSync(new URL('../preview/settings-ui.html', import.meta.url), 'utf8');
  assert.match(preview, /id="pairing-card"/);
  assert.match(preview, /pairing-card'\)\.style\.display=provider==='baidu'\?'':'none'/);
});

test('cloud action chooser has a settings shortcut right after its title', () => {
  const chooser = readFileSync(new URL('../src/cloud-action-modal.ts', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const preview = readFileSync(new URL('../preview/settings-ui.html', import.meta.url), 'utf8');
  assert.match(chooser, /onOpenSettings\?: \(\) => void \| Promise<void>/);
  assert.match(chooser, /dcs-action-header/);
  assert.match(chooser, /header\.createEl\('h3', \{ text: 'Dual Cloud Sync' \}\)/);
  assert.match(chooser, /'⚙ 后端配置'/);
  assert.match(main, /openPluginSettings\(\): void/);
  assert.match(main, /openTabById\(this\.manifest\.id\)/);
  assert.match(main, /onOpenSettings: \(\) => this\.openPluginSettings\(\)/);
  assert.match(css, /\.dcs-action-header\s*\{/);
  assert.match(css, /\.dcs-action-settings-btn\s*\{/);
  assert.match(preview, /⚙ 后端配置/);
  assert.match(preview, /openPluginSettingsPreview\(\)/);
});

test('remote folder names stay readable on iPad-width modals', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const preview = readFileSync(new URL('../preview/remote-list.html', import.meta.url), 'utf8');
  const previewSettings = readFileSync(new URL('../preview/settings-ui.html', import.meta.url), 'utf8');
  const tablet = /@media \(max-width: 900px\) \{([\s\S]*?)\n\}/.exec(css)?.[1];
  assert.ok(tablet, 'tablet-width media query should exist');
  assert.match(tablet, /\.dcs-remote-folder-row > :first-child\s*\{[\s\S]*?grid-column:\s*1\s*\/\s*-1/);
  assert.match(tablet, /\.dcs-remote-folder-name\s*\{[\s\S]*?white-space:\s*normal/);
  assert.match(tablet, /\.dcs-remote-folder-desc\s*\{[\s\S]*?grid-row:\s*2/);
  assert.match(tablet, /\.dcs-remote-folder-ops\s*\{[\s\S]*?grid-row:\s*2/);
  const mobile = /@media \(max-width: 640px\) \{([\s\S]*?)\n\}/.exec(css)?.[1];
  assert.ok(mobile);
  assert.doesNotMatch(mobile, /\.dcs-remote-folder-desc\s*\{\s*display:\s*none/);
  assert.match(preview, /@media\(max-width:900px\)\{\.folder-thead\{display:none\}/);
  assert.match(preview, /\.folder-row>:first-child\{grid-column:1\/-1/);
  assert.match(preview, /\.folder-name\{white-space:normal/);
  assert.match(tablet, /\.dual-cloud-sync-setting-card \.setting-item\s*\{[\s\S]*?flex-direction:\s*column/);
  assert.match(tablet, /\.dual-cloud-sync-setting-card \.setting-item-control input\[type='text'\]\s*\{[\s\S]*?width:\s*100%/);
  assert.match(previewSettings, /@media\(max-width:900px\)\{\.row\{flex-direction:column/);
});
